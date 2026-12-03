import { fileURLToPath, URL } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { createAPI } from './server/api.js';
import { configuredStore } from './server/store.js';
import { createSupplierWhatsapp } from './server/supplier-whatsapp.js';

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env };
  return {
  plugins: [react(), tailwindcss(), {
    name: 'payment-api',
    async configureServer(server) {
      const { configuredAuth } = await import('./server/auth-config.js');
      const store = await configuredStore(env); const whatsapp = createSupplierWhatsapp({ store, env });
      const stop = whatsapp.start(); server.httpServer?.once('close', stop);
      server.middlewares.use(createAPI({ store, whatsapp, jobsSecret: env.WHATSAPP_JOBS_SECRET, auth: await configuredAuth(env), allowedOrigins: (env.APP_ORIGIN || '').split(',').filter(Boolean) }));
    },
  }],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: {
    host: true, port: 3101, strictPort: true,
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/data/**', '**/server/**', '**/migrations/**'] },
  },
}; });
