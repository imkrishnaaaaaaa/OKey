/**
 * OKey — Core: Import / Export
 *
 * Parsers return PARTIAL entry data; the Vault normalizes & validates them via
 * createEntry/validateEntry. Exports are plaintext by design (user-initiated
 * backup) and are hardened against CSV formula injection.
 */

import { ENTRY_TYPES } from './constants.js';
import { cleanKdfParams } from './kdf.js';
import { parseOtpAuthUri, parseTotpInput, normalizeTotpParams, hasCustomTotp, buildOtpAuthUri } from './totp.js';
import { normalizeDomain } from './domain-matcher.js';
import { nowIso } from './util.js';
import { ValidationError } from './errors.js';

/** The backup file format this version writes and reads. */
const BACKUP_VERSION = 2;

// ---- CSV parsing ----

/**
 * Parse CSV text into rows of cells, one character at a time, so a quoted cell
 * can hold commas, quotes ("") and line breaks. Blank lines are skipped.
 */
function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let cur = '';
  let q = false;
  const endRow = () => {
    row.push(cur);
    cur = '';
    if (row.some((c) => c.trim())) rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else cur += ch;
  }
  if (cur || row.length) endRow();
  return rows;
}

export function parseCsv(csv) {
  const rows = parseCsvRows(csv);
  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.toLowerCase().trim());
  return rows.slice(1).map((values) => {
    const row = {};
    // A password may start or end with a space. Every other column is trimmed.
    headers.forEach((h, i) => (row[h] = h === 'password' ? (values[i] || '') : (values[i] || '').trim()));
    return row;
  });
}

const tag = (...t) => t.filter(Boolean);

// ---- Importers (→ partial entries) ----

/** Chrome passwords CSV: name,url,username,password. */
export function importChrome(csv) {
  return parseCsv(csv)
    .map((r) => ({
      siteName: r.name || '',
      domain: normalizeDomain(r.url || ''),
      username: r.username || '',
      password: r.password || '',
      entryType: ENTRY_TYPES.PASSWORD,
      tags: tag('imported', 'chrome'),
      notes: r.url && r.url !== `https://${normalizeDomain(r.url)}` ? `Original URL: ${r.url}` : '',
    }))
    .filter((e) => e.domain || e.siteName);
}

/** LastPass CSV: url,username,password,totp,extra,name,grouping,fav. */
export function importLastPass(csv) {
  return parseCsv(csv)
    .map((r) => ({
      siteName: r.name || '',
      domain: normalizeDomain(r.url || ''),
      username: r.username || '',
      password: r.password || '',
      totpSecret: r.totp || '',
      entryType: ENTRY_TYPES.PASSWORD,
      tags: tag('imported', 'lastpass', r.grouping),
      notes: r.extra || '',
      isFavorite: r.fav === '1',
    }))
    .filter((e) => e.domain || e.siteName);
}

/** Zoho Vault CSV: SecretName,SecretURL,UserName,Password,Notes,Tags. */
export function importZohoVault(csv) {
  return parseCsv(csv)
    .map((r) => ({
      siteName: r.secretname || r.name || '',
      domain: normalizeDomain(r.secreturl || r.url || ''),
      username: r.username || '',
      password: r.password || '',
      entryType: ENTRY_TYPES.PASSWORD,
      tags: tag('imported', 'zoho', ...(r.tags ? r.tags.split(';').map((t) => t.trim()) : [])),
      notes: r.notes || '',
    }))
    .filter((e) => e.domain || e.siteName);
}

/** OKey's own CSV export: Site Name,Domain,Username,Password,TOTP Secret,Notes,Tags,Type. */
export function importOkeyCsv(csv) {
  return parseCsv(csv)
    .map((r) => ({
      siteName: r['site name'] || '',
      domain: normalizeDomain(r.domain || ''),
      username: r.username || '',
      password: r.password || '',
      totpSecret: r['totp secret'] || '',
      notes: r.notes || '',
      tags: (r.tags || '').split(';').map((t) => t.trim()).filter(Boolean),
      entryType: Object.values(ENTRY_TYPES).includes(r.type) ? r.type : ENTRY_TYPES.PASSWORD,
    }))
    .filter((e) => e.domain || e.siteName);
}

/** 1Password CSV: Title,Url,Username,Password,OTPAuth,Notes. */
export function importOnePasswordCsv(csv) {
  return parseCsv(csv)
    .map((r) => {
      let totp = { secret: '', params: null };
      if (r.otpauth) {
        try { totp = parseTotpInput(r.otpauth); } catch { /* ignore invalid link */ }
      }
      return {
        siteName: r.title || '',
        domain: normalizeDomain(r.url || r.website || ''),
        username: r.username || '',
        password: r.password || '',
        totpSecret: totp.secret,
        ...(totp.params || {}),
        entryType: ENTRY_TYPES.PASSWORD,
        tags: tag('imported', '1password'),
        notes: r.notes || '',
      };
    })
    .filter((e) => e.domain || e.siteName);
}

/** KeePass CSV: Group,Title,Username,Password,URL,Notes,TOTP. */
export function importKeePassCsv(csv) {
  return parseCsv(csv)
    .map((r) => {
      let totp = { secret: '', params: null };
      if (r.totp) {
        try { totp = parseTotpInput(r.totp); } catch { /* ignore invalid link */ }
      }
      return {
        siteName: r.title || '',
        domain: normalizeDomain(r.url || ''),
        username: r.username || '',
        password: r.password || '',
        totpSecret: totp.secret,
        ...(totp.params || {}),
        entryType: ENTRY_TYPES.PASSWORD,
        tags: tag('imported', 'keepass', r.group),
        notes: r.notes || '',
      };
    })
    .filter((e) => e.domain || e.siteName);
}

/** Find groups of duplicate live login entries sharing domain + username (case-insensitive). */
export function findDuplicateEntries(entries) {
  const groups = new Map();
  for (const e of entries || []) {
    if (!e || e.isDeleted) continue;
    if (e.entryType && e.entryType !== ENTRY_TYPES.PASSWORD) continue;
    const domain = normalizeDomain(e.domain || '');
    const user = String(e.username || '').trim().toLowerCase();
    if (!domain || !user) continue;
    const key = `${domain}\0${user}`;
    const list = groups.get(key) || [];
    list.push(e);
    groups.set(key, list);
  }
  return [...groups.entries()]
    .filter(([, list]) => list.length >= 2)
    .map(([key, list]) => {
      const [domain, username] = key.split('\0');
      const sorted = [...list].sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
      return { domain, username, count: sorted.length, primary: sorted[0], duplicates: sorted.slice(1) };
    });
}

/** Merge one duplicate entry into the primary entry without losing unique data. */
export function mergeDuplicateEntries(primary, dup) {
  const tags = [...new Set([...(primary.tags || []), ...(dup.tags || [])])];
  const notesParts = [primary.notes, dup.notes].map((s) => String(s || '').trim()).filter(Boolean);
  const notes = [...new Set(notesParts)].join('\n\n');
  const seenFields = new Set((primary.customFields || []).map((f) => `${f.label}\0${f.value}`));
  const customFields = [...(primary.customFields || [])];
  for (const f of dup.customFields || []) {
    const k = `${f.label}\0${f.value}`;
    if (!seenFields.has(k)) { seenFields.add(k); customFields.push(f); }
  }
  const passwordHistory = [...(primary.passwordHistory || [])];
  if (dup.password && dup.password !== primary.password && !passwordHistory.some((h) => h.password === dup.password)) {
    passwordHistory.push({ password: dup.password, changedAt: dup.updatedAt || '' });
  }
  return {
    ...primary,
    totpSecret: primary.totpSecret || dup.totpSecret || '',
    tags,
    notes,
    customFields,
    passwordHistory,
  };
}

/** How many data rows a CSV file has, so the user can be told how many were skipped. */
export function countCsvRows(csv) {
  return parseCsv(csv).length;
}

/** Which importer fits this file? Decided by the file itself, from the header row of a CSV. */
export function sniffFormat(text) {
  if (/^\s*\{/.test(text)) return 'bitwarden';
  if (text.includes('otpauth://')) return 'otp';
  const header = String(text).split(/\r?\n/, 1)[0].toLowerCase().replace(/\s+/g, ' ');
  if (header.includes('site name') && header.includes('domain')) return 'okey';
  if (header.includes('grouping') && header.includes('extra')) return 'lastpass';
  if (header.includes('secretname') || header.includes('secreturl')) return 'zoho';
  if (header.includes('otpauth') && header.includes('title')) return '1password';
  if (header.includes('group') && header.includes('title') && header.includes('url')) return 'keepass';
  return 'chrome';
}

/** Bitwarden unencrypted JSON export. */
export function importBitwarden(jsonText) {
  const data = JSON.parse(jsonText);
  if (data.encrypted) throw new Error('Encrypted Bitwarden exports are not supported — export as unencrypted JSON');
  return (data.items || [])
    .filter((it) => it.type === 1 || it.login)
    .map((it) => {
      const login = it.login || {};
      const uri = (login.uris || [])[0]?.uri || '';
      // Bitwarden stores an otpauth:// URI here when the account is not 6 digits / 30 s / SHA-1.
      let totp = { secret: login.totp || '', params: null };
      try { totp = parseTotpInput(login.totp); } catch {
        // A broken otpauth link is not a secret. Import the login without the code.
        if (/^otpauth:/i.test(String(login.totp || ''))) totp = { secret: '', params: null };
      }
      return {
        siteName: it.name || '',
        domain: uri ? normalizeDomain(uri) : '',
        username: login.username || '',
        password: login.password || '',
        totpSecret: totp.secret,
        ...(totp.params || {}),
        entryType: ENTRY_TYPES.PASSWORD,
        tags: tag('imported', 'bitwarden'),
        notes: it.notes || '',
        isFavorite: !!it.favorite,
        customFields: (it.fields || []).map((f) => ({ label: f.name || '', value: f.value || '', hidden: f.type === 1 })),
      };
    })
    .filter((e) => e.domain || e.siteName);
}

/** Any text containing otpauth:// URIs (e.g. Google Authenticator export). */
export function importOtpAuthUris(text) {
  const matches = String(text).match(/otpauth:\/\/totp\/[^\s"']+/g) || [];
  return matches
    .map((uri) => {
      try {
        const p = parseOtpAuthUri(uri);
        return {
          siteName: p.issuer || p.account || '',
          domain: p.issuer ? normalizeDomain(p.issuer) : '',
          username: p.account || '',
          totpSecret: p.secret,
          ...normalizeTotpParams(p),
          entryType: ENTRY_TYPES.TOTP,
          tags: tag('imported', 'authenticator'),
          notes: p.issuer ? `Issuer: ${p.issuer}` : '',
        };
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

/**
 * Read an OKey backup file (made by exportOkeyBackup). Checks everything the
 * restore will rely on before any of it is used, and says what is wrong in plain
 * words. It never returns a half-valid file.
 * @returns {{ version: number, salt: string, kdfParams: object|null, wrappedRecovery: string, recoveryVersion: number, records: object[] }}
 * @throws {ValidationError}
 */
export function importOkeyBackup(jsonText) {
  let data;
  try {
    data = JSON.parse(jsonText);
  } catch {
    throw new ValidationError('This file is not valid JSON, so it is not an OKey backup');
  }
  if (!data || typeof data !== 'object' || data.format !== 'okey') {
    throw new ValidationError('This is not an OKey backup file');
  }
  if (!Number.isInteger(data.version) || data.version > BACKUP_VERSION) {
    throw new ValidationError('This backup was made by a newer version of OKey. Update OKey and try again');
  }
  const damaged = (what) => new ValidationError(`This backup file is damaged (missing ${what})`);
  if (typeof data.salt !== 'string' || !data.salt) throw damaged('the salt');
  if (typeof data.wrappedRecovery !== 'string' || !data.wrappedRecovery) throw damaged('the recovery key part');
  if (!Array.isArray(data.records)) throw damaged('the records');
  if (data.records.some((r) => !r || typeof r.id !== 'string' || typeof r.payload !== 'string')) throw damaged('some records');
  return {
    version: data.version,
    salt: data.salt,
    kdfParams: cleanKdfParams(data.kdfParams), // weak or odd values are dropped: the device uses its own
    wrappedRecovery: data.wrappedRecovery,
    recoveryVersion: Number.isInteger(data.recoveryVersion) && data.recoveryVersion >= 1 ? data.recoveryVersion : 1,
    records: data.records,
  };
}

// ---- Exporters ----

/**
 * One CSV cell. Text columns get a leading ' when they start with = + - @ so a
 * spreadsheet does not run them. Secret columns are written as they are, or a
 * password like -abc would come back changed.
 */
function csvCell(value, guard = true) {
  let s = value == null ? '' : String(value);
  if (guard && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  if (/[",\n\r]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

/** Plaintext CSV export of decrypted entries. */
export function exportCsv(entries) {
  const headers = ['Site Name', 'Domain', 'Username', 'Password', 'TOTP Secret', 'Notes', 'Tags', 'Type'];
  const rows = entries
    .filter((e) => !e.isDeleted)
    .map((e) =>
      [e.siteName, e.domain, e.username, e.password, e.totpSecret, e.notes, (e.tags || []).join('; '), e.entryType]
        .map((v, i) => csvCell(v, i !== 3 && i !== 4))
        .join(','),
    );
  return [headers.join(','), ...rows].join('\n');
}

/** Bare secret for default settings, otpauth:// URI otherwise, so digits/period/algorithm survive. */
function bitwardenTotp(e) {
  if (!e.totpSecret) return null;
  if (!hasCustomTotp(e)) return e.totpSecret;
  return buildOtpAuthUri({
    secret: e.totpSecret, issuer: e.siteName || e.domain || 'OKey', account: e.username || 'account',
    digits: e.totpDigits, period: e.totpPeriod, algorithm: e.totpAlgorithm,
  });
}

/** Bitwarden-compatible plaintext JSON export. */
export function exportBitwardenJson(entries) {
  const items = entries
    .filter((e) => !e.isDeleted)
    .map((e) => ({
      type: 1,
      name: e.siteName || e.domain || 'Untitled',
      notes: e.notes || null,
      favorite: !!e.isFavorite,
      login: {
        uris: e.domain ? [{ match: null, uri: `https://${e.domain}` }] : [],
        username: e.username || null,
        password: e.password || null,
        totp: bitwardenTotp(e),
      },
      fields: (e.customFields || []).map((f) => ({ name: f.label, value: f.value, type: f.hidden ? 1 : 0 })),
    }));
  return JSON.stringify({ encrypted: false, folders: [], items }, null, 2);
}

/**
 * Encrypted native backup. Records stay ciphertext. The key is wrapped by the
 * 24 recovery words only: a 4-digit PIN wrap in a file could be brute-forced
 * offline, so wrappedMaster is never written here.
 */
export function exportOkeyBackup({ salt, kdfParams, wrappedRecovery, recoveryVersion = 1, records }) {
  return JSON.stringify(
    { format: 'okey', version: BACKUP_VERSION, exportedAt: nowIso(), salt, kdfParams, wrappedRecovery, recoveryVersion, records },
    null,
    2,
  );
}
