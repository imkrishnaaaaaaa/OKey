import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFakeDom } from './helpers.js';

const dom = installFakeDom();
const { mountOfflineBanner, mountInstallBanner, notifyUpdateAvailable, registerPwaServiceWorker, removeServiceWorker, keepStorage } = await import('../src/pwa/lib/pwa-ux.js');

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

/** A window with a service worker that the test drives by hand. */
function swWindow({ controlled = false } = {}) {
  const reg = Object.assign(new EventTarget(), { waiting: null, installing: null, updates: 0, async update() { reg.updates++; } });
  const sw = Object.assign(new EventTarget(), { controller: controlled ? {} : null, register: async () => reg });
  const win = { reloads: 0, navigator: { serviceWorker: sw }, location: { reload() { win.reloads++; } } };
  const takeOver = () => { sw.controller = {}; sw.dispatchEvent(new Event('controllerchange')); };
  return { win, sw, reg, takeOver };
}
const settle = () => new Promise((r) => setTimeout(r, 5));
const reloadBtnIn = (host) => host.find((n) => n.tag === 'button' && n.textContent === 'Reload');

test('the first visit is not reloaded while the user is already typing', async () => {
  const host = dom.createElement('div');
  const { win, takeOver } = swWindow();
  registerPwaServiceWorker(host, win);
  await settle();
  takeOver(); // the very first service worker claims the page
  assert.equal(win.reloads, 0);
  assert.equal(reloadBtnIn(host), null, 'and there is nothing to update');
});

test('Reload installs the waiting version, then reloads once', async () => {
  const host = dom.createElement('div');
  const { win, reg, takeOver } = swWindow({ controlled: true });
  const sent = [];
  reg.waiting = { postMessage: (m) => sent.push(m) };
  registerPwaServiceWorker(host, win);
  await settle();
  reloadBtnIn(host).click();
  assert.deepEqual(sent, [{ type: 'SKIP_WAITING' }]);
  assert.equal(win.reloads, 0, 'waits for the new version to take over');
  takeOver(); takeOver();
  assert.equal(win.reloads, 1);
});

test('an update started in another tab does not reload this one and lose a half typed login', async () => {
  const host = dom.createElement('div');
  const { win, takeOver } = swWindow({ controlled: true });
  registerPwaServiceWorker(host, win);
  await settle();
  takeOver();
  assert.equal(win.reloads, 0);
  reloadBtnIn(host).click(); // nothing is waiting any more, so this reloads straight away
  assert.equal(win.reloads, 1);
});

test('an app that stays open looks for a new version when it is shown again, at most once an hour', async () => {
  const host = dom.createElement('div');
  const { win, reg } = swWindow({ controlled: true });
  let clock = 0;
  registerPwaServiceWorker(host, win, () => clock);
  await settle();
  dom.dispatch('visibilitychange');
  assert.equal(reg.updates, 0);
  clock = 3600_001;
  dom.dispatch('visibilitychange'); dom.dispatch('visibilitychange');
  assert.equal(reg.updates, 1);
});

test('the Android app removes an old service worker and its cached files', async () => {
  const gone = [];
  await removeServiceWorker({
    navigator: { serviceWorker: { getRegistrations: async () => [{ unregister: async () => gone.push('worker') }] } },
    caches: { keys: async () => ['okey-shell-1'], delete: async (k) => gone.push(k) },
  });
  assert.deepEqual(gone, ['worker', 'okey-shell-1']);
  await removeServiceWorker({ navigator: {} }); // none supported: nothing to do, no error
});

test('the browser is asked once to keep the vault when space runs low', async () => {
  let asked = 0;
  const nav = (persisted) => ({ navigator: { storage: { persisted: async () => persisted, persist: async () => { asked++; return true; } } } });
  await keepStorage(nav(false));
  assert.equal(asked, 1);
  await keepStorage(nav(true));
  assert.equal(asked, 1, 'already granted');
  await keepStorage({ navigator: {} });
});

const iphone = (over = {}) => ({
  navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) Safari/604.1', ...over },
  saved: {}, addEventListener() {},
  get localStorage() { const saved = this.saved; return { getItem: (k) => saved[k] ?? null, setItem: (k, v) => { saved[k] = v; } }; },
});

test('an iPhone has no install button, so OKey says how to install, until told not to', () => {
  const win = iphone();
  const bar = mountInstallBanner(dom.createElement('div'), win);
  assert.equal(bar.hidden, false);
  assert.ok(bar.find((n) => /Add to Home Screen/.test(n.textContent)));
  assert.equal(bar.find((n) => n.textContent === 'Install'), null);
  bar.find((n) => n.textContent === 'Not now').click();
  assert.equal(bar.hidden, true);
  assert.equal(mountInstallBanner(dom.createElement('div'), win).hidden, true, 'remembered');
  assert.equal(mountInstallBanner(dom.createElement('div'), iphone({ standalone: true })).hidden, true, 'already installed');
});

test('the offline bar pushes the page down instead of covering the Add and Settings buttons', () => {
  const css = readFileSync(new URL('../src/pwa/app.css', import.meta.url), 'utf8');
  const bars = css.match(/\.ok-pwa-bars \{[^}]*\}/)[0];
  assert.doesNotMatch(bars, /position:\s*fixed/);
  assert.match(css.match(/\nbody \{[^}]*\}/)[0], /flex-direction:\s*column/);
});

test('the manifest lets tablets turn, and has a one colour icon for themed home screens', () => {
  const m = JSON.parse(readFileSync(new URL('../src/pwa/manifest.webmanifest', import.meta.url), 'utf8'));
  assert.equal(m.orientation, undefined);
  const mono = m.icons.find((i) => i.purpose === 'monochrome');
  const svg = readFileSync(new URL(`../src/pwa/${mono.src}`, import.meta.url), 'utf8');
  assert.match(svg, /^<svg /);
});

test('offline, only a page visit gets the app page. A missing file stays missing', async () => {
  const on = {};
  const store = new Map([['./index.html', 'APP PAGE']]);
  const old = { self: globalThis.self, caches: globalThis.caches, fetch: globalThis.fetch };
  globalThis.self = /** @type {any} */ ({ addEventListener: (t, f) => { on[t] = f; }, location: { origin: 'https://okey.test' } });
  globalThis.caches = /** @type {any} */ ({ match: async (r) => store.get(typeof r === 'string' ? r : r.url), open: async () => ({ put() {} }) });
  globalThis.fetch = async () => { throw new TypeError('offline'); };
  try {
    await import('../src/pwa/sw.js');
    const ask = (path, mode) => { let out; on.fetch({ request: { url: `https://okey.test/${path}`, method: 'GET', mode }, respondWith: (p) => { out = p; } }); return out; };
    assert.equal(await ask('anything', 'navigate'), 'APP PAGE');
    assert.equal((await ask('icons/none.png', 'no-cors')).type, 'error');
  } finally { Object.assign(globalThis, old); }
});
