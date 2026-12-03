import { createHash, createHmac, randomBytes, randomInt } from 'node:crypto';
import { HttpError } from './http-error.js';
import { createGmailSender } from './gmail.js';

const digest = value => createHash('sha256').update(value).digest('hex');
export function createLocalAuth({ pool, env = process.env, gmail = createGmailSender(env) }) {
  const secret = env.SESSION_SECRET;
  const ready = () => { if (!secret || secret.length < 32) throw new HttpError(503, 'Set SESSION_SECRET to at least 32 random characters.'); };
  const otpHash = (email, otp) => createHmac('sha256', secret).update(`${email}:${otp}`).digest('hex');
  const cookieValue = cookie => cookie.split(';').map(v => v.trim()).find(v => v.startsWith('supplier_session='))?.slice('supplier_session='.length);
  const sessionCookie = (value, age = 30 * 86400) => `supplier_session=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${env.NODE_ENV === 'production' ? '; Secure' : ''}`;
  async function userFor(email) {
    const { rows } = await pool.query('select id, name, email, is_active from supplier_payment_users where email = $1', [email]);
    const user = rows[0]; if (!user || !user.is_active) throw new HttpError(403, 'This email is not registered or the account is inactive. Contact your Supplier Payments admin.');
    return user;
  }
  async function contextFor(user) {
    const permissions = await pool.query('select permission from supplier_payment_user_effective_permissions where user_id = $1', [user.id]);
    const roles = await pool.query('select r.key from supplier_payment_user_roles ur join supplier_payment_roles r on r.id = ur.role_id where ur.user_id = $1', [user.id]);
    return { authenticated: true, user, permissions: permissions.rows.map(r => r.permission), roles: roles.rows.map(r => r.key) };
  }
  async function rate(key, limit) {
    const { rows } = await pool.query(`insert into supplier_payment_auth_rate (key, count, window_at) values ($1, 1, now())
      on conflict (key) do update set count = case when supplier_payment_auth_rate.window_at < now() - interval '10 minutes' then 1 else supplier_payment_auth_rate.count + 1 end,
      window_at = case when supplier_payment_auth_rate.window_at < now() - interval '10 minutes' then now() else supplier_payment_auth_rate.window_at end returning count`, [digest(key)]);
    if (rows[0].count > limit) throw new HttpError(429, 'Too many attempts. Please wait 10 minutes and try again.');
  }
  return {
    async request(path, { method = 'GET', body = {}, cookie = '', ip = 'unknown' } = {}) {
      ready();
      if (path === '/api/auth/send-otp' && method === 'POST') {
        const email = String(body.email || '').trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new HttpError(400, 'Enter a valid work email.');
        await rate(`send:ip:${ip}`, 30); await rate(`send:email:${email}`, 10);
        await userFor(email);
        const otp = String(randomInt(100000, 1000000)); const hash = otpHash(email, otp);
        const { rows } = await pool.query(`insert into supplier_payment_otps (email, hash, expires_at, issued_at, attempts) values ($1, $2, now() + interval '5 minutes', now(), 0)
          on conflict (email) do update set hash = excluded.hash, expires_at = excluded.expires_at, issued_at = excluded.issued_at, attempts = 0
          where supplier_payment_otps.issued_at <= now() - interval '30 seconds' returning email`, [email, hash]);
        if (!rows.length) throw new HttpError(429, 'Please wait 30 seconds before requesting another code.');
        try { await gmail.send({ to: email, code: otp }); }
        catch { await pool.query('delete from supplier_payment_otps where email = $1 and hash = $2', [email, hash]); throw new HttpError(503, 'The login code could not be delivered. Please try again.'); }
        return { status: 200, data: { success: true }, cookies: [] };
      }
      if (path === '/api/auth/verify-otp' && method === 'POST') {
        const email = String(body.email || '').trim().toLowerCase(); const otp = String(body.otp || '');
        await rate(`verify:ip:${ip}`, 60); await rate(`verify:email:${email}`, 30);
        if (!/^\d{6}$/.test(otp)) throw new HttpError(400, 'Enter the six-digit email code.');
        const { rows } = await pool.query('delete from supplier_payment_otps where email = $1 and hash = $2 and expires_at > now() and attempts < 5 returning email', [email, otpHash(email, otp)]);
        if (!rows.length) { await pool.query('update supplier_payment_otps set attempts = attempts + 1 where email = $1 and expires_at > now() and attempts < 5', [email]); throw new HttpError(400, 'Invalid or expired code.'); }
        const user = await userFor(email); const token = randomBytes(32).toString('base64url');
        await pool.query("insert into supplier_payment_sessions (hash, user_id, email, expires_at) values ($1, $2, $3, now() + interval '30 days')", [digest(token), String(user.id), user.email]);
        return { status: 200, data: { success: true }, cookies: [sessionCookie(token)] };
      }
      if (path === '/api/auth/logout' && method === 'POST') {
        const token = cookieValue(cookie); if (token) await pool.query('delete from supplier_payment_sessions where hash = $1', [digest(token)]);
        return { status: 200, data: { success: true }, cookies: [sessionCookie('', 0)] };
      }
      if (path === '/api/auth/me' && method === 'GET') {
        const token = cookieValue(cookie);
        if (!token) return { status: 401, data: { authenticated: false }, cookies: [] };
        const { rows } = await pool.query('select email, user_id from supplier_payment_sessions where hash = $1 and expires_at > now()', [digest(token)]);
        if (!rows[0]) return { status: 401, data: { authenticated: false }, cookies: [sessionCookie('', 0)] };
        let user;
        try { user = await userFor(rows[0].email); } catch (e) { if (e instanceof HttpError) return { status: 401, data: { authenticated: false }, cookies: [sessionCookie('', 0)] }; throw e; }
        if (String(user.id) !== rows[0].user_id) return { status: 401, data: { authenticated: false }, cookies: [sessionCookie('', 0)] };
        return { status: 200, data: await contextFor(user), cookies: [] };
      }
      throw new HttpError(404, 'Authentication endpoint not found.');
    },
  };
}
