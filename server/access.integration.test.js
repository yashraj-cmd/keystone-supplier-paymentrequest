import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createAccessService, actorFromContext } from './access.js';
import { createLocalAuth } from './local-auth.js';
import { P } from '../src/lib/access.js';

test('independent database seeds Yashraj, supports user/role management, and protects the last admin', { skip: !process.env.PAYMENT_TEST_DATABASE_URL }, async () => {
  const { default: pg } = await import('pg');
  const schema = 'supplier_test_' + randomUUID().replaceAll('-', '');
  assert.match(schema, /^supplier_test_[a-f0-9]{32}$/);
  const root = new pg.Pool({ connectionString: process.env.PAYMENT_TEST_DATABASE_URL, max: 1 });
  let pool;
  try {
    await root.query(`create schema ${schema}`);
    pool = new pg.Pool({ connectionString: process.env.PAYMENT_TEST_DATABASE_URL, options: `-c search_path=${schema}`, max: 3 });
    for (const migration of ['001_payment_workspace.sql', '002_independent_access.sql']) await pool.query(await readFile(new URL(`../migrations/${migration}`, import.meta.url), 'utf8'));
    const seeded = await pool.query('select id,email from supplier_payment_users');
    assert.equal(seeded.rows.length, 1); assert.equal(seeded.rows[0].email, 'yashraj@keystonecommerce.in');
    const admin = { ...seeded.rows[0], name: 'Yashraj', permissions: Object.values(P) };
    const service = createAccessService(pool);
    await assert.rejects(service.list({ id: randomUUID(), permissions: [P.CREATE, P.READ_SELF] }), e => e.status === 403);
    let data = await service.list(admin);
    assert.deepEqual(data.users[0].roles, ['super_admin']);
    await assert.rejects(service.saveUser(admin, { name: 'Yashraj', email: admin.email, roles: ['procurement'], is_active: true }, admin.id), e => e.status === 409);
    await assert.rejects(service.saveUser(admin, { name: 'Yashraj', email: admin.email, roles: ['super_admin'], is_active: false }, admin.id), e => e.status === 409);
    await service.saveUser(admin, { name: 'Procurement Test', email: 'procurement.test@example.com', roles: ['procurement'], is_active: true });
    data = await service.list(admin); const member = data.users.find(u => u.email === 'procurement.test@example.com');
    let sent;
    const auth = createLocalAuth({ pool, env: { SESSION_SECRET: 'local-integration-test-secret-'.repeat(2) }, gmail: { send: async email => { sent = email; } } });
    await assert.rejects(auth.request('/api/auth/send-otp', { method: 'POST', body: { email: 'unknown@example.com' } }), e => e.status === 403);
    await auth.request('/api/auth/send-otp', { method: 'POST', body: { email: member.email } });
    const verified = await auth.request('/api/auth/verify-otp', { method: 'POST', body: { email: member.email, otp: sent.code } });
    const cookie = verified.cookies[0].split(';')[0];
    let actor = actorFromContext((await auth.request('/api/auth/me', { cookie })).data);
    assert.equal(actor.permissions.includes(P.CREATE), true); assert.equal(actor.permissions.includes(P.PAY), false);
    await service.saveRole(admin, { name: 'Custom Buyer', key: 'custom_buyer', permissions: [P.CREATE, P.READ_SELF] });
    data = await service.list(admin); const role = data.roles.find(r => r.key === 'custom_buyer');
    await service.saveUser(admin, { ...member, roles: [role.key] }, member.id);
    await service.saveRole(admin, { ...role, permissions: [P.READ_SELF] }, role.id);
    actor = actorFromContext((await auth.request('/api/auth/me', { cookie })).data);
    assert.equal(actor.permissions.includes(P.CREATE), false, 'Existing sessions use the current permission list');
    await service.saveUser(admin, { ...member, roles: [role.key], is_active: false }, member.id);
    assert.equal((await auth.request('/api/auth/me', { cookie })).status, 401);
    const superRole = data.roles.find(r => r.key === 'super_admin');
    await assert.rejects(service.saveRole(admin, { ...superRole, permissions: [] }, superRole.id), e => e.status === 403);
    assert.equal((await pool.query('select count(*)::int as count from supplier_payment_access_audit')).rows[0].count, 5);
  } finally {
    await pool?.end();
    await root.query(`drop schema if exists ${schema} cascade`);
    await root.end();
  }
});
