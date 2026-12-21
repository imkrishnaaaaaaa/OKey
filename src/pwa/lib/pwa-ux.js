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

export function registerPwaServiceWorker(host, win = globalThis) {
  const sw = win.navigator?.serviceWorker;
  if (!sw) return;
  let reloading = false;
  sw.addEventListener?.('controllerchange', () => {
    if (reloading) return;
    reloading = true;
    win.location?.reload?.();
  });
  sw.register('./sw.js').then((reg) => {
    if (!reg) return;
    if (reg.waiting && sw.controller) notifyUpdateAvailable(host, reg.waiting);
    reg.addEventListener?.('updatefound', () => {
      const installing = reg.installing;
      if (!installing) return;
      installing.addEventListener?.('statechange', () => {
        if (installing.state === 'installed' && sw.controller) notifyUpdateAvailable(host, installing);
      });
    });
  }).catch(() => {});
}
