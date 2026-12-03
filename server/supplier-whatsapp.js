import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { HttpError } from './http-error.js';
import { normalizeSupplierPhone } from '../src/lib/supplier-phone.js';
import { money } from '../src/lib/format.js';

export function whatsappConfig(env = process.env) {
  const enabled = env.NODE_ENV === 'production' && env.WHATSAPP_ENABLED === 'true';
  let publicOrigin = null;
  try { const url = new URL(env.PUBLIC_APP_URL); if (url.protocol === 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname) && !url.username && !url.password) publicOrigin = url.origin; } catch {}
  const secret = env.WHATSAPP_MEDIA_SECRET || env.SESSION_SECRET || '';
  return { enabled, ready: enabled && Boolean(env.AISENSY_API_KEY && env.AISENSY_PAYMENT_CAMPAIGN),
    apiKey: env.AISENSY_API_KEY, campaign: env.AISENSY_PAYMENT_CAMPAIGN,
    imageCampaign: env.AISENSY_PAYMENT_IMAGE_CAMPAIGN, documentCampaign: env.AISENSY_PAYMENT_DOCUMENT_CAMPAIGN,
    publicOrigin, secret, endpoint: 'https://backend.aisensy.com/campaign/t1/api/v2', source: 'Supplier_Payments' };
}
const sign = (id, expires, secret) => createHmac('sha256', secret).update(`supplier-payment-proof:${id}:${expires}`).digest('hex');
export function signedProofURL(config, id, now = Date.now()) {
  if (!config.publicOrigin || config.secret.length < 32) return null;
  const expires = Math.floor(now / 1000) + 3600;
  const url = new URL(`/api/public/payment-proof/${id}`, config.publicOrigin);
  url.searchParams.set('expires', String(expires)); url.searchParams.set('signature', sign(id, expires, config.secret)); return url.href;
}
export function publicProof(db, id, params, config, now = Date.now()) {
  const expires = Number(params.get('expires')); const signature = params.get('signature') || '';
  if (config.secret.length < 32 || !Number.isSafeInteger(expires) || expires <= Math.floor(now / 1000) || expires > Math.floor(now / 1000) + 86400 || !/^[a-f0-9]{64}$/.test(signature)) throw new HttpError(403, 'This payment proof link is invalid or expired.');
  const expected = sign(id, expires, config.secret);
  if (!timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) throw new HttpError(403, 'This payment proof link is invalid or expired.');
  const document = db.documents.find(d => d.id === id && d.kind === 'payment-proof');
  if (!document || !db.requests.some(r => r.id === document.requestId && r.status === 'Paid')) throw new HttpError(404, 'Payment proof not found.');
  return document;
}
export function queueSupplierWhatsapp(request, config, now = Date.now()) {
  const phone = normalizeSupplierPhone(request.supplierPhone);
  if (!phone) return { status: 'no-number', attempts: 0 };
  if (!config.enabled) return { status: 'disabled', attempts: 0 };
  if (!config.ready) return { status: 'not-configured', attempts: 0 };
  return { status: 'queued', attempts: 0, nextAttemptAt: now, eventId: `supplier-payment-paid:${request.id}` };
}
export function createSupplierWhatsapp({ store, env = process.env, config = whatsappConfig(env), fetchImpl = fetch, now = Date.now } = {}) {
  let running = null;
  function payloadFor(db, request) {
    const proof = db.documents.find(d => d.id === request.payment.proofDocumentId && d.kind === 'payment-proof');
    const mediaCampaign = proof && (['image/png', 'image/jpeg'].includes(proof.mime) ? config.imageCampaign : config.documentCampaign);
    const mediaURL = proof && mediaCampaign ? signedProofURL(config, proof.id, now()) : null;
    return { apiKey: config.apiKey, campaignName: mediaURL ? mediaCampaign : config.campaign,
      destination: normalizeSupplierPhone(request.supplierPhone), userName: request.supplier, source: config.source,
      templateParams: [request.supplier, request.invoiceRef, money(request.amount), request.payment.utr, request.payment.date],
      ...(mediaURL ? { media: { url: mediaURL, filename: proof.filename } } : {}) };
  }
  async function process(limit, onlyId) {
    if (!config.ready) return { processed: 0, enabled: config.enabled, configured: config.ready };
    let processed = 0;
    for (let i = 0; i < limit; i++) {
      const snapshot = await store.read();
      const due = r => r.status === 'Paid' && (!onlyId || r.id === onlyId) && r.payment?.supplierWhatsapp &&
        ((['queued', 'retrying'].includes(r.payment.supplierWhatsapp.status) && (r.payment.supplierWhatsapp.nextAttemptAt || 0) <= now()) ||
        (r.payment.supplierWhatsapp.status === 'sending' && r.payment.supplierWhatsapp.leaseUntil <= now()));
      if (!snapshot.requests.some(due)) break;
      const lease = randomUUID(); let requestId;
      const claimed = await store.transact(db => {
        const next = structuredClone(db); const request = next.requests.find(due);
        if (request) {
          requestId = request.id; const delivery = request.payment.supplierWhatsapp;
          delivery.status = 'sending'; delivery.lease = lease; delivery.leaseUntil = now() + 60000; delivery.attempts++;
        }
        return next;
      });
      if (!requestId) continue;
      const request = claimed.requests.find(r => r.id === requestId); const payload = payloadFor(claimed, request);
      let messageId = null; let error = null;
      try {
        const response = await fetchImpl(config.endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(15000) });
        const body = await response.json().catch(() => ({}));
        if (!response.ok || body.success === false || body.success === 'false') throw new Error(`AiSensy rejected the notification (${response.status}).`);
        messageId = String(body.submitted_message_id || body.messageId || body.message_id || body.id || 'aisensy-accepted').slice(0, 200);
      } catch (e) { error = e.message?.startsWith('AiSensy rejected') ? e.message : 'AiSensy could not be reached.'; }
      await store.transact(db => {
        const next = structuredClone(db); const request = next.requests.find(r => r.id === requestId); const delivery = request?.payment?.supplierWhatsapp;
        if (!delivery || delivery.lease !== lease) return next;
        delete delivery.lease; delete delivery.leaseUntil;
        if (!error) { delivery.status = 'submitted'; delivery.messageId = messageId; delivery.submittedAt = new Date(now()).toISOString(); delivery.mediaIncluded = Boolean(payload.media); delete delivery.lastError; }
        else { delivery.status = delivery.attempts >= 5 ? 'failed' : 'retrying'; delivery.lastError = error; delivery.nextAttemptAt = now() + Math.min(1800000, 30000 * 2 ** (delivery.attempts - 1)); }
        return next;
      });
      processed++;
    }
    return { processed };
  }
  return { config, drain(limit = 1, onlyId) {
    if (running) return running;
    running = process(limit, onlyId).finally(() => { running = null; }); return running;
  }, start() {
    if (!config.ready) return () => {};
    const run = () => { this.drain(3).catch(() => console.error('[supplier-whatsapp] Notification retry could not run.')); };
    run(); const timer = setInterval(run, 15000); timer.unref(); return () => clearInterval(timer);
  } };
}
