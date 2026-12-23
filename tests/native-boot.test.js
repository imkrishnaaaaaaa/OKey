/** Start the real src/pwa/app.js the way the Android app does, and look at what it hooked up. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom } from './helpers.js';

test('inside the Android app the start file uses the phone, not the browser', async () => {
  const dom = installFakeDom();
  const byId = dom.getElementById;
  dom.getElementById = (id) => (id === 'nebula' ? null : byId(id)); // no drawing surface here
  dom.documentElement = dom.createElement('html');
  byId('app').before = () => {}; // the fake page cannot insert the status bars
  const stored = [];
  const listeners = new Map();
  const copied = [];
  let minimized = 0;
  let unregistered = 0;
  const data = new Map();
  /** Just enough IndexedDB for the storage adapter: requests are answered at once, commits a moment later. */
  const db = {
    objectStoreNames: { contains: () => true },
    transaction() {
      const tx = { objectStore: () => ({
        get: (k) => ({ result: data.get(k) }), put: (v, k) => { data.set(k, structuredClone(v)); return {}; }, delete: (k) => { data.delete(k); return {}; },
      }) };
      setTimeout(() => tx.oncomplete(), 0);
      return tx;
    },
  };
  Object.assign(globalThis, {
    requestAnimationFrame: (f) => f(),
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {},
    location: { hash: '' },
    history: { pushState(_s, _t, hash) { globalThis.location.hash = hash; }, replaceState() {}, back() {} },
    sessionStorage: { setItem: (k) => stored.push(k), getItem: () => null, removeItem() {} },
    caches: { keys: async () => [], delete: async () => true },
    indexedDB: { open() { const req = { result: db }; setTimeout(() => req.onsuccess(), 0); return req; } },
    Capacitor: { isNativePlatform: () => true, Plugins: {
      App: { addListener: (name, fn) => listeners.set(name, fn), minimizeApp: () => { minimized++; } },
      OKeyNative: { autofillRequest: async () => ({}), autofillStatus: async () => ({ supported: false, enabled: false }), copySecret: async (o) => { copied.push(o); } },
    } },
  });
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: {
    register: () => assert.fail('no service worker in the app'),
    getRegistrations: async () => [{ unregister: async () => { unregistered++; } }],
  } });

  await import('../src/pwa/app.js');
  const { ctx, setView } = await import('../src/ui/app-core.js');
  const { cacheDek } = await import('../src/ui/session-neutral.js');
  const { copyValue } = await import('../src/ui/kit.js');
  for (let i = 0; i < 100 && !(unregistered && dom.getElementById('app').children.length); i++) await new Promise((r) => setTimeout(r, 20));
  assert.ok(dom.getElementById('app').find((n) => n.textContent === 'Restore from a backup file'), 'the welcome screen is up');
  assert.equal(unregistered, 1);

  await ctx.vault.setup('4242');
  await cacheDek(ctx.vault.exportDek(), 300);
  assert.deepEqual(stored, [], 'the vault key is not written to web storage');

  await copyValue('s3cret');
  assert.deepEqual(copied, [{ text: 's3cret', clearAfterSeconds: 30 }]);

  setView('settings');
  listeners.get('backButton')({ canGoBack: false });
  assert.equal(globalThis.location.hash, '#/', 'Back from a screen without history goes to the list');
  listeners.get('backButton')({ canGoBack: false });
  assert.equal(minimized, 1);
  ctx.vault.lock();
});
