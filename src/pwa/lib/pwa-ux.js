/**
 * OKey PWA UX helpers: offline indicator, install prompt, and update banner.
 * Each helper takes an explicit host element and window-like object for easy testing.
 */
import { h } from '../../ui/kit.js';

const INSTALL_DISMISSED_KEY = 'okey_pwa_install_dismissed';

export function mountOfflineBanner(host, win = globalThis) {
  const bar = h('div', { class: 'ok-pwa-bar ok-pwa-offline', role: 'status', 'aria-live': 'polite' },
    h('span', { class: 'ok-pwa-bar-text', text: 'Offline. Your local vault still works, and sync will resume online.' }));
  const update = () => { bar.hidden = win.navigator?.onLine !== false; };
  update();
  win.addEventListener?.('online', update);
  win.addEventListener?.('offline', update);
  host.append(bar);
  return bar;
}

/** Safari and other iPhone or iPad browsers never offer an install button. */
function isIosBrowser(win) {
  const nav = win.navigator || {};
  // An iPad calls itself a Mac. Real Macs have no touch screen.
  return (/iPhone|iPad|iPod/.test(nav.userAgent || '') || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1)) && !nav.standalone;
}

function iosInstallHint(host, win) {
  const bar = h('div', { class: 'ok-pwa-bar ok-pwa-install', role: 'region', 'aria-label': 'Install OKey' },
    // The installed app does not see a vault that was made in the browser, so say it before one is made.
    h('span', { class: 'ok-pwa-bar-text', text: 'To install OKey, tap Share, then Add to Home Screen. The installed app keeps its own vault, so install it first.' }),
    h('div', { class: 'ok-pwa-bar-actions' },
      h('button', { type: 'button', class: 'nb-btn nb-btn-ghost nb-btn-sm', text: 'Not now', onclick: () => {
        bar.hidden = true;
        try { win.localStorage?.setItem(INSTALL_DISMISSED_KEY, '1'); } catch { /* it shows again next time */ }
      } })));
  bar.hidden = false;
  try { bar.hidden = win.localStorage?.getItem(INSTALL_DISMISSED_KEY) === '1'; } catch { /* storage is off */ }
  host.append(bar);
  return bar;
}

export function mountInstallBanner(host, win = globalThis) {
  let deferred = null;
  const bar = h('div', { class: 'ok-pwa-bar ok-pwa-install', role: 'region', 'aria-label': 'Install OKey' });
  bar.hidden = true;

  const installBtn = h('button', { type: 'button', class: 'nb-btn nb-btn-primary nb-btn-sm', text: 'Install' });
  const dismissBtn = h('button', { type: 'button', class: 'nb-btn nb-btn-ghost nb-btn-sm', text: 'Not now' });

  installBtn.addEventListener('click', async () => {
    if (!deferred) return;
    const ev = deferred;
    deferred = null;
    bar.hidden = true;
    try { await ev.prompt(); await ev.userChoice; } catch { /* cancelled */ }
  });
  dismissBtn.addEventListener('click', () => {
    bar.hidden = true;
    deferred = null;
    try { win.sessionStorage?.setItem(INSTALL_DISMISSED_KEY, '1'); } catch { /* ignore */ }
  });

  bar.append(
    h('span', { class: 'ok-pwa-bar-text', text: 'Install OKey for faster offline access.' }),
    h('div', { class: 'ok-pwa-bar-actions' }, dismissBtn, installBtn),
  );

  if (isIosBrowser(win)) return iosInstallHint(host, win);

  win.addEventListener?.('beforeinstallprompt', (ev) => {
    let dismissed = false;
    try { dismissed = win.sessionStorage?.getItem(INSTALL_DISMISSED_KEY) === '1'; } catch { /* ignore */ }
    if (dismissed) return;
    ev.preventDefault?.();
    deferred = ev;
    bar.hidden = false;
  });

  host.append(bar);
  return bar;
}

const updateBars = new WeakMap();

export function notifyUpdateAvailable(host, waitingWorker) {
  if (updateBars.has(host)) return updateBars.get(host);
  const bar = h('div', { class: 'ok-pwa-bar ok-pwa-update', role: 'status', 'aria-live': 'polite' });
  updateBars.set(host, bar);
  bar.hidden = false;
  const reloadBtn = h('button', { type: 'button', class: 'nb-btn nb-btn-primary nb-btn-sm', text: 'Reload' });
  reloadBtn.addEventListener('click', () => {
    reloadBtn.disabled = true;
    reloadBtn.textContent = 'Updating…';
    waitingWorker?.postMessage?.({ type: 'SKIP_WAITING' });
  });
  bar.append(
    h('span', { class: 'ok-pwa-bar-text', text: 'A new version of OKey is ready.' }),
    h('div', { class: 'ok-pwa-bar-actions' }, reloadBtn),
  );
  host.append(bar);
  return bar;
}

const UPDATE_CHECK_MS = 3600_000;

export function registerPwaServiceWorker(host, win = globalThis, now = Date.now) {
  const sw = win.navigator?.serviceWorker;
  if (!sw) return;
  let controlled = !!sw.controller; // false on the very first visit
  let asked = false; // the user pressed Reload in this tab
  let reloading = false;
  let reg = null;
  const reload = () => {
    if (reloading) return;
    reloading = true;
    win.location?.reload?.();
  };
  const offerUpdate = () => notifyUpdateAvailable(host, {
    postMessage: (msg) => {
      asked = true;
      if (reg?.waiting) reg.waiting.postMessage(msg);
      else reload(); // another tab installed it already
    },
  });

  sw.addEventListener?.('controllerchange', () => {
    // The first service worker taking over is not an update. Reloading would empty a half typed form.
    if (!controlled) { controlled = true; return; }
    if (asked) reload();
    else offerUpdate();
  });
  sw.register('./sw.js').then((r) => {
    if (!r) return;
    reg = r;
    if (reg.waiting && sw.controller) offerUpdate();
    reg.addEventListener?.('updatefound', () => {
      const installing = reg.installing;
      if (!installing) return;
      installing.addEventListener?.('statechange', () => {
        if (installing.state === 'installed' && sw.controller) offerUpdate();
      });
    });
    // An installed app can stay open for weeks, and the browser only looks for updates when a page loads.
    let lastCheck = now();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden' || now() - lastCheck < UPDATE_CHECK_MS) return;
      lastCheck = now();
      reg.update().catch(() => {});
    });
  }).catch(() => {});
}

/** The Android app ships its files inside the APK. A service worker would keep serving the ones of an older APK. */
export async function removeServiceWorker(win = globalThis) {
  const sw = win.navigator?.serviceWorker;
  if (!sw?.getRegistrations) return;
  for (const reg of await sw.getRegistrations()) await reg.unregister();
  for (const key of await win.caches.keys()) await win.caches.delete(key);
}

/** Ask the browser not to delete the vault when the disk is full. Safari also deletes data of unused sites. */
export async function keepStorage(win = globalThis) {
  const storage = win.navigator?.storage;
  if (!storage?.persist || await storage.persisted?.()) return;
  await storage.persist();
}
