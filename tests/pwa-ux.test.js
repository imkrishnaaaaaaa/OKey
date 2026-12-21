import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFakeDom } from './helpers.js';

const dom = installFakeDom();
const { mountOfflineBanner, mountInstallBanner, notifyUpdateAvailable } = await import('../src/pwa/lib/pwa-ux.js');

test('manifest.webmanifest includes store-grade metadata and shortcuts', () => {
  const m = JSON.parse(readFileSync(new URL('../src/pwa/manifest.webmanifest', import.meta.url), 'utf8'));
  assert.equal(m.id, 'okey-password-manager');
  assert.equal(m.lang, 'en');
  assert.equal(m.dir, 'ltr');
  assert.ok(Array.isArray(m.display_override) && m.display_override.includes('standalone'));
  assert.deepEqual(m.launch_handler, { client_mode: 'focus-existing' });
  assert.ok(Array.isArray(m.shortcuts) && m.shortcuts.length >= 3);
  assert.ok(m.icons.some((i) => i.purpose === 'maskable'));
});

test('offline banner tracks online and offline events cleanly', () => {
  const host = dom.createElement('div');
  const win = {
    handlers: {},
    navigator: { onLine: true },
    addEventListener(k, fn) { this.handlers[k] = fn; },
  };
  const bar = mountOfflineBanner(host, win);
  assert.equal(bar.hidden, true);
  win.navigator.onLine = false;
  win.handlers.offline();
  assert.equal(bar.hidden, false);
  win.navigator.onLine = true;
  win.handlers.online();
  assert.equal(bar.hidden, true);
});

test('install banner shows on beforeinstallprompt and calls prompt() on Install click', async () => {
  const host = dom.createElement('div');
  const win = {
    handlers: {},
    addEventListener(k, fn) { this.handlers[k] = fn; },
    sessionStorage: { getItem: () => null, setItem: () => {} },
  };
  let prompted = false;
  const bar = mountInstallBanner(host, win);
  assert.equal(bar.hidden, true);

  win.handlers.beforeinstallprompt({
    preventDefault() {},
    prompt: async () => { prompted = true; },
    userChoice: Promise.resolve({ outcome: 'accepted' }),
  });
  assert.equal(bar.hidden, false);

  const installBtn = bar.find((n) => n.tag === 'button' && n.textContent === 'Install');
  await installBtn.dispatch('click');
  assert.equal(prompted, true);
  assert.equal(bar.hidden, true);
});

test('update banner posts SKIP_WAITING when Reload is clicked', () => {
  const host = dom.createElement('div');
  let posted = null;
  const waiting = { postMessage: (msg) => { posted = msg; } };
  const bar = notifyUpdateAvailable(host, waiting);
  assert.equal(bar.hidden, false);

  const reloadBtn = bar.find((n) => n.tag === 'button' && n.textContent === 'Reload');
  reloadBtn.dispatch('click');
  assert.deepEqual(posted, { type: 'SKIP_WAITING' });
});
