import { test } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.sessionStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
const { cacheDek, getCachedDek, touchSession, clearSession } = await import('../src/pwa/lib/session.js');
const { SECURITY } = await import('../src/core/constants.js');

const expiry = () => Number(store.get('okey_session_exp'));

test('the key kept for a page reload lives at most 2 minutes, even with a 15 minute auto-lock', () => {
  clearSession();
  const before = Date.now();
  cacheDek(new Uint8Array(32), 900);
  assert.ok(expiry() <= before + SECURITY.PWA_RELOAD_KEY_SECONDS * 1000 + 50);
  assert.equal(SECURITY.PWA_RELOAD_KEY_SECONDS, 120);
});

test('a shorter auto-lock still wins, and activity extends only up to the cap', () => {
  clearSession();
  const t = Date.now();
  cacheDek(new Uint8Array(32), 30);
  assert.ok(expiry() <= t + 30_000 + 50);
  touchSession(900);
  assert.ok(expiry() <= Date.now() + SECURITY.PWA_RELOAD_KEY_SECONDS * 1000 + 50);
  assert.ok(getCachedDek(900));
  assert.ok(expiry() <= Date.now() + SECURITY.PWA_RELOAD_KEY_SECONDS * 1000 + 50);
});
