import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { emptyDB, today } from '../src/lib/format.js';
import { P } from '../src/lib/access.js';
import { actorFromContext } from './access.js';
import { createRequest, settleRequest, rejectRequest, stateFor, documentFor, markRead } from './request-service.js';
import { createFileStore, createPostgresStore } from './store.js';

export const member = { id: 'member-1', name: 'Procurement One', email: 'one@example.com', permissions: [P.CREATE, P.READ_SELF] };
export const other = { ...member, id: 'member-2', name: 'Procurement Two' };
export const admin = { id: 'admin-1', name: 'Payment Admin', permissions: [P.CREATE, P.READ_SELF, P.READ_ALL, P.PAY] };
export function invoice(seed = 'invoice-one') { return { filename: 'invoice.pdf', data: 'data:application/pdf;base64,' + Buffer.from('%PDF-1.4\n' + seed).toString('base64') }; }
export const fields = (extra = {}) => ({ supplier: 'Acme Supplies', gstin: '29ABCDE1234F1Z5', supplierPhone: '9876543210', invoiceRef: 'INV-001', amount: '12000.50', beneficiary: 'Acme Supplies', paymentOption: 'UPI', upiId: 'acme@bank', invoice: invoice(), ...extra });
const payment = (utr = 'UTR-123456') => ({ utr, date: today(), method: 'UPI' });

test('Portal effective permissions determine payment access; role labels grant nothing', () => {
  const a = actorFromContext({ authenticated: true, user: member, roles: ['super_admin'], permissions: ['supplier-payment.create', 'supplier-payment.read.self'] });
  assert.equal(a.permissions.includes(P.CREATE), true); assert.equal(a.permissions.includes(P.PAY), false);
  const b = actorFromContext({ authenticated: true, user: admin, permissions: ['supplier-payment.read.all', 'supplier-payment.pay'] });
  assert.equal(b.permissions.includes(P.PAY), true);
  assert.throws(() => actorFromContext({ authenticated: true, user: { ...member, is_active: false } }), /Sign in/);
});
test('cross-member duplicate invoices and byte-identical screenshots are rejected', () => {
  const db = createRequest(emptyDB(), fields(), member);
  assert.throws(() => createRequest(db, fields({ invoiceRef: 'inv / 001', invoice: invoice('different scan') }), other), e => e.status === 409);
  assert.throws(() => createRequest(db, fields({ supplier: 'Different label', invoiceRef: 'other-number', upiId: 'different@bank' }), other), e => e.status === 409);
  const next = createRequest(db, fields({ invoiceRef: 'INV-002', invoice: invoice('another invoice') }), other);
  assert.equal(next.requests.length, 2, 'Different invoices to the same payee are allowed');
});
test('full lifecycle delivers admin and requester notifications with per-user read state', () => {
  let db = createRequest(emptyDB(), fields(), member); const id = db.requests[0].id;
  assert.equal(stateFor(db, admin).notifications[0].title, 'New payment request');
  assert.equal(stateFor(db, member).notifications.length, 0);
  const adminNotification = db.notifications[0].id;
  db = markRead(db, adminNotification, admin);
  assert.equal(stateFor(db, admin).notifications[0].read, true);
  assert.equal(stateFor(db, { ...admin, id: 'admin-2' }).notifications[0].read, false);
  assert.throws(() => settleRequest(db, id, payment(), member), e => e.status === 403);
  db = settleRequest(db, id, payment(), admin);
  assert.equal(db.requests[0].status, 'Paid'); assert.equal(db.requests[0].payment.amount, 12000.5);
  assert.match(stateFor(db, member).notifications[0].text, /UTR-123456/);
  assert.equal(stateFor(db, other).notifications.length, 0);
  assert.throws(() => settleRequest(db, id, payment('OTHER-UTR'), admin), e => e.status === 409);
  assert.throws(() => createRequest(db, fields({ invoice: invoice('rescanned paid invoice') }), other), e => e.status === 409);
});
test('members cannot read other requests, bank details, invoice files, or notifications', () => {
  const db = createRequest(emptyDB(), fields(), member);
  const state = stateFor(db, other);
  assert.equal(state.requests.length, 0); assert.equal(state.documents.length, 0); assert.equal(state.audit.length, 0);
  assert.throws(() => documentFor(db, db.documents[0].id, other), e => e.status === 404);
  assert.throws(() => markRead(db, db.notifications[0].id, other), e => e.status === 404);
  assert.equal(stateFor(db, member).documents[0].data, undefined, 'Invoice bytes are served only by the authenticated document route');
});
test('invalid uploads, invalid bank details and duplicate UTRs are blocked', () => {
  assert.throws(() => createRequest(emptyDB(), fields({ invoice: { filename: 'fake.pdf', data: 'data:application/pdf;base64,aGVsbG8=' } }), member), /File content/);
  assert.throws(() => createRequest(emptyDB(), fields({ amount: 'NaN' }), member), /valid amount/);
  assert.throws(() => createRequest(emptyDB(), fields({ gstin: '' }), member), /Supplier GSTIN is required/);
  assert.throws(() => createRequest(emptyDB(), fields({ gstin: 'INVALID' }), member), /valid 15-character/);
  assert.equal(createRequest(emptyDB(), fields({ gstin: '29abcde1234f1z5' }), member).requests[0].gstin, '29ABCDE1234F1Z5');
  assert.throws(() => createRequest(emptyDB(), fields({ paymentOption: 'Bank transfer', account: '12', ifsc: 'INVALID' }), member), /bank account/);
  let db = createRequest(emptyDB(), fields(), member);
  db = settleRequest(db, db.requests[0].id, payment(), admin);
  db = createRequest(db, fields({ invoiceRef: 'INV-002', invoice: invoice('new') }), member);
  assert.throws(() => settleRequest(db, db.requests[0].id, payment('utr 123456'), admin), e => e.status === 409);
});
test('rejection requires a reason, notifies the requester, and permits corrected resubmission', () => {
  let db = createRequest(emptyDB(), fields(), member); const id = db.requests[0].id;
  assert.throws(() => rejectRequest(db, id, {}, admin), /reason/);
  db = rejectRequest(db, id, { reason: 'Invoice is unreadable' }, admin);
  assert.equal(stateFor(db, member).notifications[0].title, 'Payment request rejected');
  assert.equal(createRequest(db, fields(), member).requests.length, 2);
});
test('concurrent submissions are serialized: one invoice creates exactly one request', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'payment-state-')); const store = createFileStore(join(dir, 'state.json'));
  const results = await Promise.allSettled([store.transact(db => createRequest(db, fields(), member)), store.transact(db => createRequest(db, fields(), other))]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal((await store.read()).requests.length, 1);
});
test('PostgreSQL mutations lock the workspace row and roll back rejected changes', async () => {
  const queries = []; const client = { query: async text => { queries.push(text); return { rows: [{ data: emptyDB() }] }; }, release: () => queries.push('release') };
  const store = createPostgresStore({ connect: async () => client });
  await store.transact(db => createRequest(db, fields(), member));
  assert.match(queries[1], /for update/); assert.equal(queries.at(-2), 'commit');
  queries.length = 0;
  await assert.rejects(store.transact(() => { throw new Error('duplicate'); }));
  assert.equal(queries.at(-2), 'rollback');
});
