import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { APP } from '../src/core/constants.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const manifest = JSON.parse(readFileSync(new URL('../src/extension/manifest.json', import.meta.url), 'utf8'));

test('package.json, APP.VERSION, and extension manifest share one version number', () => {
  assert.equal(pkg.version, APP.VERSION);
  assert.equal(manifest.version, APP.VERSION);
});
