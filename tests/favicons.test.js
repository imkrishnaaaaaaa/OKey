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

const iconUrl = (page) => `icon:${page}`;
// As the real Chrome answers (seen on 2026-12-31): a PNG with no content type, and a grey globe for a page it does not know.
const png = (...more) => [0x89, 0x50, 0x4e, 0x47, ...more];
const answer = (bytes) => ({ ok: true, headers: { get: () => null }, arrayBuffer: async () => new Uint8Array(bytes).buffer });

test('captureTabFavicon asks only the browser, once per site, and only when it is on', async () => {
  const store = new MemoryStorage();
  const tab = { url: 'https://www.github.com/login', favIconUrl: 'https://github.com/favicon.png' };
  const asked = [];
  const fetchFn = async (url) => { asked.push(url); return answer(url.includes('github') ? png(1, 2) : png(9)); };
  const capture = (more) => captureTabFavicon({ store, enabled: true, tab, fetchFn, iconUrl, ...more });

  assert.equal(await capture({ enabled: false }), false);
  assert.equal(await capture({ expectedDomain: 'gitlab.com' }), false);
  assert.equal(await capture({ tab: { url: tab.url } }), false, 'the page has no icon');
  assert.equal(await capture({ tab: { ...tab, url: 'chrome://settings' } }), false);
  assert.deepEqual(asked, []);
  assert.equal(await capture({ expectedDomain: 'github.com' }), true);
  assert.equal(asked.every((u) => u.startsWith('icon:')), true, 'never the address of the site');
  assert.equal((await readFaviconCache(store))['github.com'], `data:image/png;base64,${btoa(String.fromCharCode(...png(1, 2)))}`);
  const n = asked.length;
  assert.equal(await capture(), false);
  assert.equal(asked.length, n, 'it is in the cache already');
});

test('captureTabFavicon keeps nothing but a PNG, no oversized answer, no error and not the grey globe', async () => {
  const store = new MemoryStorage();
  const tab = { url: 'https://github.com/', favIconUrl: 'x' };
  const refused = {
    svg: async () => answer([...new TextEncoder().encode('<svg/>')]),
    big: async () => answer(png(...new Uint8Array(MAX_FAVICON_BYTES))),
    error: async () => { throw new Error('no'); },
    globe: async () => answer(png(9)), // the same picture for every page
  };
  for (const [name, fetchFn] of Object.entries(refused)) assert.equal(await captureTabFavicon({ store, enabled: true, tab, fetchFn, iconUrl }), false, name);
  assert.deepEqual(await readFaviconCache(store), {});
});

test('faviconsEnabled defaults to false and stays device-only', () => {
  assert.equal(DEFAULT_SETTINGS.faviconsEnabled, false);
  assert.equal('faviconsEnabled' in stripDeviceOnly({ faviconsEnabled: true }), false);
  assert.equal(mergeRemoteSettings(DEFAULT_SETTINGS, { faviconsEnabled: true }).faviconsEnabled, false);
});
