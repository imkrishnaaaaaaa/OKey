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

test('every PWA icon is a PNG of the size the manifest says', () => {
  const m = JSON.parse(readFileSync('src/pwa/manifest.webmanifest', 'utf8'));
  for (const icon of m.icons) {
    const n = Number(icon.sizes.split('x')[0]);
    assert.deepEqual(pngSize(`src/pwa/${icon.src}`), [n, n], icon.src);
  }
});
