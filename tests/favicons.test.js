import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStorage } from './helpers.js';
import {
  faviconKey,
  isSafeFaviconDataUrl,
  readFaviconCache,
  saveFavicon,
  clearFaviconCache,
  captureTabFavicon,
  MAX_FAVICON_ENTRIES,
  MAX_FAVICON_BYTES,
} from '../src/core/favicons.js';
import { DEFAULT_SETTINGS, STORAGE_KEYS } from '../src/core/constants.js';
import { mergeRemoteSettings, stripDeviceOnly } from '../src/core/settings.js';

const PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

test('faviconKey normalizes hosts and rejects unusable inputs', () => {
  assert.equal(faviconKey('https://www.GitHub.com/login'), 'github.com');
  assert.equal(faviconKey('www.example.com/*'), 'example.com');
  assert.equal(faviconKey('127.0.0.1'), '');
  assert.equal(faviconKey(''), '');
  assert.equal(faviconKey('localhost'), '');
});

test('isSafeFaviconDataUrl allows raster/ico data URLs and blocks SVG or remote URLs', () => {
  assert.equal(isSafeFaviconDataUrl(PNG_DATA_URL), true);
  assert.equal(isSafeFaviconDataUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='), false);
  assert.equal(isSafeFaviconDataUrl('https://www.google.com/s2/favicons?domain=github.com'), false);
  assert.equal(isSafeFaviconDataUrl('javascript:alert(1)'), false);
  assert.equal(isSafeFaviconDataUrl(`data:image/png;base64,${'A'.repeat(25_000)}`), false);
});

test('saveFavicon caches safely, trims oldest entries past cap, and clearFaviconCache wipes it', async () => {
  const store = new MemoryStorage();
  assert.equal(await saveFavicon(store, 'github.com', PNG_DATA_URL), true);
  assert.equal((await readFaviconCache(store))['github.com'], PNG_DATA_URL);

  for (let i = 0; i < MAX_FAVICON_ENTRIES + 5; i++) {
    await saveFavicon(store, `site${i}.example`, PNG_DATA_URL);
  }
  const cache = await readFaviconCache(store);
  assert.equal(Object.keys(cache).length, MAX_FAVICON_ENTRIES);
  assert.equal('github.com' in cache, false, 'oldest entry evicted');
  assert.equal(`site${MAX_FAVICON_ENTRIES + 4}.example` in cache, true);

  await clearFaviconCache(store);
  assert.equal((await store.get(STORAGE_KEYS.FAVICON_CACHE))[STORAGE_KEYS.FAVICON_CACHE], undefined);
});

test('captureTabFavicon stays off by default, checks domain, handles CORS/SVG/oversized, and skips cached sites', async () => {
  const store = new MemoryStorage();
  const tab = { url: 'https://www.github.com/login', favIconUrl: 'https://github.com/favicon.png' };

  assert.equal(await captureTabFavicon({ store, enabled: false, tab }), false);
  assert.equal(await captureTabFavicon({ store, enabled: true, tab, expectedDomain: 'gitlab.com' }), false);

  // Reject SVG content type
  const svgFetch = async () => ({
    ok: true,
    headers: { get: (k) => (k === 'content-type' ? 'image/svg+xml' : '10') },
    arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
  });
  assert.equal(await captureTabFavicon({ store, enabled: true, tab, fetchFn: svgFetch }), false);

  // Reject oversized response
  const bigFetch = async () => ({
    ok: true,
    headers: { get: (k) => (k === 'content-type' ? 'image/png' : String(MAX_FAVICON_BYTES + 1)) },
    arrayBuffer: async () => new Uint8Array(MAX_FAVICON_BYTES + 1).buffer,
  });
  assert.equal(await captureTabFavicon({ store, enabled: true, tab, fetchFn: bigFetch }), false);

  // Reject fetch/CORS failure silently
  assert.equal(await captureTabFavicon({ store, enabled: true, tab, fetchFn: async () => { throw new Error('CORS'); } }), false);

  // Accept valid PNG and skip duplicate fetches once cached
  let calls = 0;
  const okFetch = async () => {
    calls++;
    return {
      ok: true,
      headers: { get: (k) => (k === 'content-type' ? 'image/png; charset=utf-8' : '4') },
      arrayBuffer: async () => new Uint8Array([137, 80, 78, 71]).buffer,
    };
  };
  assert.equal(await captureTabFavicon({ store, enabled: true, tab, expectedDomain: 'github.com', fetchFn: okFetch }), true);
  assert.equal(await captureTabFavicon({ store, enabled: true, tab, fetchFn: okFetch }), false);
  assert.equal(calls, 1, 'does not re-fetch once cached');

  // Accepts safe data: URL directly with zero fetch calls
  const dataTab = { url: 'https://example.org', favIconUrl: PNG_DATA_URL };
  assert.equal(await captureTabFavicon({ store, enabled: true, tab: dataTab, fetchFn: () => { throw new Error('no fetch'); } }), true);
  assert.equal((await readFaviconCache(store))['example.org'], PNG_DATA_URL);
});

test('faviconsEnabled defaults to false and stays device-only', () => {
  assert.equal(DEFAULT_SETTINGS.faviconsEnabled, false);
  assert.equal('faviconsEnabled' in stripDeviceOnly({ faviconsEnabled: true }), false);
  assert.equal(mergeRemoteSettings(DEFAULT_SETTINGS, { faviconsEnabled: true }).faviconsEnabled, false);
});
