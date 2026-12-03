create table if not exists supplier_payment_workspace (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
insert into supplier_payment_workspace (id, data)
values ('default', '{"version":1,"requests":[],"documents":[],"audit":[],"notifications":[]}')
on conflict (id) do nothing;

-- Separate OTP/session tables; existing Team Portal users and roles are read-only.
create table if not exists supplier_payment_otps (
  email text primary key, hash text not null, expires_at timestamptz not null,
  issued_at timestamptz not null, attempts integer not null default 0
);
create table if not exists supplier_payment_sessions (
  hash text primary key, user_id text not null, email text not null, expires_at timestamptz not null
);
create index if not exists supplier_payment_sessions_expiry on supplier_payment_sessions(expires_at);
create table if not exists supplier_payment_auth_rate (
  key text primary key, count integer not null, window_at timestamptz not null
);
