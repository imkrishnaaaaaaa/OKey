/**
 * OKey 2.0 — PWA entry point.
 * Shares the exact application core and Nebula views with the extension;
 * this shell only wires platform storage, sessions, and the service worker.
 */

import { attachCore, mountCore, configureShell, relayout } from '../ui/app-core.js';
import { Vault } from '../core/vault.js';
import { IndexedDbAdapter } from './lib/idb-adapter.js';
import { cacheDek, getCachedDek, touchSession, clearSession } from './lib/session.js';
import { setSessionBridge } from '../ui/session-neutral.js';
import { mountOfflineBanner, mountInstallBanner, registerPwaServiceWorker, removeServiceWorker, keepStorage } from './lib/pwa-ux.js';
import { bindNativeBackButton, bindNativeDeepLinks } from './lib/native-bridge.js';
import { setView, ctx } from '../ui/app-core.js';
import { isModalOpen, closeModal, setClipboardPolicy } from '../ui/kit.js';
import { isNativeApp, nativePlugin } from '../core/native.js';
import { hashFor } from '../ui/route.js';
import { setQrReader } from '../core/qr-scan.js';
import { readQr } from './lib/qr-reader.js';
import { autofillPicker, autofillSaver } from './views-autofill.js';

const storage = new IndexedDbAdapter();
attachCore({ storage, vault: new Vault(storage) });

setQrReader(readQr);

const inApp = isNativeApp();
// Set when another Android app waits for a login, or when the user wants to save one typed there. Then OKey shows only that screen.
const waiting = inApp ? await nativePlugin().autofillRequest().catch(() => null) : null;
const picker = waiting?.save ? autofillSaver(waiting, nativePlugin()) : waiting?.fields ? autofillPicker(waiting, nativePlugin()) : null;
// The key kept for a page reload. The Android app has no reload button, and Android may write session storage to disk,
// so there the key is never stored.
if (!inApp) setSessionBridge({ cacheDek, getCachedDek, touchSession, clearSession });
else setClipboardPolicy({ native: (text, clearAfterSeconds) => nativePlugin().copySecret({ text, clearAfterSeconds }) });

// Wide windows get a list and a detail side by side; every unlocked screen has an address.
const TWO_PANE = matchMedia('(min-width: 1000px)');
configureShell({ routing: !picker, twoPane: () => !picker && TWO_PANE.matches, webApp: true, picker, onFirstOpen: () => { keepStorage().catch(() => {}); } });
TWO_PANE.addEventListener('change', relayout);

const bars = document.createElement('div');
bars.className = 'ok-pwa-bars';
document.getElementById('app')?.before(bars);
mountOfflineBanner(bars);
if (inApp) removeServiceWorker().catch(() => {});
else {
  mountInstallBanner(bars);
  registerPwaServiceWorker(bars);
}

bindNativeBackButton({
  isModalOpen, closeModal, isUnlocked: () => !!ctx.vault?.isUnlocked(), onHome: () => setView('list'),
  ...(picker ? { onLeave: () => nativePlugin().autofillFinish({}) } : {}),
});
if (!picker) bindNativeDeepLinks({
  onRoute: ({ view, args }) => {
    if (ctx.vault?.isUnlocked()) {
      setView(view, ...args);
      return;
    }
    const nextHash = hashFor(view, args);
    if (nextHash) history.replaceState(null, '', nextHash);
  },
});

mountCore().catch((e) => {
  console.error('OKey PWA boot failure:', e);
  document.getElementById('app')?.append(
    Object.assign(document.createElement('div'), {
      style: 'padding:32px;text-align:center;color:#fb7185;font-family:system-ui',
      textContent: 'OKey failed to start — reload the page.',
    }),
  );
});
