import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequest, acceptRequest, settleRequest, stateFor } from './request-service.js';
import { emptyDB, today } from '../src/lib/format.js';
import { P } from '../src/lib/access.js';
import { normalizeSupplierPhone } from '../src/lib/supplier-phone.js';
import { createSupplierWhatsapp, whatsappConfig, publicProof } from './supplier-whatsapp.js';
const member = { id: 'm1', name: 'Buyer', permissions: [P.CREATE, P.READ_SELF] };
const admin = { id: 'a1', name: 'Admin', permissions: [P.READ_ALL, P.PAY] };
const env = { NODE_ENV: 'production', WHATSAPP_ENABLED: 'true', AISENSY_API_KEY: 'unit-test-key', AISENSY_PAYMENT_CAMPAIGN: 'payment_summary', AISENSY_PAYMENT_DOCUMENT_CAMPAIGN: 'payment_document', AISENSY_PAYMENT_IMAGE_CAMPAIGN: 'payment_image', PUBLIC_APP_URL: 'https://payments.example.com', SESSION_SECRET: 'unit-test-secret-'.repeat(3) };
function paid(config = whatsappConfig(env)) {
  let db = createRequest(emptyDB(), { supplier: 'Vendor', supplierPhone: '9876543210', gstin: '29ABCDE1234F1Z5', invoiceRef: 'INV-1', amount: 100, beneficiary: 'Vendor', paymentOption: 'UPI', upiId: 'vendor@bank' }, member);
  db = acceptRequest(db, db.requests[0].id, admin);
  return settleRequest(db, db.requests[0].id, { date: today(), method: 'UPI', utr: 'UTR-TEST-1', proof: { filename: 'receipt.pdf', data: 'data:application/pdf;base64,' + Buffer.from('%PDF-1.4\nTest receipt').toString('base64') } }, admin, { whatsappConfig: config });
}
function memory(initial) {
  let db = initial; let queue = Promise.resolve();
  return { read: async () => structuredClone(db), transact(fn) { const result = queue.then(() => { db = fn(db); return structuredClone(db); }); queue = result.catch(() => {}); return result; } };
}
test('supplier phone is optional; provided invalid numbers are rejected and missing numbers skip notifications', () => {
  const fields = { supplier: 'Vendor', gstin: '29ABCDE1234F1Z5', invoiceRef: 'OPTIONAL-1', amount: 100, beneficiary: 'Vendor', paymentOption: 'UPI', upiId: 'vendor@bank' };
  for (const supplierPhone of [undefined, '', '   ']) {
    let db = createRequest(emptyDB(), { ...fields, supplierPhone }, member);
    assert.equal(db.requests[0].supplierPhone, null);
    db = acceptRequest(db, db.requests[0].id, admin);
    db = settleRequest(db, db.requests[0].id, { date: today(), method: 'UPI', utr: 'OPTIONAL-UTR' }, admin, { whatsappConfig: whatsappConfig(env) });
    assert.equal(db.requests[0].payment.supplierWhatsapp.status, 'no-number');
    assert.equal(db.requests[0].status, 'Paid');
  }
  assert.throws(() => createRequest(emptyDB(), { ...fields, supplierPhone: 'invalid' }, member), /valid supplier WhatsApp/);
});
test('supplier numbers normalize and local execution never sends even when the enable flag is true', async () => {
  assert.equal(normalizeSupplierPhone('98765 43210'), '+919876543210');
  assert.equal(normalizeSupplierPhone('+44 7700 900123'), '+447700900123');
  assert.equal(normalizeSupplierPhone('not-a-number'), null);
  const config = whatsappConfig({ ...env, NODE_ENV: 'development' }); const store = memory(paid(config)); let calls = 0;
  const sender = createSupplierWhatsapp({ store, config, fetchImpl: async () => { calls++; } });
  await sender.drain(); assert.equal(calls, 0); assert.equal((await store.read()).requests[0].payment.supplierWhatsapp.status, 'disabled');
});
test('AiSensy receives the supplier number, ordered summary params and a scoped signed proof URL once', async () => {
  const store = memory(paid()); let payload; let calls = 0;
  const send = async (_url, options) => { calls++; payload = JSON.parse(options.body); return new Response(JSON.stringify({ submitted_message_id: 'message-1' }), { status: 200 }); };
  const config = whatsappConfig(env); const first = createSupplierWhatsapp({ store, config, fetchImpl: send }); const second = createSupplierWhatsapp({ store, config, fetchImpl: send });
  await Promise.all([first.drain(), second.drain()]); await first.drain();
  assert.equal(calls, 1); assert.equal(payload.destination, '+919876543210'); assert.equal(payload.campaignName, 'payment_document');
  assert.deepEqual(payload.templateParams, ['Vendor', 'INV-1', '₹100.00', 'UTR-TEST-1', today()]);
  const db = await store.read(); const url = new URL(payload.media.url); const id = db.documents.find(d=>d.kind==='payment-proof').id;
  assert.equal(publicProof(db, id, url.searchParams, config).filename, 'receipt.pdf');
  assert.throws(() => publicProof(db, id, url.searchParams, config, Date.now()+3601000), e=>e.status===403);
  assert.throws(() => publicProof(db, 'different-id', url.searchParams, config), e=>e.status===403);
  assert.equal(db.requests[0].payment.supplierWhatsapp.status, 'submitted');
  const visible = JSON.stringify(stateFor(db, member)); assert.equal(visible.includes('unit-test-key'), false); assert.equal(visible.includes('signature='), false);
});
test('provider failure preserves Paid state and retries durably without re-recording the payment', async () => {
  const store = memory(paid()); let clock = Date.now(); let calls = 0;
  const sender = createSupplierWhatsapp({ store, config: whatsappConfig(env), now:()=>clock, fetchImpl: async()=>{ calls++; if(calls===1) throw new Error('offline'); return new Response(JSON.stringify({messageId:'retry-message'}),{status:200}); } });
  await sender.drain(); let db = await store.read(); assert.equal(db.requests[0].status,'Paid'); assert.equal(db.requests[0].payment.supplierWhatsapp.status,'retrying');
  await sender.drain(); assert.equal(calls,1); clock+=31000; await sender.drain(); db=await store.read(); assert.equal(calls,2); assert.equal(db.requests[0].payment.supplierWhatsapp.status,'submitted');
});
test('missing media campaign sends the summary without exposing a protected portal URL', async () => {
  const config = whatsappConfig({...env,AISENSY_PAYMENT_DOCUMENT_CAMPAIGN:''}); const store=memory(paid(config)); let payload;
  const sender=createSupplierWhatsapp({store,config,fetchImpl:async(_url,options)=>{payload=JSON.parse(options.body);return new Response('{}',{status:200});}});
  await sender.drain(); assert.equal(payload.campaignName,'payment_summary'); assert.equal(payload.media,undefined);
});
