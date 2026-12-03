import { existsSync } from 'node:fs';
// Deployment environment wins. Local env files never enter the client bundle.
for (const path of ['.env.local', '.env']) if (existsSync(path)) process.loadEnvFile(path);
