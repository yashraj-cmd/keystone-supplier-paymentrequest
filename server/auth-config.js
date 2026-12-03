import { HttpError } from './http-error.js';
import { createLocalAuth } from './local-auth.js';
import { createAccessService } from './access.js';
export async function configuredAuth(env = process.env) {
  if (!env.DATABASE_URL) return { request: async () => { throw new HttpError(503, 'Set DATABASE_URL to this portal’s own PostgreSQL database and run pnpm db:migrate.'); } };
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 3, ...(env.DATABASE_SSL === 'true' ? { ssl: { rejectUnauthorized: true } } : {}) });
  return { ...createLocalAuth({ pool, env }), access: createAccessService(pool) };
}
