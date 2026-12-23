import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Width and height from a PNG header (IHDR starts at byte 16).
const pngSize = (path) => { const b = readFileSync(path); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };

test('every extension icon is a PNG of the size the manifest says', () => {
  const m = JSON.parse(readFileSync('src/extension/manifest.json', 'utf8'));
  for (const [size, file] of Object.entries(m.icons)) {
    assert.deepEqual(pngSize(`src/extension/${file}`), [Number(size), Number(size)], file);
  }
});

test('every PNG icon of the PWA has the size the manifest says', () => {
  const m = JSON.parse(readFileSync('src/pwa/manifest.webmanifest', 'utf8'));
  for (const icon of m.icons.filter((i) => i.type === 'image/png')) {
    const n = Number(icon.sizes.split('x')[0]);
    assert.deepEqual(pngSize(`src/pwa/${icon.src}`), [n, n], icon.src);
  }
});

test('every picture in the web app manifest exists in the size it says, and is not too big', () => {
  const m = JSON.parse(readFileSync('src/pwa/manifest.webmanifest', 'utf8'));
  assert.ok(m.screenshots.some((s) => s.form_factor === 'wide') && m.screenshots.some((s) => s.form_factor === 'narrow'));
  for (const s of m.screenshots) {
    assert.equal(pngSize(`src/pwa/${s.src}`).join('x'), s.sizes);
    assert.ok(readFileSync(`src/pwa/${s.src}`).length < 400_000, s.src);
  }
});
