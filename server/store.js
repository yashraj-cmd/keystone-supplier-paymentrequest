import { readFile, mkdir, writeFile, rename } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { emptyDB } from '../src/lib/format.js';

export function createFileStore(filename) {
  const path = resolve(filename);
  let queue = Promise.resolve();
  async function read() {
    try { return JSON.parse(await readFile(path, 'utf8')); }
    catch (e) { if (e.code === 'ENOENT') return emptyDB(); throw e; }
  }
  return {
    read,
    transact(change) {
      const task = queue.then(async () => {
        const next = change(await read());
        await mkdir(dirname(path), { recursive: true });
        const temp = `${path}.${process.pid}.tmp`;
        await writeFile(temp, JSON.stringify(next), { mode: 0o600 });
        await rename(temp, path);
        return next;
      });
      queue = task.catch(() => {}); return task;
    },
  };
}

export function createPostgresStore(pool) {
  return {
    async read() {
      const { rows } = await pool.query("select data from supplier_payment_workspace where id = 'default'");
      if (!rows[0]) throw new Error('Run pnpm db:migrate before starting the payment service.');
      return rows[0].data;
    },
    async transact(change) {
      const client = await pool.connect();
      try {
        await client.query('begin');
        const { rows } = await client.query("select data from supplier_payment_workspace where id = 'default' for update");
        if (!rows[0]) throw new Error('Payment workspace is not initialized.');
        const next = change(rows[0].data);
        await client.query("update supplier_payment_workspace set data = $1::jsonb, updated_at = now() where id = 'default'", [JSON.stringify(next)]);
        await client.query('commit'); return next;
      } catch (error) { await client.query('rollback'); throw error; }
      finally { client.release(); }
    },
  };
}

export async function configuredStore(env = process.env) {
  if (env.DATABASE_URL) {
    const { default: pg } = await import('pg');
    return createPostgresStore(new pg.Pool({ connectionString: env.DATABASE_URL, max: 3, ...(env.DATABASE_SSL === 'true' ? { ssl: { rejectUnauthorized: true } } : {}) }));
  }
  if (env.NODE_ENV === 'production' || env.VERCEL) throw new Error('DATABASE_URL is required in production. Browser or temporary disk storage is not used.');
  return createFileStore(env.PAYMENT_DATA_FILE || fileURLToPath(new URL('../data/payments.json', import.meta.url)));
}
