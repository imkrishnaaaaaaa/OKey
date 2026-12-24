/**
 * OKey Core: Vault health analyzer (runs fully on device).
 *
 * Flags weak, reused, old, and missing-domain entries so each issue links
 * directly to the login that needs attention. Logins without 2FA are only listed
 * as a tip: many sites have no 2FA, and the code can be in another app.
 */

import { ENTRY_TYPES } from './constants.js';
import { getDisplayDomain } from './domain-matcher.js';
import { analyzePassword } from './password-generator.js';

const DEFAULT_MAX_AGE_DAYS = 180;
const DAY_MS = 86400_000;
const NOT_LOGINS = new Set([ENTRY_TYPES.NOTE, ENTRY_TYPES.CARD, ENTRY_TYPES.IDENTITY]);

function summaryOf(entry) {
  const title = entry.nickname || entry.siteName || getDisplayDomain(entry.domain) || 'Untitled';
  const sub = entry.username || getDisplayDomain(entry.domain) || '';
  return { id: entry.id, title, sub };
}

/**
 * When this password was last changed. updatedAt is no use here, because a new note or a
 * rekey moves it while the password stays the same.
 */
function passwordSetAt(entry) {
  const times = [entry.createdAt || entry.updatedAt, ...(entry.passwordHistory || []).map((h) => h.changedAt)];
  return Math.max(...times.map((x) => Date.parse(x || '')).filter(Number.isFinite));
}

/**
 * Analyze non-deleted vault entries.
 * @param {Array<object>} entries
 * @param {{ now?: number, maxAgeDays?: number }} [opts]
 */
export function analyzeVaultHealth(entries, { now = Date.now(), maxAgeDays = DEFAULT_MAX_AGE_DAYS } = {}) {
  // Notes, cards and identities have no password, 2FA or domain to check.
  const live = (entries || []).filter((e) => e && !e.isDeleted && !NOT_LOGINS.has(e.entryType));
  const weak = [];
  const old = [];
  const missingTotp = [];
  const missingDomain = [];
  const byPassword = new Map();
  const cutoff = now - maxAgeDays * DAY_MS;

  for (const e of live) {
    const info = summaryOf(e);
    const hasPassword = typeof e.password === 'string' && e.password.length > 0;
    const isPasswordEntry = e.entryType !== ENTRY_TYPES.TOTP || hasPassword;

    if (hasPassword) {
      const strength = analyzePassword(e.password);
      if (strength.level <= 2) weak.push({ ...info, level: strength.level, label: strength.label });

      const group = byPassword.get(e.password) || [];
      group.push(info);
      byPassword.set(e.password, group);

      const setAt = passwordSetAt(e);
      if (Number.isFinite(setAt) && setAt < cutoff) {
        const ageDays = Math.floor((now - setAt) / DAY_MS);
        old.push({ ...info, ageDays });
      }
    }

    if (isPasswordEntry && !(e.totpSecret || '').trim()) {
      missingTotp.push(info);
    }

    if (!(e.domain || '').trim()) {
      missingDomain.push(info);
    }
  }

  const reused = [];
  let reusedEntries = 0;
  for (const group of byPassword.values()) {
    if (group.length >= 2) {
      reused.push({ count: group.length, entries: group });
      reusedEntries += group.length;
    }
  }

  const total = live.length;
  const issueCount = weak.length + reused.length + old.length + missingDomain.length;

  let score = 100;
  if (total > 0) {
    const penalty =
      weak.length * 14 +
      reusedEntries * 12 +
      old.length * 5 +
      missingDomain.length * 3;
    score = Math.max(0, Math.round(100 - penalty / Math.max(1, total / 2)));
  }

  return { total, score, issueCount, weak, reused, old, missingTotp, missingDomain };
}
