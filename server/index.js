import './env.js';
import { createServer } from 'node:http';
import sirv from 'sirv';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createAPI } from './api.js';
import { configuredStore } from './store.js';
import { configuredAuth } from './auth-config.js';
import { createSupplierWhatsapp } from './supplier-whatsapp.js';
const store = await configuredStore();
const whatsapp = createSupplierWhatsapp({ store });
whatsapp.start();
const api = createAPI({ store, whatsapp, auth: await configuredAuth(), allowedOrigins: (process.env.APP_ORIGIN || '').split(',').map(x => x.trim()).filter(Boolean) });
const staticFiles = sirv(fileURLToPath(new URL('../dist', import.meta.url)), { etag: true });
const html = await readFile(new URL('../dist/index.html', import.meta.url));
createServer((req, res) => api(req, res, () => staticFiles(req, res, () => {
  res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-cache' }); res.end(html);
}))).listen(Number(process.env.PORT || 3101), () => console.log('Payment Request server is ready.'));
