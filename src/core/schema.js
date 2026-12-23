/**
 * OKey — Core: Entry schema, normalization & validation
 *
 * Defines the canonical vault entry shape and guards the boundary where
 * untrusted input (forms, imports, sync payloads) becomes vault state.
 */

import { APP, ENTRY_TYPES } from './constants.js';
import { ValidationError } from './errors.js';
import { normalizeTotpParams } from './totp.js';

/**
 * @typedef {Object} VaultEntry
 * @property {string} id              UUID v4
 * @property {string} domain          normalized domain (cleartext metadata, searchable)
 * @property {string} siteName
 * @property {string} nickname
 * @property {string} entryType       'password' | 'totp' | 'note' | 'card' | 'identity'
 * @property {string} folder          folder name (cleartext metadata, searchable)
 * @property {string[]} tags
 * @property {string[]} matchPatterns glob URL patterns, e.g. "site.com/login/*"
 * @property {boolean} isFavorite
 * @property {boolean} isPinned
 * @property {number} displayOrder
 * @property {string} createdAt        ISO 8601
 * @property {string} updatedAt        ISO 8601
 * @property {string} updatedBy        device ID for same-millisecond tie-breaks
 * @property {string} lastUsedAt       ISO 8601
 * @property {number} version          monotonically increasing per edit (for sync)
 * @property {boolean} isDeleted       soft-delete tombstone
 * @property {string} username         SENSITIVE
 * @property {string} password         SENSITIVE
 * @property {Array<{password:string,changedAt:string}>} passwordHistory SENSITIVE
 * @property {string} totpSecret       SENSITIVE (Base32)
 * @property {number} totpDigits       6, 7 or 8 (default 6)
 * @property {number} totpPeriod       seconds per code (default 30)
 * @property {string} totpAlgorithm    'SHA-1' | 'SHA-256' | 'SHA-512' (default SHA-1)
 * @property {string} notes            SENSITIVE
 * @property {{holder:string,number:string,expMonth:string,expYear:string,cvv:string,pin:string}|null} card SENSITIVE
 * @property {{fullName:string,email:string,phone:string,address:string,city:string,postalCode:string,country:string}|null} identity SENSITIVE
 * @property {Array<{name:string,mime:string,dataBase64:string,size:number}>} attachments SENSITIVE
 * @property {Array<{label:string,value:string,hidden:boolean}>} customFields SENSITIVE
 * @property {number} schemaVersion
 */

const isString = (v) => typeof v === 'string';
const clampStr = (v, max) => (isString(v) ? v.slice(0, max) : '');

/**
 * Build a fully-formed entry from partial user/import data.
 * @param {Partial<VaultEntry>} data
 * @param {() => string} genId  id generator (injected; uses crypto)
 * @param {() => string} nowIso timestamp generator (injected)
 * @returns {VaultEntry}
 */
const VALID_ENTRY_TYPES = new Set(Object.values(ENTRY_TYPES));

export function createEntry(data, genId, nowIso) {
  const ts = nowIso();
  const entryType = VALID_ENTRY_TYPES.has(data.entryType) ? data.entryType : ENTRY_TYPES.PASSWORD;
  return {
    id: data.id || genId(),
    domain: clampStr(data.domain, 253).toLowerCase(),
    siteName: clampStr(data.siteName, 200),
    nickname: clampStr(data.nickname, 200),
    entryType,
    folder: clampStr(data.folder, 200),
    tags: sanitizeStringArray(data.tags, 30, 50),
    matchPatterns: sanitizeStringArray(data.matchPatterns, 20, 300),
    isFavorite: !!data.isFavorite,
    isPinned: !!data.isPinned,
    displayOrder: Number.isFinite(data.displayOrder) ? data.displayOrder : 0,
    createdAt: data.createdAt || ts,
    updatedAt: data.updatedAt || ts,
    updatedBy: clampStr(data.updatedBy, 100),
    lastUsedAt: data.lastUsedAt || ts,
    version: Number.isInteger(data.version) && data.version > 0 ? data.version : 1,
    isDeleted: !!data.isDeleted,
    username: clampStr(data.username, 1000),
    password: clampStr(data.password, 10000),
    passwordHistory: sanitizePasswordHistory(data.passwordHistory, APP.MAX_PASSWORD_HISTORY),
    totpSecret: clampStr(data.totpSecret, 1000).replace(/\s+/g, ''),
    ...normalizeTotpParams({ digits: data.totpDigits, period: data.totpPeriod, algorithm: data.totpAlgorithm }),
    notes: clampStr(data.notes, 20000),
    card: sanitizeCard(data.card),
    identity: sanitizeIdentity(data.identity),
    attachments: sanitizeAttachments(data.attachments),
    customFields: sanitizeCustomFields(data.customFields),
    schemaVersion: APP.ENTRY_SCHEMA_VERSION,
  };
}

/** @param {*} arr @param {number} maxItems @param {number} maxLen */
export function sanitizeStringArray(arr, maxItems, maxLen) {
  if (!Array.isArray(arr)) return [];
  return arr.filter(isString).map((s) => s.slice(0, maxLen).trim()).filter(Boolean).slice(0, maxItems);
}

export function sanitizePasswordHistory(history, maxItems = APP.MAX_PASSWORD_HISTORY) {
  if (!Array.isArray(history)) return [];
  return history
    .filter((h) => h && isString(h.password) && h.password.length > 0)
    .map((h) => ({ password: h.password.slice(0, 10000), changedAt: isString(h.changedAt) ? h.changedAt.slice(0, 64) : '' }))
    .slice(0, maxItems);
}

export function sanitizeCard(card) {
  if (!card || typeof card !== 'object') return null;
  const out = {
    holder: clampStr(card.holder, 120),
    number: clampStr(card.number, 32).replace(/[^\d\s-]/g, ''),
    expMonth: clampStr(card.expMonth, 2).replace(/\D/g, ''),
    expYear: clampStr(card.expYear, 4).replace(/\D/g, ''),
    cvv: clampStr(card.cvv, 4).replace(/\D/g, ''),
    pin: clampStr(card.pin, 12).replace(/\D/g, ''),
  };
  return Object.values(out).some(Boolean) ? out : null;
}

export function sanitizeIdentity(identity) {
  if (!identity || typeof identity !== 'object') return null;
  const out = {
    fullName: clampStr(identity.fullName, 160),
    email: clampStr(identity.email, 200),
    phone: clampStr(identity.phone, 40),
    address: clampStr(identity.address, 300),
    city: clampStr(identity.city, 100),
    postalCode: clampStr(identity.postalCode, 24),
    country: clampStr(identity.country, 80),
  };
  return Object.values(out).some(Boolean) ? out : null;
}

/** Exact decoded byte length of a base64 string, ignoring trailing `=` padding. */
export function base64DecodedBytes(b64) {
  const s = String(b64 || '');
  const pad = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((s.length * 3) / 4) - pad);
}

export function sanitizeAttachments(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  let totalBytes = 0;
  for (const a of list.slice(0, APP.MAX_ATTACHMENTS)) {
    if (!a || !isString(a.name) || !isString(a.dataBase64)) continue;
    const estBytes = base64DecodedBytes(a.dataBase64);
    if (totalBytes + estBytes > APP.MAX_ATTACHMENT_BYTES) continue;
    totalBytes += estBytes;
    out.push({
      name: clampStr(a.name, 120),
      mime: clampStr(a.mime, 80) || 'application/octet-stream',
      dataBase64: a.dataBase64,
      size: Number.isFinite(a.size) ? Math.max(0, Math.round(a.size)) : estBytes,
    });
  }
  return out;
}

/** @param {*} fields */
export function sanitizeCustomFields(fields) {
  if (!Array.isArray(fields)) return [];
  return fields
    .filter((f) => f && isString(f.label))
    .map((f) => ({ label: f.label.slice(0, 200), value: clampStr(f.value, 10000), hidden: !!f.hidden }))
    .slice(0, 50);
}

/**
 * Validate an entry before persistence. Throws ValidationError on failure.
 * @param {VaultEntry} entry
 */
export function validateEntry(entry) {
  if (!entry || typeof entry !== 'object') throw new ValidationError('Entry must be an object');
  if (!isString(entry.id) || entry.id.length < 8) throw new ValidationError('Entry id is invalid');
  // An entry must be identifiable by at least one of: domain, siteName, nickname.
  if (!entry.domain && !entry.siteName && !entry.nickname) {
    throw new ValidationError('Entry needs a domain, site name, or nickname');
  }
  if (entry.entryType === ENTRY_TYPES.TOTP && !entry.totpSecret) {
    throw new ValidationError('Authenticator entries require a TOTP secret');
  }
  if (entry.entryType === ENTRY_TYPES.PASSWORD && !entry.password && !entry.totpSecret) {
    throw new ValidationError('At least Password or TOTP field must be entered');
  }
  if (entry.entryType === ENTRY_TYPES.NOTE && !entry.notes && !entry.siteName && !entry.nickname) {
    throw new ValidationError('Secure notes require text or a title');
  }
  if (entry.entryType === ENTRY_TYPES.CARD && !entry.card?.number && !entry.siteName && !entry.nickname) {
    throw new ValidationError('Card entries require a card number or title');
  }
  if (entry.entryType === ENTRY_TYPES.IDENTITY && !entry.identity?.fullName && !entry.identity?.email && !entry.siteName) {
    throw new ValidationError('Identity entries require a name, email, or title');
  }
  return true;
}

