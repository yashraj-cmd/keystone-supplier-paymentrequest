import { actorFromContext } from './access.js';
import { HttpError } from './http-error.js';
import { P, has } from '../src/lib/access.js';
import { createSupplierWhatsapp, publicProof } from './supplier-whatsapp.js';
import { createRequest, acceptRequest, settleRequest, rejectRequest, stateFor, documentFor, markRead } from './request-service.js';

function json(res, status, body) { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' }); res.end(JSON.stringify(body)); }
async function readJSON(req, maxBytes = 4500000) {
  let size = 0; const chunks = [];
  for await (const chunk of req) { size += chunk.length; if (size > maxBytes) throw new HttpError(413, 'Request attachments are too large.'); chunks.push(chunk); }
  try { const body = JSON.parse(Buffer.concat(chunks).toString()); if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error(); return body; }
  catch { throw new HttpError(400, 'A JSON object is required.'); }
}
export function createAPI({ store, auth, allowedOrigins = [], whatsapp = createSupplierWhatsapp({ store }), jobsSecret = process.env.WHATSAPP_JOBS_SECRET } = {}) {
  return async (req, res, next = () => json(res, 404, { error: 'Not found.' })) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (!path.startsWith('/api/')) return next();
    try {
      if (req.method === 'GET' && path === '/api/jobs/supplier-whatsapp') {
        if (!jobsSecret || req.headers.authorization !== 'Bearer ' + jobsSecret) throw new HttpError(403, 'Not allowed.');
        return json(res, 200, await whatsapp.drain(3));
      }
      const publicMatch = /^\/api\/public\/payment-proof\/([\w-]+)$/.exec(path);
      if (req.method === 'GET' && publicMatch) {
        const document = publicProof(await store.read(), publicMatch[1], new URL(req.url, 'http://localhost').searchParams, whatsapp.config);
        res.writeHead(200, { 'Content-Type': document.mime, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(document.filename)}`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
        return res.end(Buffer.from(document.data.slice(document.data.indexOf(',') + 1), 'base64'));
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        const origin = req.headers.origin;
        const localOrigin = `http://${req.headers.host}`;
        const origins = [...allowedOrigins, ...(process.env.NODE_ENV !== 'production' ? [localOrigin] : [])];
        if (!origin || !origins.includes(origin) || req.headers['sec-fetch-site'] === 'cross-site') throw new HttpError(403, 'Request origin is not allowed.');
        if (!req.headers['content-type']?.startsWith('application/json')) throw new HttpError(415, 'Use application/json.');
      }
      const cookie = req.headers.cookie || '';
      const forwardCookies = cookies => { if (cookies?.length) res.setHeader('Set-Cookie', cookies); };
      if (path.startsWith('/api/auth/')) {
        const method = req.method;
        const suffix = path.slice('/api/auth/'.length);
        if (!((method === 'GET' && suffix === 'me') || (method === 'POST' && ['send-otp', 'verify-otp', 'logout'].includes(suffix)))) throw new HttpError(404, 'Not found.');
        const body = method === 'POST' ? await readJSON(req) : null;
        const fields = suffix === 'send-otp' ? { email: String(body.email || '').trim().toLowerCase() } : suffix === 'verify-otp' ? { email: String(body.email || '').trim().toLowerCase(), otp: String(body.otp || '') } : {};
        const upstream = await auth.request(`/api/auth/${suffix}`, { method, cookie, ip: req.socket?.remoteAddress || 'unknown', body: method === 'POST' ? fields : undefined });
        forwardCookies(upstream.cookies);
        if (suffix === 'me' && upstream.status === 200) return json(res, 200, { authenticated: true, user: actorFromContext(upstream.data) });
        // Do not expose the upstream employee profile or cookie token to JavaScript.
        return json(res, upstream.status, suffix === 'me' ? { authenticated: false, user: null } : { success: true });
      }
      const session = await auth.request('/api/auth/me', { cookie });
      forwardCookies(session.cookies);
      if (session.status !== 200) throw new HttpError(401, 'Your session expired. Please sign in again.');
      const actor = actorFromContext(session.data);
      if (path.startsWith('/api/access') && !has(actor, P.ACCESS_MANAGE)) throw new HttpError(403, 'Only an access administrator can manage users and roles.');
      if (req.method === 'GET' && path === '/api/access') return json(res, 200, await auth.access.list(actor));
      if (req.method === 'POST' && path.startsWith('/api/access/')) {
        const accessPath = /^\/api\/access\/(users|roles)(?:\/([\w-]+))?$/.exec(path);
        if (!accessPath) throw new HttpError(404, 'Not found.');
        const fields = await readJSON(req);
        await auth.access[accessPath[1] === 'users' ? 'saveUser' : 'saveRole'](actor, fields, accessPath[2]);
        return json(res, 200, await auth.access.list(actor));
      }
      if (req.method === 'GET' && path === '/api/payments') return json(res, 200, stateFor(await store.read(), actor));
      const docMatch = /^\/api\/payments\/documents\/([\w-]+)$/.exec(path);
      if (req.method === 'GET' && docMatch) {
        const document = documentFor(await store.read(), docMatch[1], actor);
        const bytes = Buffer.from(document.data.slice(document.data.indexOf(',') + 1), 'base64');
        res.writeHead(200, { 'Content-Type': document.mime, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(document.filename)}`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
        return res.end(bytes);
      }
      if (req.method !== 'POST') throw new HttpError(404, 'Not found.');
      const isPayment = /^\/api\/payments\/REQ-\d+\/pay$/.test(path);
      if (isPayment && !has(actor, P.PAY)) throw new HttpError(403, 'You do not have permission to record payments.');
      const fields = await readJSON(req, isPayment ? Math.ceil(10 * 1024 * 1024 * 4 / 3) + 32768 : 4500000);
      const match = /^\/api\/payments\/(REQ-\d+)\/(pay|reject|accept)$/.exec(path);
      const notification = /^\/api\/notifications\/([\w-]+)\/read$/.exec(path);
      let db;
      if (path === '/api/payments') db = await store.transact(db => createRequest(db, fields, actor));
      else if (match) db = await store.transact(db => match[2] === 'accept' ? acceptRequest(db, match[1], actor) : (match[2] === 'pay' ? settleRequest : rejectRequest)(db, match[1], fields, actor, { whatsappConfig: whatsapp.config }));
      else if (notification) db = await store.transact(db => markRead(db, notification[1], actor));
      else throw new HttpError(404, 'Not found.');
      if (match?.[2] === 'pay' && whatsapp.config.ready) { try { await whatsapp.drain(1, match[1]); db = await store.read(); } catch { /* Payment is saved; the durable notification remains queued for retry. */ } }
      return json(res, 200, stateFor(db, actor));
    } catch (error) {
      if (!(error instanceof HttpError)) console.error('[payment-api]', error.message);
      json(res, error.status || 500, { error: error instanceof HttpError ? error.message : 'The payment service is unavailable. Please try again.' });
    }
  };
}
