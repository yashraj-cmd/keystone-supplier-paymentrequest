-- Independent identity and RBAC tables. No Team Portal tables are read or changed.
create table supplier_payment_users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(email)),
  name text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create table supplier_payment_roles (
  id uuid primary key default gen_random_uuid(),
  key text not null unique,
  name text not null,
  is_system boolean not null default false
);
create table supplier_payment_permissions (
  key text primary key, description text not null
);
create table supplier_payment_role_permissions (
  role_id uuid not null references supplier_payment_roles(id) on delete cascade,
  permission text not null references supplier_payment_permissions(key),
  primary key (role_id, permission)
);
create table supplier_payment_user_roles (
  user_id uuid not null references supplier_payment_users(id) on delete cascade,
  role_id uuid not null references supplier_payment_roles(id) on delete cascade,
  primary key (user_id, role_id)
);
create or replace view supplier_payment_user_effective_permissions as
select distinct ur.user_id, rp.permission
from supplier_payment_user_roles ur
join supplier_payment_role_permissions rp on rp.role_id = ur.role_id;
create table supplier_payment_access_audit (
  id uuid primary key default gen_random_uuid(), actor_id uuid not null,
  action text not null, target_id uuid not null, at timestamptz not null default now()
);
insert into supplier_payment_permissions (key, description) values
  ('supplier-payment.create', 'Submit supplier invoice requests'),
  ('supplier-payment.read.self', 'View own requests and supporting documents'),
  ('supplier-payment.read.all', 'View all team payment requests'),
  ('supplier-payment.pay', 'Record payments, reject requests and receive admin notifications'),
  ('access.manage', 'Manage portal users, roles and permissions');
insert into supplier_payment_roles (key, name, is_system) values
  ('super_admin', 'Super Admin', true),
  ('admin', 'Payment Admin', true),
  ('procurement', 'Procurement Member', true),
  ('viewer', 'Finance Viewer', true);
insert into supplier_payment_role_permissions (role_id, permission)
select r.id, p.key from supplier_payment_roles r cross join supplier_payment_permissions p
where r.key = 'super_admin'
or (r.key = 'admin' and p.key <> 'access.manage')
or (r.key = 'procurement' and p.key in ('supplier-payment.create', 'supplier-payment.read.self'))
or (r.key = 'viewer' and p.key = 'supplier-payment.read.all');
insert into supplier_payment_users (email, name)
values ('yashraj@keystonecommerce.in', 'Yashraj');
insert into supplier_payment_user_roles (user_id, role_id)
select u.id, r.id from supplier_payment_users u cross join supplier_payment_roles r
where u.email = 'yashraj@keystonecommerce.in' and r.key = 'super_admin';
