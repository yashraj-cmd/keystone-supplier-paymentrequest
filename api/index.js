import { createAPI } from '../server/api.js';
import { configuredStore } from '../server/store.js';
import { configuredAuth } from '../server/auth-config.js';
let handler;
export default async function api(req, res) {
  const route = new URL(req.url, 'http://localhost').searchParams.get('route');
  if (route) req.url = `/api/${route}`;
  try { handler ??= Promise.all([configuredStore(), configuredAuth()]).then(([store, auth]) => createAPI({ store, auth, allowedOrigins: (process.env.APP_ORIGIN || '').split(',').map(x => x.trim()).filter(Boolean) })); await (await handler)(req, res); }
  catch { handler = null; res.statusCode = 503; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ error: 'Payment service is not configured.' })); }
}
