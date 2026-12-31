/**
 * OKey — Core: Import / Export
 *
 * Parsers return PARTIAL entry data; the Vault normalizes & validates them via
 * createEntry/validateEntry. Exports are plaintext by design (user-initiated
 * backup) and are hardened against CSV formula injection.
 */

import { APP, ENTRY_TYPES } from './constants.js';
import { MAX_NOTES, MAX_PATTERNS, sanitizeAttachments } from './schema.js';
import { cleanKdfParams } from './kdf.js';
import { parseMigrationLink } from './otp-migration.js';
import { parseOtpAuthUri, parseTotpInput, normalizeTotpParams, hasCustomTotp, buildOtpAuthUri, isValidTotpSecret } from './totp.js';
import { extractDomain, normalizeDomain } from './domain-matcher.js';
import { nowIso } from './util.js';
import { base64ToBytes } from './encoding.js';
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

/** Chrome passwords CSV: name,url,username,password,note. */
export function importChrome(csv) {
  return parseCsv(csv)
    .map((r) => ({
      siteName: r.name || '',
      domain: normalizeDomain(r.url || ''),
      username: r.username || '',
      password: r.password || '',
      entryType: ENTRY_TYPES.PASSWORD,
      tags: tag('imported', 'chrome'),
      notes: [r.note || r.notes, r.url && r.url !== `https://${normalizeDomain(r.url)}` ? `Original URL: ${r.url}` : ''].filter(Boolean).join('\n\n'),
    }))
    .filter((e) => e.domain || e.siteName);
}

// LastPass writes this address on every secure note.
const LASTPASS_NOTE_URL = 'http://sn';

/** LastPass CSV: url,username,password,totp,extra,name,grouping,fav. */
export function importLastPass(csv) {
  return parseCsv(csv)
    .map((r) => withTotp({
      siteName: r.name || '',
      domain: r.url === LASTPASS_NOTE_URL ? '' : normalizeDomain(r.url || ''),
      username: r.username || '',
      password: r.password || '',
      entryType: r.url === LASTPASS_NOTE_URL ? ENTRY_TYPES.NOTE : ENTRY_TYPES.PASSWORD,
      tags: tag('imported', 'lastpass', r.grouping),
      notes: r.extra || '',
      isFavorite: r.fav === '1',
    }, r.totp))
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
  // csvCell puts a ' before text that a spreadsheet would run. Take it off again.
  const plain = (s) => String(s || '').replace(/^'(?=[=+\-@\t\r])/, '');
  return parseCsv(csv)
    .map((r) => withTotp({
      siteName: plain(r['site name']),
      domain: normalizeDomain(plain(r.domain)),
      username: plain(r.username),
      password: r.password || '',
      notes: plain(r.notes),
      tags: plain(r.tags).split(';').map((t) => t.trim()).filter(Boolean),
      entryType: Object.values(ENTRY_TYPES).includes(r.type) ? r.type : ENTRY_TYPES.PASSWORD,
    }, r['totp secret']))
    .filter((e) => e.domain || e.siteName);
}

/**
 * Add the 2FA key of an imported login, from a bare key or an otpauth link. A key OKey cannot use (Steam, one that
 * counts up, a damaged one) goes to the notes, and `lostTotp` makes the import screen say so. Otherwise the user
 * could delete the only copy of it in the old app.
 */
function withTotp(entry, value) {
  if (typeof value !== 'string' || !value.trim()) return { ...entry, totpSecret: '' };
  try {
    const { secret, params } = parseTotpInput(value);
    if (isValidTotpSecret(secret)) return { ...entry, totpSecret: secret, ...(params || {}) };
  } catch { /* not usable either */ }
  return { ...entry, totpSecret: '', lostTotp: true, notes: addNote(entry.notes, `2FA key that OKey cannot use: ${value.trim()}`) };
}

/** Add a line to the notes, unless they would get too long to be saved. */
function addNote(notes, line) {
  const all = [notes, line].filter(Boolean).join('\n\n');
  return all.length > MAX_NOTES ? notes : all;
}

function importTypedCsv(csv, { totpKey, urlKeys, tagsFor }) {
  return parseCsv(csv)
    .map((r) => {
      const rawUrl = urlKeys.map((k) => r[k]).find(Boolean) || '';
      return withTotp({
        siteName: r.title || '',
        domain: normalizeDomain(rawUrl),
        username: r.username || '',
        password: r.password || '',
        entryType: ENTRY_TYPES.PASSWORD,
        tags: tagsFor(r),
        notes: r.notes || '',
      }, r[totpKey]);
    })
    .filter((e) => e.domain || e.siteName);
}

/** 1Password CSV: Title,Url,Username,Password,OTPAuth,Notes. */
export function importOnePasswordCsv(csv) {
  return importTypedCsv(csv, {
    totpKey: 'otpauth',
    urlKeys: ['url', 'website'],
    tagsFor: () => tag('imported', '1password'),
  });
}

/** KeePass CSV: Group,Title,Username,Password,URL,Notes,TOTP. */
export function importKeePassCsv(csv) {
  return importTypedCsv(csv, {
    totpKey: 'totp',
    urlKeys: ['url'],
    tagsFor: (r) => tag('imported', 'keepass', r.group),
  });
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

/** History of both logins, newest first. The other login's own password always stays in it. */
function mergeHistory(primary, dup) {
  const seen = new Set([primary.password]);
  const lead = dup.password && dup.password !== primary.password ? [{ password: dup.password, changedAt: dup.updatedAt || '' }] : [];
  const older = [...(primary.passwordHistory || []), ...(dup.passwordHistory || [])]
    .sort((a, b) => String(b.changedAt || '').localeCompare(String(a.changedAt || '')));
  return [...lead, ...older].filter((x) => !seen.has(x.password) && seen.add(x.password)).slice(0, APP.MAX_PASSWORD_HISTORY);
}

/**
 * Merge one duplicate entry into the primary entry without losing unique data.
 * Throws when the notes or files of both do not fit in one login, because saving would cut them off.
 */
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
  const files = new Map([...(primary.attachments || []), ...(dup.attachments || [])].map((f) => [`${f.name}\0${f.dataBase64}`, f]));
  const attachments = [...files.values()];
  if (sanitizeAttachments(attachments).length < attachments.length) {
    throw new ValidationError(`The attachments of both logins do not fit in one (${APP.MAX_ATTACHMENTS} files, 32 KB in total). Remove one first.`);
  }
  if (notes.length > MAX_NOTES) throw new ValidationError('The notes of both logins are too long for one. Shorten one first.');
  // The code settings belong to the secret, so they come from the same login as the secret.
  const code = primary.totpSecret ? primary : dup;
  return {
    ...primary,
    totpSecret: code.totpSecret || '',
    totpDigits: code.totpDigits,
    totpPeriod: code.totpPeriod,
    totpAlgorithm: code.totpAlgorithm,
    folder: primary.folder || dup.folder || '',
    isFavorite: !!(primary.isFavorite || dup.isFavorite),
    matchPatterns: [...new Set([...(primary.matchPatterns || []), ...(dup.matchPatterns || [])])],
    attachments,
    tags,
    notes,
    customFields,
    passwordHistory: mergeHistory(primary, dup),
  };
}

/** How many data rows a CSV file has, so the user can be told how many were skipped. */
export function countCsvRows(csv) {
  return parseCsv(csv).length;
}

/** Which importer fits this file? Decided by the file itself, from the header row of a CSV. */
export function sniffFormat(text) {
  if (/^\s*\{/.test(text)) return 'bitwarden';
  const header = String(text).trimStart().split(/\r?\n/, 1)[0].toLowerCase().replace(/\s+/g, ' ');
  if (header.includes('otpauth://') || header.includes('otpauth-migration://')) return 'otp';
  if (header.includes('site name') && header.includes('domain')) return 'okey';
  if (header.includes('grouping') && header.includes('extra')) return 'lastpass';
  if (header.includes('secretname') || header.includes('secreturl')) return 'zoho';
  if (header.includes('otpauth') && header.includes('title')) return '1password';
  if (header.includes('group') && header.includes('title') && header.includes('url')) return 'keepass';
  if (header.includes('title') && header.includes('url') && header.includes('username')) return '1password';
  // Last, because a password manager's CSV can have otpauth links in its rows.
  if (text.includes('otpauth://') && !header.includes('password')) return 'otp';
  return 'chrome';
}

const BITWARDEN = { LOGIN: 1, NOTE: 2, CARD: 3, IDENTITY: 4 };
/** The objects in a list from a file. Anything else in it, or no list at all, is left out. */
const asList = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
const asText = (v) => (typeof v === 'string' ? v : '');

// How Bitwarden compares an address with the page: 4 is a regular expression, 5 means never.
const BITWARDEN_MATCH = { REGEX: 4, NEVER: 5 };

/** All websites of a Bitwarden login: the first is its domain, the others become address patterns. `rest` has no place in OKey. */
function bitwardenSites(uris) {
  const all = asList(uris).filter((u) => asText(u.uri).trim() && u.match !== BITWARDEN_MATCH.NEVER);
  const isWeb = (u) => u.match !== BITWARDEN_MATCH.REGEX && (/^https?:\/\//i.test(u.uri) || !u.uri.includes('://'));
  const [domain = '', ...others] = new Set(all.filter(isWeb).map((u) => normalizeDomain(u.uri)).filter(Boolean));
  return {
    domain,
    matchPatterns: others.slice(0, MAX_PATTERNS).map((host) => `${host}/*`),
    rest: [...others.slice(MAX_PATTERNS), ...all.filter((u) => !isWeb(u)).map((u) => u.uri)],
  };
}

/** Bitwarden unencrypted JSON export. */
export function importBitwarden(jsonText) {
  let data;
  try {
    data = JSON.parse(jsonText);
  } catch {
    throw new Error('This file is damaged or is not a Bitwarden JSON export');
  }
  if (data?.encrypted) throw new Error('Encrypted Bitwarden exports are not supported. Export it as unencrypted JSON');
  return asList(data?.items)
    .map((it) => {
      /** @type {any} */
      const common = {
        siteName: asText(it.name),
        folder: asText(asList(data.folders).find((f) => f?.id && f.id === it.folderId)?.name),
        tags: tag('imported', 'bitwarden'),
        notes: asText(it.notes),
        isFavorite: !!it.favorite,
        customFields: asList(it.fields).map((f) => ({ label: asText(f.name), value: asText(f.value), hidden: f.type === 1 })),
      };
      if (it.type === BITWARDEN.NOTE) return { ...common, entryType: ENTRY_TYPES.NOTE };
      if (it.type === BITWARDEN.CARD) {
        const c = it.card || {};
        return { ...common, entryType: ENTRY_TYPES.CARD, card: {
          holder: asText(c.cardholderName), number: asText(c.number), expMonth: asText(c.expMonth), expYear: asText(c.expYear), cvv: asText(c.code),
        } };
      }
      if (it.type === BITWARDEN.IDENTITY) {
        const p = it.identity || {};
        const join = (sep, ...parts) => parts.map(asText).filter(Boolean).join(sep);
        return { ...common, entryType: ENTRY_TYPES.IDENTITY, identity: {
          fullName: join(' ', p.firstName, p.middleName, p.lastName), email: asText(p.email), phone: asText(p.phone),
          address: join(', ', p.address1, p.address2, p.address3), city: asText(p.city), postalCode: asText(p.postalCode), country: asText(p.country),
        } };
      }
      const login = it.login || {};
      const { domain, matchPatterns, rest } = bitwardenSites(login.uris);
      // Bitwarden stores an otpauth:// URI in totp when the account is not 6 digits / 30 s / SHA-1.
      return withTotp({
        ...common,
        domain,
        matchPatterns,
        notes: rest.length ? addNote(common.notes, `More addresses from Bitwarden: ${rest.join(', ')}`) : common.notes,
        username: asText(login.username),
        password: asText(login.password),
        passwordHistory: asList(it.passwordHistory).map((x) => ({ password: asText(x.password), changedAt: asText(x.lastUsedDate) })).filter((x) => x.password),
        entryType: ENTRY_TYPES.PASSWORD,
      }, login.totp);
    })
    .filter((e) => e.domain || e.siteName);
}

const otpItem = (p) => ({
  siteName: p.issuer || p.account || '',
  domain: p.issuer ? normalizeDomain(p.issuer) : '',
  username: p.account || '',
  totpSecret: p.secret,
  ...normalizeTotpParams(p),
  entryType: ENTRY_TYPES.TOTP,
  tags: tag('imported', 'authenticator'),
  notes: p.issuer ? `Issuer: ${p.issuer}` : '',
});

/**
 * All 2FA accounts in a text with otpauth:// links, Google Authenticator codes, or both.
 * Google shows a big export as several QR codes. `missing` names the ones not in the text yet (1, 2, ...).
 * @param {string} text
 * @returns {{ items: object[], skipped: number, broken: number, parts: number, missing: number[] }}
 */
export function readOtpLinks(text) {
  const found = new Map(); // by secret and account, so a code scanned twice counts once
  const seen = new Map(); // export id and part -> accounts OKey cannot use
  let broken = 0;
  let parts = 0;
  let exportId = null;
  const have = new Set();
  let counting = 0; // links that count up instead of using the clock
  const add = (p) => found.set(`${p.secret}|${p.issuer}|${p.account}`, otpItem(p));
  for (const link of new Set(String(text).match(/otpauth(?:-migration:\/\/offline|:\/\/[th]otp\/)[^\s"'<>]+/gi) || [])) {
    if (/^otpauth:\/\/hotp/i.test(link)) { counting++; continue; }
    try {
      if (/^otpauth:/i.test(link)) { add(parseOtpAuthUri(link)); continue; }
      const code = parseMigrationLink(link);
      code.accounts.forEach(add);
      seen.set(`${code.id}|${code.part}`, code.skipped);
      // Only the newest export is followed. The parts of an older one say nothing about it.
      if (exportId !== code.id) { exportId = code.id; have.clear(); }
      parts = code.parts;
      have.add(code.part + 1);
    } catch { broken++; }
  }
  return {
    items: [...found.values()],
    skipped: [...seen.values()].reduce((a, b) => a + b, counting),
    broken,
    parts,
    missing: Array.from({ length: Math.min(parts, 100) }, (_, i) => i + 1).filter((n) => !have.has(n)),
  };
}

const lower = (s) => String(s || '').trim().toLowerCase();
const plainSecret = (s) => String(s || '').replace(/[\s=-]/g, '').toUpperCase();

/** Is this login for the site a 2FA app calls `issuer`? Apps write "GitHub" where OKey has "github.com". */
function isIssuer(login, issuer) {
  if (lower(login.siteName) === lower(issuer)) return true;
  const want = extractDomain(issuer);
  const has = extractDomain(login.domain || '');
  if (!want || !has) return false;
  // A full address must be the same site. Only a plain name is compared with the first part of the address.
  return want.includes('.') ? want === has : want === has.split('.')[0];
}

/**
 * What to do with each 2FA account of an import:
 *   'join' its key goes into the one saved login with the same site and user name, so OKey can fill the code there
 *   'have' this key is saved already
 *   'new'  it becomes an entry of its own. Also when two logins fit, or the login has another key: OKey does not guess.
 * An entry of its own from an earlier import moves into the login (`replaces`).
 * @param {object[]} items from readOtpLinks
 * @param {object[]} entries every login in the vault
 * @returns {{ item: object, state: 'join'|'have'|'new', id?: string, updates?: object, replaces?: string[], into?: string }[]}
 */
export function planOtpImport(items, entries) {
  const live = entries.filter((e) => !e.isDeleted);
  const taken = new Set(); // logins that already get a key from this import
  return items.map((item) => {
    const same = live.filter((e) => e.totpSecret && plainSecret(e.totpSecret) === plainSecret(item.totpSecret));
    if (same.some((e) => e.entryType !== ENTRY_TYPES.TOTP)) return { item, state: 'have' };
    const fits = item.domain && item.username
      ? live.filter((e) => e.entryType === ENTRY_TYPES.PASSWORD && lower(e.username) === lower(item.username) && isIssuer(e, item.siteName))
      : [];
    const login = fits.length === 1 && !fits[0].totpSecret && !taken.has(fits[0].id) ? fits[0] : null;
    if (login) {
      try {
        let merged = { ...login, totpSecret: item.totpSecret, totpDigits: item.totpDigits, totpPeriod: item.totpPeriod, totpAlgorithm: item.totpAlgorithm };
        // What the user added to the separate entry stays. What the import wrote there does not.
        for (const e of same) {
          merged = mergeDuplicateEntries(merged, { ...e, notes: e.notes === item.notes ? '' : e.notes, tags: (e.tags || []).filter((x) => !item.tags.includes(x)) });
        }
        taken.add(login.id);
        return { item, state: 'join', id: login.id, updates: merged, replaces: same.map((e) => e.id), into: login.siteName };
      } catch { /* the notes or files do not fit in one login, so both stay */ }
    }
    if (same.length) return { item, state: 'have' };
    // The vault refuses a second entry with the same site and user name. Without the site the code is still saved.
    const clash = live.some((e) => lower(e.domain) === lower(item.domain) && lower(e.username) === lower(item.username));
    return { item: clash ? { ...item, domain: '' } : item, state: 'new' };
  });
}

export const importOtpAuthUris = (text) => readOtpLinks(text).items;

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
  if (!Number.isInteger(data.version) || data.version < 1) {
    throw new ValidationError('This backup file is damaged (invalid version)');
  }
  if (data.version > BACKUP_VERSION) {
    throw new ValidationError('This backup was made by a newer version of OKey. Update OKey and try again');
  }
  const damaged = (what) => new ValidationError(`This backup file is damaged (missing ${what})`);
  const readable = (v) => { try { return typeof v === 'string' && base64ToBytes(v).length > 0; } catch { return false; } };
  if (!readable(data.salt)) throw damaged('the salt');
  if (!readable(data.wrappedRecovery)) throw damaged('the recovery key part');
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
      [e.siteName, e.domain, e.username, e.password, exportTotp(e), e.notes, (e.tags || []).join('; '), e.entryType]
        .map((v, i) => csvCell(v, i !== 3 && i !== 4))
        .join(','),
    );
  return [headers.join(','), ...rows].join('\n');
}

/** Bare secret for default settings, otpauth:// URI otherwise, so digits/period/algorithm survive. */
function exportTotp(e) {
  if (!e.totpSecret) return null;
  if (!hasCustomTotp(e)) return e.totpSecret;
  return buildOtpAuthUri({
    secret: e.totpSecret, issuer: e.siteName || e.domain || 'OKey', account: e.username || 'account',
    digits: e.totpDigits, period: e.totpPeriod, algorithm: e.totpAlgorithm,
  });
}

/** What each file type has no place for. Checked per item, so the user hears only about what they really have. */
const LEFT_OUT = {
  bitwarden: {
    attachments: (e) => e.attachments?.length, tags: (e) => e.tags?.length, 'address patterns': (e) => e.matchPatterns?.length,
    'password history': (e) => e.passwordHistory?.length, nicknames: (e) => e.nickname, 'pinned state': (e) => e.isPinned,
  },
  csv: {
    attachments: (e) => e.attachments?.length, 'card details': (e) => e.card, 'identity details': (e) => e.identity,
    'custom fields': (e) => e.customFields?.length, folders: (e) => e.folder, favorites: (e) => e.isFavorite, 'address patterns': (e) => e.matchPatterns?.length,
    'password history': (e) => e.passwordHistory?.length, nicknames: (e) => e.nickname, 'pinned state': (e) => e.isPinned,
  },
};

/** @returns {{ items: number, what: string[] }} how many items lose something in this file, and what */
export function notExported(entries, kind) {
  const live = entries.filter((e) => !e.isDeleted);
  const parts = Object.entries(LEFT_OUT[kind]);
  return {
    items: live.filter((e) => parts.some(([, has]) => has(e))).length,
    what: parts.filter(([, has]) => live.some(has)).map(([name]) => name),
  };
}

/** The part of a Bitwarden item that depends on its type. */
function bitwardenBody(e) {
  if (e.entryType === ENTRY_TYPES.NOTE) return { type: BITWARDEN.NOTE, secureNote: { type: 0 } };
  if (e.entryType === ENTRY_TYPES.CARD) {
    const c = e.card || {};
    return { type: BITWARDEN.CARD, card: { cardholderName: c.holder || null, brand: null, number: c.number || null, expMonth: c.expMonth || null, expYear: c.expYear || null, code: c.cvv || null } };
  }
  if (e.entryType === ENTRY_TYPES.IDENTITY) {
    const p = e.identity || {};
    // OKey keeps one name field and one address field, so they go into the first of Bitwarden's.
    return { type: BITWARDEN.IDENTITY, identity: { firstName: p.fullName || null, email: p.email || null, phone: p.phone || null, address1: p.address || null, city: p.city || null, postalCode: p.postalCode || null, country: p.country || null } };
  }
  return { type: BITWARDEN.LOGIN, login: {
    uris: e.domain ? [{ match: null, uri: `https://${e.domain}` }] : [],
    username: e.username || null,
    password: e.password || null,
    totp: exportTotp(e),
  } };
}

/** Bitwarden-compatible plaintext JSON export. */
export function exportBitwardenJson(entries) {
  const names = [...new Set(entries.filter((e) => !e.isDeleted && e.folder).map((e) => e.folder))];
  const folders = names.map((name, i) => ({ id: `okey-folder-${i + 1}`, name }));
  const items = entries
    .filter((e) => !e.isDeleted)
    .map((e) => ({
      ...bitwardenBody(e),
      folderId: folders.find((f) => f.name === e.folder)?.id ?? null,
      name: e.siteName || e.domain || 'Untitled',
      notes: e.notes || null,
      favorite: !!e.isFavorite,
      // Bitwarden cards have no PIN, so it travels as a hidden field.
      fields: [...(e.card?.pin ? [{ label: 'PIN', value: e.card.pin, hidden: true }] : []), ...(e.customFields || [])]
        .map((f) => ({ name: f.label, value: f.value, type: f.hidden ? 1 : 0 })),
    }));
  return JSON.stringify({ encrypted: false, folders, items }, null, 2);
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
