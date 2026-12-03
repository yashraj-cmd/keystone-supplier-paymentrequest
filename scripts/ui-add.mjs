// `pnpm ui:add <component…>`: add shadcn components, then undo a shadcn CLI quirk.
// For JavaScript projects the CLI writes `import { cn } from "cn"` and installs the unrelated
// `cn` package from npm instead of using our src/lib/utils.js. This points the imports back and
// removes that package.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const names = process.argv.slice(2);
if (!names.length) {
  console.error('Usage: pnpm ui:add <component> [component…]');
  process.exit(1);
}
execFileSync('pnpm', ['exec', 'shadcn', 'add', ...names], { stdio: 'inherit' });

const dir = new URL('../src/components/ui/', import.meta.url);
for (const file of readdirSync(dir)) {
  const path = new URL(file, dir);
  const src = readFileSync(path, 'utf8');
  const fixed = src.replace(/from "cn"/g, 'from "@/lib/utils"').replace(/^"use client"\n\n?/, '');
  if (fixed !== src) writeFileSync(path, fixed);
}

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
if (pkg.dependencies?.cn) execFileSync('pnpm', ['remove', 'cn'], { stdio: 'inherit' });
