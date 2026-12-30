import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/** Run the packaging script in a small copy of the project. */
function pack(popup) {
  const root = mkdtempSync(path.join(tmpdir(), 'okey-pack-'));
  for (const dir of ['scripts', 'src/lib', 'dist/extension/popup']) mkdirSync(path.join(root, dir), { recursive: true });
  for (const file of ['scripts/package-extension.mjs', 'src/lib/firebase-config.js', 'package.json']) cpSync(file, path.join(root, file));
  writeFileSync(path.join(root, 'dist/extension/manifest.json'), '{}');
  writeFileSync(path.join(root, 'dist/extension/popup/popup.js'), popup);
  const run = spawnSync('node', ['scripts/package-extension.mjs'], { cwd: root, encoding: 'utf8' });
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
  return { ...run, zip: existsSync(path.join(root, `dist/okey-extension-v${version}.zip`)) };
}

test('a build without the real Firebase settings is not packaged, because it could not sync', () => {
  const run = pack('var c={apiKey:"YOUR_API_KEY"};');
  assert.equal(run.status, 1);
  assert.match(run.stderr, /firebase-config\.local\.js/);
  assert.equal(run.zip, false);
});

test('a build with real settings is packaged', () => {
  const run = pack('var c={apiKey:"real-value"};var ok=!/^YOUR_/.test(c.apiKey);');
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.zip, true);
});
