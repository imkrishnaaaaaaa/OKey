import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wrongPinMessage } from '../src/core/pin-messages.js';

test('the wrong-PIN message says how many tries are left', () => {
  assert.equal(wrongPinMessage(1), 'Wrong PIN. 29 tries left.');
  assert.equal(wrongPinMessage(29), 'Wrong PIN. 1 try left, then OKey erases the vault on this device.');
});

test('after 25 failures it warns about the wipe, and a lock wait is added', () => {
  assert.match(wrongPinMessage(25), /5 tries left, then OKey erases/);
  assert.match(wrongPinMessage(3, 30), /Wait 30 seconds\.$/);
});

test('the lock screen uses it, marks the message as an alert, and the danger colour exists', async () => {
  const { readFileSync } = await import('node:fs');
  const auth = readFileSync(new URL('../src/extension/ui/views-auth.js', import.meta.url), 'utf8');
  assert.match(auth, /tryPin\(/);
  assert.match(readFileSync(new URL('../src/ui/pin-gate.js', import.meta.url), 'utf8'), /wrongPinMessage\(/);
  assert.match(auth, /role: 'alert'/);
  const tokens = readFileSync(new URL('../styles/nebula/tokens.css', import.meta.url), 'utf8');
  for (const t of ['--nb-danger', '--nb-success', '--nb-warning']) assert.match(tokens, new RegExp(t + ':'));
});

test('every --nb- variable the app uses is defined in the shared tokens (popup and PWA read the same file)', async () => {
  const { readFileSync, readdirSync, statSync } = await import('node:fs');
  const { join } = await import('node:path');
  const files = [];
  const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.(js|css|html)$/.test(f)) files.push(p); } };
  walk(new URL('../src', import.meta.url).pathname);
  const used = new Set();
  for (const f of files) for (const m of readFileSync(f, 'utf8').matchAll(/var\((--nb-[\w-]+)/g)) used.add(m[1]);
  const defined = new Set();
  for (const f of ['tokens.css', 'components.css', 'screens.css', 'motion.css', 'aurora.css', 'showpiece.css']) {
    for (const m of readFileSync(new URL('../styles/nebula/' + f, import.meta.url), 'utf8').matchAll(/(--nb-[\w-]+)\s*:/g)) defined.add(m[1]);
  }
  const missing = [...used].filter((v) => !defined.has(v));
  assert.deepEqual(missing, []);
});
