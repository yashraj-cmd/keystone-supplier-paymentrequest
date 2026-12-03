import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequest, acceptRequest, settleRequest, rejectRequest, stateFor, documentFor } from './request-service.js';
import { paymentProofOf } from './payment-proof.js';
import { MAX_PAYMENT_PROOF_BYTES } from '../src/lib/payment-proof.js';
import { emptyDB, today } from '../src/lib/format.js';
import { P } from '../src/lib/access.js';

const member = { id: 'buyer', name: 'Buyer', permissions: [P.CREATE, P.READ_SELF] };
const other = { ...member, id: 'other-buyer' };
const admin = { id: 'admin', name: 'Payment Admin', permissions: [P.READ_ALL, P.PAY] };
const request = () => createRequest(emptyDB(), { supplier: 'Vendor', gstin: '29ABCDE1234F1Z5', supplierPhone: '9876543210', invoiceRef: 'INV-001', amount: 1200, beneficiary: 'Vendor', paymentOption: 'UPI', upiId: 'vendor@bank' }, member);
function proof(size = 128) { const bytes = Buffer.alloc(size, 32); bytes.write('%PDF-1.4\n'); return { filename: 'payment-receipt.pdf', data: 'data:application/pdf;base64,' + bytes.toString('base64') }; }
const paidFields = () => ({ utr: 'BANK-123456', date: today(), method: 'UPI' });

test('acceptance and payment notify the requester; proof is downloadable only by authorized users', () => {
  let db = request(); const id = db.requests[0].id;
  assert.throws(() => acceptRequest(db, id, member), e => e.status === 403);
  db = acceptRequest(db, id, admin);
  assert.equal(db.requests[0].status, 'Accepted');
  assert.equal(stateFor(db, member).notifications[0].title, 'Payment request accepted');
  assert.throws(() => acceptRequest(db, id, admin), e => e.status === 409);
  db = settleRequest(db, id, { ...paidFields(), proof: proof(5 * 1024 * 1024) }, admin);
  assert.equal(db.requests[0].status, 'Paid');
  const visible = stateFor(db, member); const document = visible.documents.find(d => d.kind === 'payment-proof');
  assert.equal(document.size, 5 * 1024 * 1024);
  assert.equal(document.data, undefined);
  assert.equal(db.requests[0].payment.proofDocumentId, document.id);
  assert.equal(visible.notifications[0].title, 'Your supplier payment is complete');
  assert.match(documentFor(db, document.id, member).data, /^data:application\/pdf;base64,/);
  assert.throws(() => documentFor(db, document.id, other), e => e.status === 404);
  assert.equal(stateFor(db, other).documents.length, 0);
});
test('payment proof strictly enforces less than 10 MB without changing the request on rejection', () => {
  const db = request(); const id = db.requests[0].id;
  assert.equal(paymentProofOf(proof(MAX_PAYMENT_PROOF_BYTES - 1)).size, MAX_PAYMENT_PROOF_BYTES - 1);
  assert.throws(() => settleRequest(db, id, { ...paidFields(), proof: proof(MAX_PAYMENT_PROOF_BYTES) }, admin), e => e.status === 413);
  assert.throws(() => paymentProofOf(proof(MAX_PAYMENT_PROOF_BYTES + 1)), e => e.status === 413);
  assert.equal(db.requests[0].status, 'Pending payment'); assert.equal(db.documents.length, 0);
});
test('document formats are checked and accepted requests can still be rejected with a notification', () => {
  assert.equal(paymentProofOf({ filename: 'confirmation.txt', data: 'data:text/plain;base64,' + Buffer.from('Bank transfer confirmation').toString('base64') }).mime, 'text/plain');
  assert.throws(() => paymentProofOf({ filename: 'not-a-pdf.pdf', data: 'data:application/pdf;base64,aGVsbG8=' }), /file type/);
  assert.throws(() => paymentProofOf({ filename: 'program.exe', data: 'data:application/octet-stream;base64,aGVsbG8=' }), /Use a PDF/);
  let db = request(); const id = db.requests[0].id;
  db = acceptRequest(db, id, admin);
  db = rejectRequest(db, id, { reason: 'Supplier details need correction' }, admin);
  assert.equal(stateFor(db, member).notifications[0].title, 'Payment request rejected');
});
