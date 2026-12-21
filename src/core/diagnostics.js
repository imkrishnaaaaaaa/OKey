/**
 * OKey Core: Opt-in local-only diagnostics.
 *
 * Tracks safe operational counters on this device (app version, failed unlock
 * count, last sync error code, cache byte sizes). Never stores passwords,
 * usernames, domains, recovery words, tokens, or error message bodies.
 */
import { APP, STORAGE_KEYS } from './constants.js';

const MAX_CODE_LEN = 48;
const MAX_EVENTS = 25;

function sanitizeCode(code) {
  const clean = String(code || '').replace(/[^a-zA-Z0-9_:-]/g, '').slice(0, MAX_CODE_LEN);
  return clean || 'UNKNOWN';
}

function byteSize(value) {
  if (value == null) return 0;
  try {
    return new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value)).length;
  } catch {
    return 0;
  }
}

export async function readDiagnosticsLog(store) {
  const raw = await store.get(STORAGE_KEYS.DIAGNOSTICS_LOG);
  const log = raw[STORAGE_KEYS.DIAGNOSTICS_LOG];
  if (!log || typeof log !== 'object') {
    return { lastSyncErrorCode: '', lastSyncErrorAt: '', events: [] };
  }
  return {
    lastSyncErrorCode: typeof log.lastSyncErrorCode === 'string' ? log.lastSyncErrorCode.slice(0, MAX_CODE_LEN) : '',
    lastSyncErrorAt: typeof log.lastSyncErrorAt === 'string' ? log.lastSyncErrorAt.slice(0, 64) : '',
    events: Array.isArray(log.events) ? log.events.slice(-MAX_EVENTS) : [],
  };
}

/**
 * Record a safe sync error code when diagnostics is opted in.
 * Does nothing when disabled.
 */
export async function recordSyncError(store, enabled, code, nowIso = () => new Date().toISOString()) {
  if (!enabled || !store) return;
  const safeCode = sanitizeCode(code);
  const prev = await readDiagnosticsLog(store);
  const at = nowIso();
  const events = [...prev.events, { kind: 'sync_error', code: safeCode, at }].slice(-MAX_EVENTS);
  await store.set({
    [STORAGE_KEYS.DIAGNOSTICS_LOG]: { lastSyncErrorCode: safeCode, lastSyncErrorAt: at, events },
  });
}

export async function clearDiagnosticsLog(store) {
  if (!store) return;
  await store.remove(STORAGE_KEYS.DIAGNOSTICS_LOG);
}

/**
 * Build a privacy-safe snapshot for display on the Diagnostics screen.
 * @param {{ store: any, entryCount?: number, settings?: { breachCheckEnabled?: boolean, diagnosticsEnabled?: boolean } }} opts
 */
export async function buildDiagnosticsSnapshot({ store, entryCount = 0, settings = {} }) {
  const keys = [
    STORAGE_KEYS.FAILED_UNLOCK_ATTEMPTS,
    STORAGE_KEYS.FAVICON_CACHE,
    STORAGE_KEYS.BREACH_CACHE,
    STORAGE_KEYS.VAULT_DATA,
    STORAGE_KEYS.DIAGNOSTICS_LOG,
  ];
  const raw = await store.get(keys);
  const log = await readDiagnosticsLog(store);
  return {
    appVersion: APP.VERSION,
    entryCount: Number.isFinite(entryCount) ? entryCount : 0,
    failedUnlocks: Number(raw[STORAGE_KEYS.FAILED_UNLOCK_ATTEMPTS]) || 0,
    lastSyncErrorCode: log.lastSyncErrorCode || '',
    lastSyncErrorAt: log.lastSyncErrorAt || '',
    eventCount: log.events.length,
    vaultBytes: byteSize(raw[STORAGE_KEYS.VAULT_DATA]),
    faviconCacheBytes: byteSize(raw[STORAGE_KEYS.FAVICON_CACHE]),
    breachCacheBytes: byteSize(raw[STORAGE_KEYS.BREACH_CACHE]),
    breachCheckEnabled: !!settings.breachCheckEnabled,
    diagnosticsEnabled: !!settings.diagnosticsEnabled,
  };
}
