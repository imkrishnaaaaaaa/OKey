/**
 * OKey PWA: Optional Capacitor native bridge (Android / future mobile shells).
 *
 * Zero dependencies. In a regular browser or installed PWA where
 * `window.Capacitor` is absent, every helper is a harmless no-op.
 */
import { viewFromHash } from '../../ui/route.js';

const ALLOWED_DEEP_LINK_SCHEMES = new Set(['okey:', 'https:', 'http:']);

/**
 * Convert a deep-link URL (for example `okey://health` or
 * `https://okey.pages.dev/#/item/abc`) into a safe internal route, or null.
 * Rejects unknown schemes so arbitrary links cannot drive navigation.
 * @param {string} rawUrl
 * @returns {{ view: string, args: string[] } | null}
 */
export function parseDeepLink(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (!ALLOWED_DEEP_LINK_SCHEMES.has(parsed.protocol)) return null;
  if (parsed.hash && parsed.hash.startsWith('#/')) {
    return viewFromHash(parsed.hash);
  }
  if (parsed.protocol === 'okey:') {
    const path = `${parsed.hostname || ''}${parsed.pathname || ''}`.replace(/^\/+/, '');
    if (!path) return { view: 'list', args: [] };
    return viewFromHash(`#/${path}`);
  }
  return null;
}

/**
 * Hook the Android hardware Back button when Capacitor App plugin exists.
 * Priority: close open modal -> minimize when locked -> navigate back -> minimize on home screen.
 * Minimize, not exit: leaving while the 24 words are on screen must not lose them. Auto-lock keeps running.
 * @param {{ Capacitor?: any, isModalOpen?: () => boolean, closeModal?: () => void, isUnlocked?: () => boolean, getHash?: () => string, onBack?: () => void, onHome?: () => void, onLeave?: () => void }} opts
 */
export function bindNativeBackButton({
  Capacitor = globalThis.Capacitor,
  isModalOpen = () => false,
  closeModal = () => {},
  isUnlocked = () => true,
  getHash = () => globalThis.location?.hash || '#/',
  onBack = () => globalThis.history?.back?.(),
  onHome = () => {},
  onLeave = () => Capacitor?.Plugins?.App?.minimizeApp?.(),
} = {}) {
  const appPlugin = Capacitor?.Plugins?.App;
  if (!Capacitor?.isNativePlatform?.() || !appPlugin?.addListener) return false;
  appPlugin.addListener('backButton', (ev) => {
    const canGoBack = ev?.canGoBack;
    if (isModalOpen()) {
      closeModal();
      return;
    }
    if (!isUnlocked()) {
      onLeave();
      return;
    }
    const hash = getHash();
    const atHome = !hash || hash === '#' || hash === '#/';
    if (atHome) onLeave();
    else if (canGoBack === false) onHome(); // opened by a link: there is no earlier page
    else onBack();
  });
  return true;
}

/**
 * Hook native deep links (`okey://...` or App Links) when running in Capacitor.
 * @param {{ Capacitor?: any, onRoute?: (route: { view: string, args: string[] }) => void }} opts
 */
export function bindNativeDeepLinks({
  Capacitor = globalThis.Capacitor,
  onRoute = () => {},
} = {}) {
  const appPlugin = Capacitor?.Plugins?.App;
  if (!Capacitor?.isNativePlatform?.() || !appPlugin?.addListener) return false;
  appPlugin.addListener('appUrlOpen', (event) => {
    const route = parseDeepLink(event?.url || '');
    if (route) onRoute(route);
  });
  return true;
}
