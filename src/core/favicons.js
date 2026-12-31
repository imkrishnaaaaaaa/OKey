/**
 * OKey — Core: Device-only favicon cache.
 *
 * Stores site icons of open browser tabs, read from Chrome's own icon store
 * (never from the website or a third-party icon service). Icons stay only on this device in FAVICON_CACHE,
 * are capped in size and count, and allow only safe raster/icon data URLs.
 */

import { STORAGE_KEYS } from './constants.js';
import { getDisplayDomain } from './domain-matcher.js';
import { bytesToBase64 } from './encoding.js';

export const MAX_FAVICON_BYTES = 18_000;
export const MAX_FAVICON_DATA_URL = 24_500;
export const MAX_FAVICON_ENTRIES = 150;

const SAFE_DATA_URL = /^data:image\/(png|jpeg|jpg|gif|webp|x-icon|vnd\.microsoft\.icon);base64,[A-Za-z0-9+/=]+$/i;

/** Normalized cache key for a domain or URL, or '' if unusable. */
export function faviconKey(input) {
  const host = getDisplayDomain(String(input || '').trim()).toLowerCase();
  if (!host || !host.includes('.') || /^[\d.]+$/.test(host) || host.includes(':')) return '';
  return host;
}

/** True only for bounded raster/icon base64 data URLs (blocks SVG/HTML/JS/remote URLs). */
export function isSafeFaviconDataUrl(url) {
  return typeof url === 'string' && url.length <= MAX_FAVICON_DATA_URL && SAFE_DATA_URL.test(url);
}

/** Read the sanitized `{ [domain]: dataUrl }` cache map from device storage. */
export async function readFaviconCache(store) {
  if (!store) return {};
  const raw = (await store.get(STORAGE_KEYS.FAVICON_CACHE))[STORAGE_KEYS.FAVICON_CACHE];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    const key = faviconKey(k);
    if (key && isSafeFaviconDataUrl(v)) out[key] = v;
  }
  return out;
}

/** Save one validated data-URL icon in device cache (oldest entries drop past cap). */
export async function saveFavicon(store, domain, dataUrl) {
  const key = faviconKey(domain);
  if (!store || !key || !isSafeFaviconDataUrl(dataUrl)) return false;
  const cache = await readFaviconCache(store);
  delete cache[key]; // move fresh write to the end for oldest-first trimming
  cache[key] = dataUrl;
  const keys = Object.keys(cache);
  while (keys.length > MAX_FAVICON_ENTRIES) {
    delete cache[keys.shift()];
  }
  await store.set({ [STORAGE_KEYS.FAVICON_CACHE]: cache });
  return true;
}

/** Delete every cached site icon from this device. */
export async function clearFaviconCache(store) {
  if (!store) return;
  await store.remove(STORAGE_KEYS.FAVICON_CACHE);
}

/** Chrome's own store of site icons. Asking it makes no request to the website. Needs the "favicon" permission. */
const chromeIconUrl = (pageUrl) => chrome.runtime.getURL(`/_favicon/?pageUrl=${encodeURIComponent(pageUrl)}&size=32`);

const PNG = [0x89, 0x50, 0x4e, 0x47];

/** The icon as a data URL, or '' when there is none. Chrome always sends a PNG, but no content type. */
async function readIcon(url, fetchFn, signal) {
  const res = await fetchFn(url, { signal });
  if (!res?.ok) return '';
  const buf = new Uint8Array(await res.arrayBuffer());
  const fits = buf.byteLength <= MAX_FAVICON_BYTES && PNG.every((b, i) => buf[i] === b);
  return fits ? `data:image/png;base64,${bytesToBase64(buf)}` : '';
}

/**
 * Keep the icon of an open tab in the device cache. No website or icon service is asked.
 * Returns true if a new icon was stored, false otherwise.
 * @param {{ store?: any, enabled?: boolean, tab?: { url?: string, favIconUrl?: string } | null, expectedDomain?: string, fetchFn?: Function, iconUrl?: (pageUrl: string) => string, timeoutMs?: number }} [opts]
 */
export async function captureTabFavicon({
  store,
  enabled,
  tab,
  expectedDomain = '',
  fetchFn = globalThis.fetch,
  iconUrl = chromeIconUrl,
  timeoutMs = 4000,
} = {}) {
  if (!enabled || !store || !tab?.url || !tab?.favIconUrl) return false;
  if (!/^https?:\/\//i.test(tab.url)) return false;
  const key = faviconKey(tab.url);
  if (!key) return false;
  if (expectedDomain && faviconKey(expectedDomain) !== key) return false;

  const existing = await readFaviconCache(store);
  if (existing[key]) return false;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    // Chrome answers with a grey globe for a page it has no icon for. A letter says more than that.
    const [icon, globe] = await Promise.all([tab.url, 'https://no-icon.invalid/'].map((u) => readIcon(iconUrl(u), fetchFn, ctrl.signal)));
    return !!icon && icon !== globe && await saveFavicon(store, key, icon);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
