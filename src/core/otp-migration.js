/**
 * Google Authenticator's "Transfer accounts" code: one link with many 2FA accounts in it.
 *
 *   otpauth-migration://offline?data=<base64 of a protobuf message>
 *
 * Message: 1 = account (repeated), 3 = number of QR codes, 4 = which one this is, 5 = id of the export.
 * Account: 1 = secret, 2 = name, 3 = issuer, 4 = algorithm, 5 = digits, 6 = type.
 * It is read here by hand, on the device, because the message is small and a library would be large.
 */
import { ValidationError } from './errors.js';

const LINK = /^otpauth-migration:\/\//i;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const ALGORITHMS = { 0: 'SHA1', 1: 'SHA1', 2: 'SHA256', 3: 'SHA512' }; // 4 is MD5, which OKey cannot compute
const DIGITS = { 0: 6, 1: 6, 2: 8 };
const COUNTER_BASED = 1;

export const isMigrationLink = (text) => LINK.test(String(text || '').trim());

function base32(bytes) {
  let out = '';
  let value = 0;
  let bits = 0;
  for (const b of bytes) {
    value = ((value << 8) | b) & 0xfff;
    bits += 8;
    while (bits >= 5) { bits -= 5; out += BASE32[(value >>> bits) & 31]; }
  }
  return bits ? out + BASE32[(value << (5 - bits)) & 31] : out;
}

/** The fields of one protobuf message as [number, value] pairs. Throws when it ends too early. */
function fields(bytes) {
  const out = [];
  let at = 0;
  const varint = () => {
    let n = 0;
    for (let i = 0; i < 10; i++) {
      if (at >= bytes.length) throw new Error('cut off');
      const b = bytes[at++];
      n += (b & 127) * 2 ** (7 * i);
      if (b < 128) return n;
    }
    throw new Error('bad number');
  };
  const take = (n) => {
    if (at + n > bytes.length) throw new Error('cut off');
    at += n;
    return bytes.subarray(at - n, at);
  };
  while (at < bytes.length) {
    const key = varint();
    const kind = key % 8;
    if (kind === 0) out.push([Math.floor(key / 8), varint()]);
    else if (kind === 2) out.push([Math.floor(key / 8), take(varint())]);
    else if (kind === 1) take(8);
    else if (kind === 5) take(4);
    else throw new Error('unknown field');
  }
  return out;
}

function readAccount(bytes) {
  const f = Object.fromEntries(fields(bytes));
  const words = (v) => (v instanceof Uint8Array ? new TextDecoder().decode(v).trim() : '');
  let issuer = words(f[3]);
  let account = words(f[2]);
  const colon = account.indexOf(':');
  // Many accounts are named "GitHub:me", also when the issuer is given on its own.
  if (colon > 0 && (!issuer || account.slice(0, colon).trim().toLowerCase() === issuer.toLowerCase())) {
    issuer ||= account.slice(0, colon).trim();
    account = account.slice(colon + 1).trim();
  }
  const secret = f[1] instanceof Uint8Array ? base32(f[1]) : '';
  const usable = !!secret && f[6] !== COUNTER_BASED && !!ALGORITHMS[f[4] ?? 0] && !!DIGITS[f[5] ?? 0];
  return { usable, issuer, account, secret, period: 30, digits: DIGITS[f[5] ?? 0], algorithm: ALGORITHMS[f[4] ?? 0] };
}

/**
 * @param {string} link
 * @returns {{ accounts: object[], skipped: number, parts: number, part: number, id: number }} skipped: accounts
 *   that count up instead of using the clock, or use a method OKey does not have
 * @throws {ValidationError}
 */
export function parseMigrationLink(link) {
  try {
    const data = decodeURIComponent(String(link).trim().match(/[?&]data=([^&]*)/)[1]).replace(/ /g, '+').replace(/-/g, '+').replace(/_/g, '/');
    const all = fields(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)));
    const found = all.filter(([no, v]) => no === 1 && v instanceof Uint8Array).map(([, v]) => readAccount(v));
    if (!found.length) throw new Error('empty');
    const number = (no, fallback) => { const hit = all.find(([n]) => n === no); return typeof hit?.[1] === 'number' ? hit[1] : fallback; };
    const accounts = found.filter((a) => a.usable);
    return { accounts, skipped: found.length - accounts.length, parts: Math.max(1, number(3, 1)), part: number(4, 0), id: number(5, 0) };
  } catch {
    throw new ValidationError('This Google Authenticator code is not complete. Copy or scan it again');
  }
}

/** For a box that takes one account: the only account in the code. */
export function onlyAccount(link) {
  const { accounts } = parseMigrationLink(link);
  if (accounts.length === 1) return accounts[0];
  throw new ValidationError(accounts.length
    ? `This Google Authenticator code holds ${accounts.length} accounts. Add them in Settings > Import 2FA codes`
    : 'OKey cannot use the account in this Google Authenticator code');
}
