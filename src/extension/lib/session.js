/**
 * OKey Extension — Ephemeral session state
 *
 * The unlocked vault's DEK is cached in chrome.storage.session, which is:
 *   - memory-only (never written to disk),
 *   - cleared when the browser closes,
 *   - restricted to TRUSTED_CONTEXTS (not readable by content scripts).
 *
 * This lets the popup re-open within the cooldown window without re-typing the
 * master password, while auto-lock / idle / OS-lock events purge it promptly.
 * The master password is NEVER stored — only the (already random) DEK, gated by
 * an expiry. This is an explicit, documented trade-off (see SECURITY.md).
 */

import { SECURITY, SYNC } from '../../core/constants.js';
import { bytesToBase64, base64ToBytes } from '../../core/encoding.js';
import { createFillSessions } from './fill-session.js';
import { createGeneratedDrafts } from './generated-draft.js';

const K = {
  DEK: 'okey_session_dek',
  EXPIRY: 'okey_session_expiry',
  POPUP_OPEN: 'okey_popup_open',
};

/** Ensure session storage is not exposed to untrusted (content-script) contexts. */
export async function hardenSession() {
  try {
    await chrome.storage.session.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  } catch {
    /* older Chrome: TRUSTED_CONTEXTS is already the default */
  }
}

/**
 * Cache the DEK with a single auto-lock expiry for both popup and page sessions.
 * @param {Uint8Array} dekBytes
 * @param {number} autoLockSeconds
 */
export async function cacheDek(dekBytes, autoLockSeconds) {
  /** @type {Record<string, any>} */
  const sStore = await chrome.storage.local.get('okey_settings');
  const settings = sStore['okey_settings'] || {};

  const seconds = clamp(settings.autoLockTimeout || autoLockSeconds, SECURITY.MIN_AUTO_LOCK_SECONDS, SECURITY.MAX_AUTO_LOCK_SECONDS);

  const now = Date.now();
  await chrome.storage.session.set({
    [K.DEK]: bytesToBase64(dekBytes),
    [K.EXPIRY]: now + seconds * 1000,
  });

  await chrome.alarms.create(SYNC.AUTO_LOCK_ALARM, { delayInMinutes: seconds / 60 });
}

/** Extend the session lock timer for any activity. */
export async function touchSession() {
  /** @type {Record<string, any>} */
  const sStore = await chrome.storage.local.get('okey_settings');
  const settings = sStore['okey_settings'] || {};

  /** @type {Record<string, any>} */
  const s = await chrome.storage.session.get([K.DEK, K.EXPIRY]);
  if (!s[K.DEK]) return false;

  const now = Date.now();
  const exp = s[K.EXPIRY] || 0;
  // A timer that has run out is never extended.
  if (now >= exp) {
    await clearSession();
    return false;
  }

  const seconds = clamp(settings.autoLockTimeout || SECURITY.DEFAULT_AUTO_LOCK_SECONDS, SECURITY.MIN_AUTO_LOCK_SECONDS, SECURITY.MAX_AUTO_LOCK_SECONDS);
  const newExpiry = now + seconds * 1000;

  await chrome.storage.session.set({ [K.EXPIRY]: newExpiry });

  const delayMinutes = Math.max(0.1, (newExpiry - now) / 60000);
  await chrome.alarms.create(SYNC.AUTO_LOCK_ALARM, { delayInMinutes: delayMinutes });

  return true;
}

/** Activity on a web page extends the single session timer. */
export const touchPageSession = () => touchSession();

/**
 * Return the cached DEK bytes if still valid, else null.
 * By default touches (extends) the expiry — pass `{ touch:false }` from
 * background paths (periodic sync) so housekeeping never keeps the vault alive.
 * @returns {Promise<Uint8Array|null>}
 */
export async function getCachedDek({ touch = true } = {}) {
  /** @type {Record<string, any>} */
  const sStore = await chrome.storage.local.get('okey_settings');
  const settings = sStore['okey_settings'] || {};

  /** @type {Record<string, any>} */
  const s = await chrome.storage.session.get([K.DEK, K.EXPIRY]);
  if (!s[K.DEK]) return null;

  const now = Date.now();
  const exp = Number(s[K.EXPIRY]);

  if (!Number.isFinite(exp) || exp <= 0 || now >= exp) {
    await clearSession();
    return null;
  }

  if (!touch) return base64ToBytes(s[K.DEK]);

  const seconds = clamp(settings.autoLockTimeout || SECURITY.DEFAULT_AUTO_LOCK_SECONDS, SECURITY.MIN_AUTO_LOCK_SECONDS, SECURITY.MAX_AUTO_LOCK_SECONDS);
  const newExpiry = now + seconds * 1000;

  await chrome.storage.session.set({ [K.EXPIRY]: newExpiry });

  const delayMinutes = Math.max(0.1, (newExpiry - now) / 60000);
  await chrome.alarms.create(SYNC.AUTO_LOCK_ALARM, { delayInMinutes: delayMinutes });

  return base64ToBytes(s[K.DEK]);
}

export async function checkAndClearSessionIfExpired() {
  /** @type {Record<string, any>} */
  const s = await chrome.storage.session.get([K.DEK, K.EXPIRY]);
  if (!s[K.DEK]) return true;

  const now = Date.now();
  const exp = Number(s[K.EXPIRY]);

  if (!Number.isFinite(exp) || exp <= 0 || now >= exp) {
    await clearSession();
    return true;
  }

  if (exp > now) {
    const delayMinutes = Math.max(0.1, (exp - now) / 60000);
    await chrome.alarms.create(SYNC.AUTO_LOCK_ALARM, { delayInMinutes: delayMinutes });
  }

  return false;
}

export async function clearSession() {
  await chrome.storage.session.remove([K.DEK, K.EXPIRY]);
  // A fill session holds a plaintext password. It must not outlive the lock.
  await createFillSessions(chrome.storage.session).clearAll();
  await createGeneratedDrafts(chrome.storage.session).clearAll();
  await chrome.alarms.clear(SYNC.AUTO_LOCK_ALARM);
}

export async function setPopupOpen(open) {
  if (open) await chrome.storage.session.set({ [K.POPUP_OPEN]: Date.now() });
  else await chrome.storage.session.remove(K.POPUP_OPEN);
}
export async function isPopupOpen() {
  const v = Number((await chrome.storage.session.get(K.POPUP_OPEN))[K.POPUP_OPEN]);
  // Treat a stale flag (>30s without heartbeat) as closed.
  return !!v && Date.now() - v < 30_000;
}

function clamp(n, lo, hi) {
  return Math.min(Math.max(Number(n) || lo, lo), hi);
}
