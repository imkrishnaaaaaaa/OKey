/**
 * OKey — Core: Password & passphrase generation + strength analysis
 *
 * Uniform, bias-free random selection via rejection sampling over
 * crypto.getRandomValues. Passphrases use the audited BIP-39 English wordlist
 * (2048 words → 11 bits/word) for high, easy-to-compute entropy.
 */

import { PASSWORD_GEN } from './constants.js';
import { wordlist } from '@scure/bip39/wordlists/english';

const LOWER = 'abcdefghijklmnopqrstuvwxyz';
const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const DIGITS = '0123456789';

/** Uniform random integer in [0, max) without modulo bias. */
function randIntBelow(max) {
  if (max <= 0 || max > 2 ** 32) throw new RangeError('max must be in 1..2^32');
  // 32-bit draws: a single byte cannot cover max > 256 (the wordlist is 2048).
  const limit = Math.floor(2 ** 32 / max) * max;
  for (;;) {
    const n = globalThis.crypto.getRandomValues(new Uint32Array(1))[0];
    if (n < limit) return n % max;
  }
}

/** Pick a uniform random character from a charset string. */
function pick(charset) {
  return charset[randIntBelow(charset.length)];
}

/** Fisher–Yates shuffle (in place), crypto-random. */
function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randIntBelow(i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Generate a random password.
 * Guarantees at least one character from each enabled class (when length allows).
 * @param {Object} [options]
 * @param {number} [options.length]
 * @param {boolean} [options.uppercase]
 * @param {boolean} [options.lowercase]
 * @param {boolean} [options.numbers]
 * @param {boolean} [options.symbols]
 * @param {string} [options.symbolSet]
 * @returns {string}
 */
export function generatePassword(options = {}) {
  const wanted = Number.isFinite(options.length) ? options.length : PASSWORD_GEN.DEFAULT_LENGTH;
  const length = Math.min(Math.max(wanted, 1), PASSWORD_GEN.MAX_LENGTH);
  const uppercase = options.uppercase ?? PASSWORD_GEN.DEFAULT_UPPERCASE;
  const lowercase = options.lowercase ?? PASSWORD_GEN.DEFAULT_LOWERCASE;
  const numbers = options.numbers ?? PASSWORD_GEN.DEFAULT_NUMBERS;
  const symbols = options.symbols ?? PASSWORD_GEN.DEFAULT_SYMBOLS;
  const symbolSet = options.symbolSet || PASSWORD_GEN.SYMBOL_SET;

  const classes = [];
  if (lowercase) classes.push(LOWER);
  if (uppercase) classes.push(UPPER);
  if (numbers) classes.push(DIGITS);
  if (symbols) classes.push(symbolSet);
  if (classes.length === 0) classes.push(LOWER + UPPER + DIGITS);

  const charset = classes.join('');
  const chars = [];
  // One guaranteed char per class (up to length).
  for (let i = 0; i < classes.length && i < length; i++) chars.push(pick(classes[i]));
  // Fill the rest from the full charset.
  for (let i = chars.length; i < length; i++) chars.push(pick(charset));
  return shuffle(chars).join('');
}

/**
 * Generate a passphrase from the BIP-39 wordlist.
 * @param {Object} [options]
 * @param {number} [options.words]
 * @param {string} [options.separator]
 * @param {boolean} [options.capitalize]
 * @param {boolean} [options.includeNumber] append a random digit group for sites requiring digits
 * @returns {string}
 */
export function generatePassphrase(options = {}) {
  const words = Math.max(options.words ?? PASSWORD_GEN.PASSPHRASE_DEFAULT_WORDS, 1);
  const separator = options.separator ?? PASSWORD_GEN.PASSPHRASE_SEPARATOR;
  const capitalize = !!options.capitalize;
  const out = [];
  for (let i = 0; i < words; i++) {
    let w = wordlist[randIntBelow(wordlist.length)];
    if (capitalize) w = w[0].toUpperCase() + w.slice(1);
    out.push(w);
  }
  let phrase = out.join(separator);
  if (options.includeNumber) phrase += separator + (randIntBelow(9000) + 1000);
  return phrase;
}

/**
 * Estimate password entropy (bits) from observed character classes.
 * @param {string} password
 * @returns {number}
 */
export function passwordEntropyBits(password) {
  if (!password) return 0;
  let pool = 0;
  if (/[a-z]/.test(password)) pool += 26;
  if (/[A-Z]/.test(password)) pool += 26;
  if (/[0-9]/.test(password)) pool += 10;
  if (/[^a-zA-Z0-9]/.test(password)) pool += 33;
  if (pool === 0) return 0;
  return Math.round(password.length * Math.log2(pool));
}

/** Passphrase entropy = words × log2(wordlist size). */
export function passphraseEntropyBits(wordCount, listSize = wordlist.length) {
  return Math.round(wordCount * Math.log2(listSize));
}

/**
 * Strength level 1..4 and label from entropy bits.
 * @param {number} bits
 * @returns {{ level:number, label:string }}
 */
export function strengthFromEntropy(bits) {
  let level;
  if (bits < 36) level = 1;
  else if (bits < 60) level = 2;
  else if (bits < 80) level = 3;
  else level = 4;
  return { level, label: ['', 'Weak', 'Fair', 'Strong', 'Very strong'][level] };
}

// Not a full dictionary. These are the starts that guessing programs try first.
const COMMON = ['password', 'passwort', 'welcome', 'iloveyou', 'letmein', 'admin', 'login', 'monkey', 'dragon', 'football', 'cricket',
  'sunshine', 'princess', 'superman', 'batman', 'master', 'secret', 'hello', 'google', 'facebook', 'samsung', 'changeme'];
const KEY_ROWS = ['abcdefghijklmnopqrstuvwxyz', '01234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm', 'azertyuiop', 'qwertzuiop']
  .flatMap((row) => [row, [...row].reverse().join('')]);
const LEET = { 0: 'o', 1: 'l', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '!': 'i' };

/**
 * How many characters are left when everything easy to guess counts as one: a common word (also with
 * digits for letters), a repeat such as aaaa or abcabcabc, and a row such as 1234 or qwerty, also backwards.
 */
function hardCharacters(password) {
  let rest = password.toLowerCase();
  let plain = rest.replace(/[013457@$!]/g, (c) => LEET[c]);
  for (const word of COMMON) {
    let idx = plain.indexOf(word);
    while (idx !== -1) {
      rest = `${rest.slice(0, idx)}*${rest.slice(idx + word.length)}`;
      plain = `${plain.slice(0, idx)}*${plain.slice(idx + word.length)}`;
      idx = plain.indexOf(word);
    }
  }
  rest = rest.replace(/(.{3,}?)\1+/g, '$1').replace(/(.{1,2}?)\1{2,}/g, '$1');
  let count = 0;
  for (let i = 0; i < rest.length; count++) {
    let run = 1;
    while (i + run < rest.length && KEY_ROWS.some((row) => row.includes(rest.slice(i, i + run + 1)))) run++;
    i += run >= 4 ? run : 1;
  }
  return count;
}

/** Analyze an arbitrary password string. */
export function analyzePassword(password) {
  const entropy = password ? Math.round((passwordEntropyBits(password) * hardCharacters(password)) / password.length) : 0;
  return { entropy, ...strengthFromEntropy(entropy) };
}
