/**
 * OKey 2.0 — PWA entry point.
 * Shares the exact application core and Nebula views with the extension;
 * this shell only wires platform storage, sessions, and the service worker.
 */

import { attachCore, mountCore, configureShell, relayout } from '../ui/app-core.js';
import { mountNebula } from '../ui/nebula-canvas.js';
import { Vault } from '../core/vault.js';
import { IndexedDbAdapter } from './lib/idb-adapter.js';
import { cacheDek, getCachedDek, touchSession, clearSession } from './lib/session.js';
import { setSessionBridge } from '../ui/session-neutral.js';
import { mountOfflineBanner, mountInstallBanner, registerPwaServiceWorker } from './lib/pwa-ux.js';
import { bindNativeBackButton, bindNativeDeepLinks } from './lib/native-bridge.js';
import { setView, ctx } from '../ui/app-core.js';
import { isModalOpen, closeModal } from '../ui/kit.js';
import { hashFor } from '../ui/route.js';

mountNebula(document.getElementById('nebula'));

const storage = new IndexedDbAdapter();
attachCore({ storage, vault: new Vault(storage) });

setSessionBridge({ cacheDek, getCachedDek, touchSession, clearSession });

// Wide windows get a list and a detail side by side; every unlocked screen has an address.
const TWO_PANE = matchMedia('(min-width: 1000px)');
configureShell({ routing: true, twoPane: () => TWO_PANE.matches, webApp: true });
TWO_PANE.addEventListener('change', relayout);

const bars = document.createElement('div');
bars.className = 'ok-pwa-bars';
document.getElementById('app')?.before(bars);
mountOfflineBanner(bars);
mountInstallBanner(bars);
registerPwaServiceWorker(bars);

bindNativeBackButton({ isModalOpen, closeModal, isUnlocked: () => !!ctx.vault?.isUnlocked() });
bindNativeDeepLinks({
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
