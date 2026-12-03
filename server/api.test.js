import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { emptyDB, today } from '../src/lib/format.js';
import { createAPI } from './api.js';
const document = { filename: 'test.pdf', data: 'data:application/pdf;base64,' + Buffer.from('%PDF-1.4 test').toString('base64') };
test('HTTP routes enforce sessions, origins, server identity and ownership, then record payment', async () => {
  let data = emptyDB();
  const contexts = {
    member: { authenticated: true, user: { id: 'm1', name: 'Buyer', email: 'buyer@example.com' }, roles: ['member'], permissions: ['supplier-payment.create', 'supplier-payment.read.self'] },
    other: { authenticated: true, user: { id: 'm2', name: 'Other Buyer' }, permissions: ['supplier-payment.create', 'supplier-payment.read.self'] },
    admin: { authenticated: true, user: { id: 'a1', name: 'Admin' }, roles: ['super_admin'], permissions: ['supplier-payment.read.all', 'supplier-payment.pay'] },
  };
  const team = { request: async (_path, { cookie }) => contexts[cookie] ? { status: 200, data: contexts[cookie] } : { status: 401, data: {} } };
  const store = { read: async () => structuredClone(data), transact: async change => { data = change(data); return data; } };
  const handler = createAPI({ store, auth: team, allowedOrigins: ['https://payments.test'] });
  const server = createServer(handler); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  async function call(path, user, body, csrf = 'https://payments.test') { const res = await fetch(origin + path, { method: body ? 'POST' : 'GET', headers: { cookie: user, ...(body ? { origin: csrf, 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: res.status, data: await res.json() }; }
  try {
    assert.equal((await call('/api/payments', 'none')).status, 401);
    const fields = { supplier: 'Test Vendor', gstin: '29ABCDE1234F1Z5', supplierPhone: '9876543210', invoiceRef: 'INV-1', amount: 100, paymentOption: 'UPI', upiId: 'vendor@bank', beneficiary: 'Test Vendor', invoice: document, createdBy: 'a1', status: 'Paid', permissions: ['supplier-payment.pay'] };
    assert.equal((await call('/api/payments', 'member', fields, 'https://evil.example')).status, 403);
    const created = await call('/api/payments', 'member', fields);
    assert.equal(created.status, 200); assert.equal(created.data.requests[0].createdBy, 'm1'); assert.equal(created.data.requests[0].status, 'Pending payment');
    const id = created.data.requests[0].id;
    assert.equal((await call('/api/payments', 'other')).data.requests.length, 0);
    assert.equal((await call('/api/payments', 'other', fields)).status, 409);
    const deniedDocument = await fetch(origin + created.data.documents[0].url, { headers: { cookie: 'other' } }); assert.equal(deniedDocument.status, 404);
    assert.equal((await call(`/api/payments/${id}/pay`, 'member', { utr: 'BANK-12345', date: today(), method: 'UPI' })).status, 403);
    const accepted = await call(`/api/payments/${id}/accept`, 'admin', {});
    assert.equal(accepted.data.requests[0].status, 'Accepted');
    assert.equal((await call('/api/payments', 'member')).data.notifications[0].title, 'Payment request accepted');
    const proofBytes = Buffer.alloc(5 * 1024 * 1024, 32); proofBytes.write('%PDF-1.4\n');
    const proof = { filename: 'payment.pdf', data: 'data:application/pdf;base64,' + proofBytes.toString('base64') };
    const paid = await call(`/api/payments/${id}/pay`, 'admin', { utr: 'BANK-12345', date: today(), method: 'UPI', proof });
    assert.equal(paid.status, 200, 'Payment proof larger than the old request-body limit is accepted');
    const memberState = await call('/api/payments', 'member');
    const proofDocument = memberState.data.documents.find(d=>d.kind==='payment-proof');
    assert.equal(proofDocument.size, 5 * 1024 * 1024);
    const proofDownload = await fetch(origin + proofDocument.url, { headers: { cookie: 'member' } });
    assert.equal(proofDownload.status, 200);
    assert.equal((await proofDownload.arrayBuffer()).byteLength, 5 * 1024 * 1024);
    assert.equal(paid.data.requests[0].status, 'Paid');
    assert.equal((await call('/api/payments', 'member')).data.notifications[0].title, 'Your supplier payment is complete');
    contexts.admin.permissions = [];
    assert.equal((await call('/api/payments', 'admin')).status, 403, 'Permission revocation takes effect on the next request');
  } finally { await new Promise(resolve => server.close(resolve)); }
});
