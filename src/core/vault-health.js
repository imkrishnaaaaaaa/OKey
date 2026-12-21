/**
 * OKey Core: Vault health analyzer (runs fully on device).
 *
 * Flags weak, reused, old, missing-2FA, and missing-domain entries so each
 * issue links directly to the login that needs attention.
 */

import { ENTRY_TYPES } from './constants.js';
import { getDisplayDomain } from './domain-matcher.js';
import { analyzePassword } from './password-generator.js';

const DEFAULT_MAX_AGE_DAYS = 180;
const DAY_MS = 86400_000;

function summaryOf(entry) {
  const title = entry.nickname || entry.siteName || getDisplayDomain(entry.domain) || 'Untitled';
  const sub = entry.username || getDisplayDomain(entry.domain) || '';
  return { id: entry.id, title, sub };
}

/**
 * Analyze non-deleted vault entries.
 * @param {Array<object>} entries
 * @param {{ now?: number, maxAgeDays?: number }} [opts]
 */
export function analyzeVaultHealth(entries, { now = Date.now(), maxAgeDays = DEFAULT_MAX_AGE_DAYS } = {}) {
  const live = (entries || []).filter((e) => e && !e.isDeleted);
  const weak = [];
  const old = [];
  const missingTotp = [];
  const missingDomain = [];
  const byPassword = new Map();
  const cutoff = now - maxAgeDays * DAY_MS;

  for (const e of live) {
    // Only login and authenticator items participate in password/2FA/domain health checks.
    if (e.entryType === ENTRY_TYPES.NOTE || e.entryType === ENTRY_TYPES.CARD || e.entryType === ENTRY_TYPES.IDENTITY) continue;
    const info = summaryOf(e);
    const hasPassword = typeof e.password === 'string' && e.password.length > 0;
    const isPasswordEntry = e.entryType !== ENTRY_TYPES.TOTP || hasPassword;

    if (hasPassword) {
      const strength = analyzePassword(e.password);
      if (strength.level <= 2) weak.push({ ...info, level: strength.level, label: strength.label });

      const group = byPassword.get(e.password) || [];
      group.push(info);
      byPassword.set(e.password, group);

      const updatedMs = Date.parse(e.updatedAt || '');
      if (Number.isFinite(updatedMs) && updatedMs < cutoff) {
        const ageDays = Math.floor((now - updatedMs) / DAY_MS);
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
  const issueCount = weak.length + reused.length + old.length + missingTotp.length + missingDomain.length;

  let score = 100;
  if (total > 0) {
    const penalty =
      weak.length * 14 +
      reusedEntries * 12 +
      old.length * 5 +
      missingTotp.length * 4 +
      missingDomain.length * 3;
    score = Math.max(0, Math.round(100 - penalty / Math.max(1, total / 2)));
  }

  return { total, score, issueCount, weak, reused, old, missingTotp, missingDomain };
}
