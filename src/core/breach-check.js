/**
 * OKey Core: Opt-in breach check using Have I Been Pwned k-anonymity.
 *
 * Only the first 5 uppercase hex characters of each password's SHA-1 hash leave
 * the device. Full hashes and plaintext passwords are never sent. Results are
 * cached locally by hash for 7 days.
 */

import { STORAGE_KEYS } from './constants.js';
import { getDisplayDomain } from './domain-matcher.js';

const HIBP_RANGE = 'https://api.pwnedpasswords.com/range/';
const CACHE_TTL_MS = 7 * 86400_000;

export async function sha1Hex(text) {
  const bytes = new TextEncoder().encode(String(text || ''));
  const digest = await globalThis.crypto.subtle.digest('SHA-1', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}

export function parseRangeResponse(body, suffix) {
  const target = String(suffix || '').toUpperCase();
  for (const raw of String(body || '').split(/\r?\n/)) {
    const [hash, countStr] = raw.split(':');
    if (hash && hash.trim().toUpperCase() === target) {
      const count = Number.parseInt((countStr || '').trim(), 10);
      return Number.isFinite(count) && count > 0 ? count : 0;
    }
  }
  return 0;
}

function summarize(entry, count) {
  return {
    id: entry.id,
    title: entry.nickname || entry.siteName || getDisplayDomain(entry.domain) || 'Untitled',
    sub: entry.username || getDisplayDomain(entry.domain) || '',
    count,
  };
}

/**
 * Check non-deleted password entries against HIBP Pwned Passwords.
 * Deduplicates passwords and caches lookup results locally by hash.
 * @param {Array<object>} entries
 * @param {{ store?: any, fetchFn?: typeof globalThis.fetch, now?: number, again?: boolean, timeoutMs?: number }} [opts] again: do not use saved answers
 */
export async function checkPasswordsForBreaches(entries, { store, fetchFn = globalThis.fetch, now = Date.now(), again = false, timeoutMs = 30_000 } = {}) {
  const live = (entries || []).filter((e) => e && !e.isDeleted && typeof e.password === 'string' && e.password.length > 0);
  const rawCache = store ? (await store.get(STORAGE_KEYS.BREACH_CACHE))[STORAGE_KEYS.BREACH_CACHE] : null;
  const cache = !again && rawCache && typeof rawCache === 'object' && !Array.isArray(rawCache) ? { ...rawCache } : {};

  // Compute hashes locally and group entries sharing the same password hash.
  const entriesByHash = new Map();
  for (const entry of live) {
    const hash = await sha1Hex(entry.password);
    const list = entriesByHash.get(hash) || [];
    list.push(entry);
    entriesByHash.set(hash, list);
  }

  const prefixBodies = new Map();
  let cacheChanged = false;
  let checkedCount = 0;

  // Drop expired entries and hashes that no longer match any live password.
  for (const key of Object.keys(cache)) {
    const hit = cache[key];
    const expired = !hit || !Number.isFinite(hit.checkedAt) || now - hit.checkedAt >= CACHE_TTL_MS;
    if (expired || !entriesByHash.has(key)) {
      delete cache[key];
      cacheChanged = true;
    }
  }

  try {
    for (const hash of entriesByHash.keys()) {
      checkedCount++;
      const hit = cache[hash];
      if (hit && Number.isFinite(hit.checkedAt) && now - hit.checkedAt < CACHE_TTL_MS) continue;

      const prefix = hash.slice(0, 5);
      const suffix = hash.slice(5);
      if (!prefixBodies.has(prefix)) {
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(new DOMException('Request timed out', 'TimeoutError')), timeoutMs);
        try {
          const res = await fetchFn(`${HIBP_RANGE}${prefix}`, { headers: { 'Add-Padding': 'true' }, signal: ac.signal });
          if (!res?.ok) throw new Error(`Breach check failed (HTTP ${res?.status || 'network'})`);
          prefixBodies.set(prefix, await res.text());
        } finally {
          clearTimeout(timer);
        }
      }
      const count = parseRangeResponse(prefixBodies.get(prefix), suffix);
      cache[hash] = { count, checkedAt: now };
      cacheChanged = true;
    }
  } finally {
    // Written even when a request fails half way, so Retry asks only for what is still missing.
    if (store && cacheChanged) await store.set({ [STORAGE_KEYS.BREACH_CACHE]: cache });
  }

  const breached = [];
  for (const [hash, list] of entriesByHash) {
    const count = Number(cache[hash]?.count) || 0;
    if (count > 0) {
      for (const entry of list) breached.push(summarize(entry, count));
    }
  }
  breached.sort((a, b) => b.count - a.count);
  return { breached, checkedCount, checkedAt: now };
}
