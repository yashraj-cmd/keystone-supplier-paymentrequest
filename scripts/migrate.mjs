import '../server/env.js';
import pg from 'pg';
import { readFile, readdir } from 'node:fs/promises';
if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL for the Payment Request database.');
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ...(process.env.DATABASE_SSL === 'true' ? { ssl: { rejectUnauthorized: true } } : {}) });
let client;
try {
  client = await pool.connect(); await client.query('begin');
  await client.query('select pg_advisory_xact_lock(71310601)');
  await client.query('create table if not exists supplier_payment_migrations (name text primary key, applied_at timestamptz not null default now())');
  for (const name of (await readdir(new URL('../migrations/', import.meta.url))).filter(n => n.endsWith('.sql')).sort()) {
    if ((await client.query('select name from supplier_payment_migrations where name=$1', [name])).rows.length) continue;
    await client.query(await readFile(new URL(`../migrations/${name}`, import.meta.url), 'utf8'));
    await client.query('insert into supplier_payment_migrations (name) values ($1)', [name]);
    console.log(`Applied ${name}`);
  }
  await client.query('commit');
  console.log('Independent Supplier Payments database is ready.');
} catch (error) { if (client) await client.query('rollback'); throw error; }
finally { client?.release(); await pool.end(); }
