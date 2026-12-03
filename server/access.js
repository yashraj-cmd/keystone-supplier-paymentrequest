import { P, has } from '../src/lib/access.js';
import { HttpError } from './http-error.js';

export function actorFromContext(context) {
  if (!context?.authenticated || !context.user?.id || context.user.is_active === false) throw new HttpError(401, 'Sign in to Supplier Payments.');
  const user = context.user;
  return { id: user.id, name: user.name || user.email, email: user.email, roles: context.roles || [], permissions: Object.values(P).filter(p => context.permissions?.includes(p)), initials: (user.name || user.email || '').split(/\s+/).slice(0, 2).map(s => s[0]).join('').toUpperCase() };
}
const requireAdmin = actor => { if (!has(actor, P.ACCESS_MANAGE)) throw new HttpError(403, 'Only an access administrator can manage users and roles.'); };
const text = (value, max = 200) => String(value ?? '').trim().slice(0, max);
const uuid = value => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export function createAccessService(pool) {
  async function transaction(change) {
    const client = await pool.connect();
    try {
      await client.query('begin');
      // Serialize access changes to prevent concurrent last-admin demotions.
      await client.query('select pg_advisory_xact_lock(71310602)');
      const result = await change(client);
      const { rows } = await client.query("select count(distinct u.id)::int as count from supplier_payment_users u join supplier_payment_user_effective_permissions p on p.user_id = u.id where u.is_active and p.permission = 'access.manage'");
      if (!rows[0].count) throw new HttpError(409, 'Keep at least one active Super Admin or access administrator.');
      await client.query('commit'); return result;
    } catch (error) { await client.query('rollback'); if (error.code === '23505') throw new HttpError(409, 'That email or role key already exists.'); throw error; }
    finally { client.release(); }
  }
  async function rolesFor(client, keys) {
    if (!Array.isArray(keys) || !keys.length || keys.some(k => typeof k !== 'string')) throw new HttpError(400, 'Assign at least one role.');
    const roles = await client.query('select id, key from supplier_payment_roles where key = any($1::text[])', [[...new Set(keys)]]);
    if (roles.rows.length !== new Set(keys).size) throw new HttpError(400, 'One or more roles do not exist.'); return roles.rows;
  }
  return {
    async list(actor) {
      requireAdmin(actor);
      const [users, roles, permissions] = await Promise.all([
        pool.query("select u.id, u.email, u.name, u.is_active, coalesce(array_agg(r.key order by r.key) filter (where r.key is not null), '{}') as roles from supplier_payment_users u left join supplier_payment_user_roles ur on ur.user_id=u.id left join supplier_payment_roles r on r.id=ur.role_id group by u.id order by u.created_at, u.email"),
        pool.query("select r.id, r.key, r.name, r.is_system, coalesce(array_agg(rp.permission order by rp.permission) filter (where rp.permission is not null), '{}') as permissions from supplier_payment_roles r left join supplier_payment_role_permissions rp on rp.role_id=r.id group by r.id order by r.key"),
        pool.query('select key, description from supplier_payment_permissions order by key'),
      ]);
      return { users: users.rows, roles: roles.rows, permissions: permissions.rows };
    },
    async saveUser(actor, fields, id) {
      requireAdmin(actor);
      if (id && !uuid(id)) throw new HttpError(400, 'Invalid user ID.');
      const name = text(fields.name); const email = text(fields.email, 254).toLowerCase();
      if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'A name and valid email are required.');
      if (typeof fields.is_active !== 'boolean') throw new HttpError(400, 'Choose an active or inactive status.');
      return transaction(async client => {
        const roles = await rolesFor(client, fields.roles);
        let userId = id;
        if (id) {
          const changed = await client.query('update supplier_payment_users set name=$1, is_active=$2 where id=$3 and email=$4 returning id', [name, fields.is_active, id, email]);
          if (!changed.rows.length) throw new HttpError(404, 'User not found. Existing email addresses cannot be changed.');
          await client.query('delete from supplier_payment_user_roles where user_id=$1', [id]);
          if (!fields.is_active) await client.query('delete from supplier_payment_sessions where user_id=$1', [id]);
        } else {
          const added = await client.query('insert into supplier_payment_users (name,email,is_active) values ($1,$2,$3) returning id', [name, email, fields.is_active]); userId = added.rows[0].id;
        }
        for (const role of roles) await client.query('insert into supplier_payment_user_roles (user_id,role_id) values ($1,$2)', [userId, role.id]);
        await client.query('insert into supplier_payment_access_audit (actor_id, action, target_id) values ($1,$2,$3)', [actor.id, id ? 'User access updated' : 'User created', userId]);
        return { success: true };
      });
    },
    async saveRole(actor, fields, id) {
      requireAdmin(actor);
      if (id && !uuid(id)) throw new HttpError(400, 'Invalid role ID.');
      const name = text(fields.name, 100); const key = text(fields.key, 60);
      if (!name || !/^[a-z][a-z0-9_]{1,59}$/.test(key)) throw new HttpError(400, 'Enter a name and a lowercase role key (letters, numbers and underscores).');
      if (!Array.isArray(fields.permissions) || fields.permissions.some(p => !Object.values(P).includes(p))) throw new HttpError(400, 'Choose permissions from the catalogue.');
      const wanted = [...new Set(fields.permissions)];
      if (wanted.includes(P.PAY) && !wanted.includes(P.READ_ALL)) throw new HttpError(400, 'Payment access also requires team-wide read access.');
      if (wanted.includes(P.CREATE) && !wanted.includes(P.READ_SELF) && !wanted.includes(P.READ_ALL)) throw new HttpError(400, 'Request creation also requires own-request or team-wide read access.');
      return transaction(async client => {
        let roleId = id;
        if (id) {
          const existing = await client.query('select key from supplier_payment_roles where id=$1', [id]);
          if (!existing.rows.length) throw new HttpError(404, 'Role not found.');
          if (existing.rows[0].key === 'super_admin') throw new HttpError(403, 'The system Super Admin role cannot be edited. Assign it to another user instead.');
          if (existing.rows[0].key !== key) throw new HttpError(400, 'Existing role keys cannot be changed.');
          await client.query('update supplier_payment_roles set name=$1 where id=$2', [name, id]);
          await client.query('delete from supplier_payment_role_permissions where role_id=$1', [id]);
        } else {
          const added = await client.query('insert into supplier_payment_roles (name,key) values ($1,$2) returning id', [name, key]); roleId = added.rows[0].id;
        }
        for (const permission of wanted) await client.query('insert into supplier_payment_role_permissions (role_id,permission) values ($1,$2)', [roleId, permission]);
        await client.query('insert into supplier_payment_access_audit (actor_id,action,target_id) values ($1,$2,$3)', [actor.id, id ? 'Role permissions updated' : 'Role created', roleId]);
        return { success: true };
      });
    },
  };
}
