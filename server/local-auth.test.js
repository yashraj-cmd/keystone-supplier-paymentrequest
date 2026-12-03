import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLocalAuth } from './local-auth.js';
import { actorFromContext } from './access.js';
import { P } from '../src/lib/access.js';

function fixture() {
  const state = { user: { id: 'u1', name: 'Buyer', email: 'buyer@example.com', is_active: true }, permissions: ['supplier-payment.create', 'supplier-payment.read.self'], otp: null, sessions: new Map(), sent: null, rateCount: 1 };
  const pool = { query: async (sql, args = []) => {
    if (sql.startsWith('select id, name')) return { rows: state.user && args[0] === state.user.email ? [state.user] : [] };
    if (sql.startsWith('select permission')) return { rows: state.permissions.map(permission => ({ permission })) };
    if (sql.startsWith('select r.key')) return { rows: [{ key: 'member' }] };
    if (sql.startsWith('insert into supplier_payment_auth_rate')) return { rows: [{ count: state.rateCount }] };
    if (sql.startsWith('insert into supplier_payment_otps')) {
      if (state.otp?.cooldown) return { rows: [] };
      state.otp = { email: args[0], hash: args[1], attempts: 0, expired: false, cooldown: true }; return { rows: [{ email: args[0] }] };
    }
    if (sql.startsWith('delete from supplier_payment_otps')) {
      const valid = state.otp && state.otp.email === args[0] && state.otp.hash === args[1] && !state.otp.expired && state.otp.attempts < 5;
      if (valid) { state.otp = null; return { rows: [{ email: args[0] }] }; } return { rows: [] };
    }
    if (sql.startsWith('update supplier_payment_otps')) { if (state.otp) state.otp.attempts++; return { rows: [] }; }
    if (sql.startsWith('insert into supplier_payment_sessions')) { state.sessions.set(args[0], { user_id: args[1], email: args[2] }); return { rows: [] }; }
    if (sql.startsWith('select email, user_id')) return { rows: state.sessions.has(args[0]) ? [state.sessions.get(args[0])] : [] };
    if (sql.startsWith('delete from supplier_payment_sessions')) { state.sessions.delete(args[0]); return { rows: [] }; }
    throw new Error(`Unexpected SQL: ${sql}`);
  } };
  const auth = createLocalAuth({ pool, env: { SESSION_SECRET: 'test-secret-'.repeat(4), NODE_ENV: 'production' }, gmail: { send: async input => { state.sent = input; } } });
  return { auth, state };
}
test('Gmail OTP is hashed, consumed once, and establishes an HttpOnly server session', async () => {
  const { auth, state } = fixture();
  await auth.request('/api/auth/send-otp', { method: 'POST', body: { email: 'BUYER@example.com' } });
  assert.match(state.sent.code, /^\d{6}$/); assert.notEqual(state.otp.hash, state.sent.code); assert.equal(state.otp.hash.length, 64);
  await assert.rejects(auth.request('/api/auth/send-otp', { method: 'POST', body: { email: 'buyer@example.com' } }), e => e.status === 429);
  const verified = await auth.request('/api/auth/verify-otp', { method: 'POST', body: { email: state.sent.to, otp: state.sent.code } });
  assert.match(verified.cookies[0], /HttpOnly/); assert.match(verified.cookies[0], /Secure/);
  const cookie = verified.cookies[0].split(';')[0];
  assert.equal((await auth.request('/api/auth/me', { cookie })).data.user.id, 'u1');
  await assert.rejects(auth.request('/api/auth/verify-otp', { method: 'POST', body: { email: state.sent.to, otp: state.sent.code } }), /Invalid or expired/);
  state.permissions = ['supplier-payment.read.self'];
  assert.equal(actorFromContext((await auth.request('/api/auth/me', { cookie })).data).permissions.includes(P.CREATE), false);
  await auth.request('/api/auth/logout', { method: 'POST', cookie });
  assert.equal((await auth.request('/api/auth/me', { cookie })).status, 401);
});
test('wrong codes lock after five failures; expired codes and inactive accounts fail closed', async () => {
  const { auth, state } = fixture();
  await auth.request('/api/auth/send-otp', { method: 'POST', body: { email: state.user.email } });
  for (let i = 0; i < 5; i++) await assert.rejects(auth.request('/api/auth/verify-otp', { method: 'POST', body: { email: state.user.email, otp: '000000' } }));
  await assert.rejects(auth.request('/api/auth/verify-otp', { method: 'POST', body: { email: state.user.email, otp: state.sent.code } }));
  state.otp.attempts = 0; state.otp.expired = true;
  await assert.rejects(auth.request('/api/auth/verify-otp', { method: 'POST', body: { email: state.user.email, otp: state.sent.code } }));
  state.user.is_active = false;
  await assert.rejects(auth.request('/api/auth/send-otp', { method: 'POST', body: { email: state.user.email } }), e => e.status === 403);
});
test('missing server secret never enables a fallback login', async () => {
  const auth = createLocalAuth({ pool: {}, env: {}, gmail: {} });
  await assert.rejects(auth.request('/api/auth/me'), e => e.status === 503);
});
