import { createHash, randomUUID } from 'node:crypto';
import { emptyDB, today } from '../src/lib/format.js';
import { P, has } from '../src/lib/access.js';
import { HttpError } from './http-error.js';
import { paymentProofOf } from './payment-proof.js';
import { normalizeSupplierPhone } from '../src/lib/supplier-phone.js';
import { queueSupplierWhatsapp, whatsappConfig } from './supplier-whatsapp.js';

const clean = (v, max = 300) => String(v ?? '').trim().slice(0, max);
const key = v => clean(v).toLowerCase().replace(/[^a-z0-9]/g, '');
const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const required = (v, label, max) => { const text = clean(v, max); if (!text) throw new HttpError(400, `${label} is required.`); return text; };
function requirePermission(actor, permission) { if (!has(actor, permission)) throw new HttpError(403, 'You do not have permission for this action.'); }
function visible(actor, request) { return has(actor, P.READ_ALL) || (has(actor, P.READ_SELF) && request.createdBy === actor.id); }
const audit = (db, actor, action, ref, detail = '') => { db.audit.unshift({ id: randomUUID(), user: actor.name, userId: actor.id, at: new Date().toISOString(), action, ref, detail }); };
function requestFor(db, id, actor) {
  const r = db.requests.find(r => r.id === id);
  if (!r || !visible(actor, r)) throw new HttpError(404, 'Request not found.');
  return r;
}
function documentOf(input, kind) {
  if (!input || typeof input !== 'object') throw new HttpError(400, `${kind === 'invoice' ? 'Invoice' : 'QR'} document is required.`);
  const filename = required(input.filename, 'File name', 200);
  const match = /^data:(application\/pdf|image\/png|image\/jpeg|image\/webp);base64,([A-Za-z0-9+/]*={0,2})$/.exec(input.data || '');
  if (!match) throw new HttpError(400, 'Attach a PDF, PNG, JPEG or WebP file.');
  const buffer = Buffer.from(match[2], 'base64');
  if (!buffer.length || buffer.length > 1.5 * 1024 * 1024) throw new HttpError(400, 'Each attachment must be no larger than 1.5 MB.');
  const valid = match[1] === 'application/pdf' ? buffer.subarray(0, 5).toString() === '%PDF-' : match[1] === 'image/png' ? buffer.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) : match[1] === 'image/jpeg' ? buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255 : buffer.subarray(0, 4).toString() === 'RIFF' && buffer.subarray(8, 12).toString() === 'WEBP';
  if (!valid) throw new HttpError(400, 'File content does not match a supported PDF or image.');
  return { id: randomUUID(), filename, data: input.data, kind, mime: match[1], hash: createHash('sha256').update(buffer).digest('hex') };
}
export function createRequest(db, fields, actor) {
  requirePermission(actor, P.CREATE);
  const next = structuredClone(db);
  const supplier = required(fields.supplier, 'Supplier name');
  const supplierPhone = normalizeSupplierPhone(fields.supplierPhone);
  if (clean(fields.supplierPhone) && !supplierPhone) throw new HttpError(400, 'Enter a valid supplier WhatsApp number with country code, or a 10-digit Indian mobile number.');
  const invoiceRef = required(fields.invoiceRef, 'Invoice number');
  if (!key(supplier) || !key(invoiceRef)) throw new HttpError(400, 'Enter a valid supplier and invoice number.');
  const amount = Number(fields.amount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e10 || Math.round(amount * 100) / 100 !== amount) throw new HttpError(400, 'Enter a valid amount with up to two decimal places.');
  const gstin = required(fields.gstin, 'Supplier GSTIN').toUpperCase();
  if (!/^[0-9]{2}[A-Z0-9]{13}$/.test(gstin)) throw new HttpError(400, 'Enter a valid 15-character GSTIN.');
  const paymentOption = clean(fields.paymentOption);
  const beneficiary = required(fields.beneficiary, 'Beneficiary name');
  const upiId = clean(fields.upiId).toLowerCase();
  const account = clean(fields.account).replace(/\s/g, '');
  const ifsc = clean(fields.ifsc).toUpperCase();
  if (!['UPI', 'Bank transfer'].includes(paymentOption)) throw new HttpError(400, 'Select UPI or bank transfer.');
  if (paymentOption === 'UPI' && !/^[\w.\-]{2,256}@[a-zA-Z][a-zA-Z0-9.-]{1,64}$/.test(upiId)) throw new HttpError(400, 'Enter the supplier’s UPI ID.');
  if (paymentOption === 'Bank transfer' && (!/^\d{6,24}$/.test(account) || !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc))) throw new HttpError(400, 'Enter a valid bank account number and IFSC.');
  const invoice = fields.invoice == null ? null : documentOf(fields.invoice, 'invoice');
  const qr = fields.qr ? documentOf(fields.qr, 'qr') : null;
  const invoiceKey = key(invoiceRef);
  const supplierKeys = [key(supplier), ...(gstin ? [key(gstin)] : [])];
  const payeeKey = paymentOption === 'UPI' ? `upi:${upiId}` : `bank:${ifsc}:${account}`;
  const duplicate = next.requests.some(r => r.status !== 'Rejected' && ((r.invoiceKey === invoiceKey && (r.payeeKey === payeeKey || r.supplierKeys.some(k => supplierKeys.includes(k)))) || (invoice && next.documents.some(d => d.requestId === r.id && d.kind === 'invoice' && d.hash === invoice.hash))));
  if (duplicate) throw new HttpError(409, 'This invoice has already been submitted or paid. Ask an admin to check the existing request before sending it again.');
  const createdAt = new Date().toISOString();
  const id = `REQ-${String(next.requests.length + 1).padStart(5, '0')}`;
  const request = { id, supplier, supplierPhone, supplierKeys, gstin, invoiceRef, invoiceKey, payeeKey, amount, paymentOption, beneficiary, upiId: paymentOption === 'UPI' ? upiId : '', account: paymentOption === 'Bank transfer' ? account : '', ifsc: paymentOption === 'Bank transfer' ? ifsc : '', bankName: clean(fields.bankName), dueDate: clean(fields.dueDate, 10), remarks: clean(fields.remarks, 3000), status: 'Pending payment', createdBy: actor.id, createdByName: actor.name, createdAt, payment: null };
  if (request.dueDate && !validDate(request.dueDate)) throw new HttpError(400, 'Enter a valid required-by date.');
  next.requests.unshift(request);
  next.documents.push(...(invoice ? [{ ...invoice, requestId: id }] : []), ...(qr ? [{ ...qr, requestId: id }] : []));
  next.notifications.unshift({ id: randomUUID(), requestId: id, audience: 'admins', title: 'New payment request', text: `${actor.name} requested ₹${amount.toLocaleString('en-IN')} for ${supplier} · ${invoiceRef}.`, at: createdAt, readBy: [] });
  audit(next, actor, 'Payment requested', id, invoiceRef);
  return next;
}
export function acceptRequest(db, id, actor) {
  requirePermission(actor, P.PAY);
  const next = structuredClone(db); const r = requestFor(next, id, actor);
  if (r.status !== 'Pending payment') throw new HttpError(409, 'Only a pending request can be accepted.');
  r.status = 'Accepted'; r.acceptedBy = actor.id; r.acceptedByName = actor.name; r.acceptedAt = new Date().toISOString();
  next.notifications.unshift({ id: randomUUID(), requestId: id, audience: r.createdBy, title: 'Payment request accepted', text: `${r.supplier} · ${r.invoiceRef} has been accepted by ${actor.name}.`, at: r.acceptedAt, readBy: [] });
  audit(next, actor, 'Request accepted', id); return next;
}
export function settleRequest(db, id, fields, actor, options = {}) {
  requirePermission(actor, P.PAY);
  const next = structuredClone(db); const r = requestFor(next, id, actor);
  if (!['Pending payment', 'Accepted'].includes(r.status)) throw new HttpError(409, 'This request is already paid or closed.');
  const utr = required(fields.utr, 'UTR / bank reference');
  const utrKey = key(utr);
  if (utrKey.length < 4) throw new HttpError(400, 'Enter a valid UTR / bank reference.');
  if (next.requests.some(x => x.payment?.utrKey === utrKey)) throw new HttpError(409, 'This UTR / bank reference has already been used.');
  const date = required(fields.date, 'Payment date', 10);
  if (!validDate(date) || date > today()) throw new HttpError(400, 'Enter a valid payment date, not in the future.');
  const method = required(fields.method, 'Payment method');
  if (!['NEFT', 'RTGS', 'IMPS', 'UPI', 'Bank transfer'].includes(method)) throw new HttpError(400, 'Select a valid payment method.');
  const proof = fields.proof == null ? null : paymentProofOf(fields.proof);
  if (proof) { next.documents.push({ ...proof, requestId: id }); audit(next, actor, 'Payment proof attached', id, proof.filename); }
  r.payment = { proofDocumentId: proof?.id || null, utr, utrKey, date, method, remarks: clean(fields.remarks, 3000), amount: r.amount, recordedBy: actor.id, recordedByName: actor.name, recordedAt: new Date().toISOString() };
  r.status = 'Paid';
  r.payment.supplierWhatsapp = queueSupplierWhatsapp(r, options.whatsappConfig || whatsappConfig({}));
  next.notifications.unshift({ id: randomUUID(), requestId: id, audience: r.createdBy, title: 'Your supplier payment is complete', text: `${r.supplier} · ${r.invoiceRef} has been paid. UTR: ${utr}.${proof ? ' Payment proof attached.' : ''}`, at: new Date().toISOString(), readBy: [] });
  audit(next, actor, 'Payment recorded', id, utr);
  return next;
}
export function rejectRequest(db, id, fields, actor) {
  requirePermission(actor, P.PAY);
  const next = structuredClone(db); const r = requestFor(next, id, actor);
  if (!['Pending payment', 'Accepted'].includes(r.status)) throw new HttpError(409, 'Only an unpaid request can be rejected.');
  r.rejectionReason = required(fields.reason, 'Rejection reason', 3000); r.status = 'Rejected';
  next.notifications.unshift({ id: randomUUID(), requestId: id, audience: r.createdBy, title: 'Payment request rejected', text: `${r.supplier} · ${r.invoiceRef}: ${r.rejectionReason}`, at: new Date().toISOString(), readBy: [] });
  audit(next, actor, 'Request rejected', id, r.rejectionReason); return next;
}
const notificationVisible = (n, actor) => n.audience === actor.id || (n.audience === 'admins' && has(actor, P.PAY) && has(actor, P.READ_ALL));
export function markRead(db, id, actor) {
  const next = structuredClone(db); const n = next.notifications.find(n => n.id === id && notificationVisible(n, actor));
  if (!n) throw new HttpError(404, 'Notification not found.');
  if (!n.readBy.includes(actor.id)) n.readBy.push(actor.id);
  return next;
}
export function stateFor(db, actor) {
  if (!has(actor, P.READ_SELF) && !has(actor, P.READ_ALL)) throw new HttpError(403, 'Your account does not have payment request access.');
  const requests = db.requests.filter(r => visible(actor, r)).map(({ supplierKeys, payeeKey, invoiceKey, ...r }) => r);
  const ids = new Set(requests.map(r => r.id));
  return { ...emptyDB(), requests, documents: db.documents.filter(d => ids.has(d.requestId)).map(({ hash, data, ...d }) => ({ ...d, url: `/api/payments/documents/${d.id}` })), audit: db.audit.filter(a => ids.has(a.ref)), notifications: db.notifications.filter(n => notificationVisible(n, actor)).slice(0, 100).map(({ readBy, audience, ...n }) => ({ ...n, read: readBy.includes(actor.id) })) };
}
export function documentFor(db, id, actor) {
  const d = db.documents.find(d => d.id === id); if (!d) throw new HttpError(404, 'Document not found.');
  requestFor(db, d.requestId, actor); return d;
}
