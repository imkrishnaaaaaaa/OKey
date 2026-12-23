#!/usr/bin/env node
/**
 * Package dist/extension into a versioned zip archive for releases and
 * Chrome Web Store uploads. Uses the system `zip` command.
 */
import { readFileSync, existsSync, unlinkSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const extDir = join(root, 'dist', 'extension');
const manifestPath = join(extDir, 'manifest.json');

if (!existsSync(manifestPath)) {
  console.error('dist/extension/manifest.json not found. Run `npm run build` first.');
  process.exit(1);
}

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const zipName = `okey-extension-v${pkg.version}.zip`;
const zipPath = join(root, 'dist', zipName);

if (existsSync(zipPath)) unlinkSync(zipPath);

try {
  execFileSync('zip', ['-r', '-q', zipPath, '.'], { cwd: extDir, stdio: 'inherit' });
} catch (err) {
  if (err?.code === 'ENOENT') {
    console.error('The `zip` command is not installed on this system. Install zip and retry.');
    process.exit(1);
  }
  throw err;
}
console.log(`packaged: dist/${zipName}`);
