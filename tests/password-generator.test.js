import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wordlist } from '@scure/bip39/wordlists/english';
import { generatePassword, generatePassphrase } from '../src/core/password-generator.js';

test('passphrase with a number ends in one 4-digit group', () => {
  const parts = generatePassphrase({ words: 5, separator: '-', includeNumber: true }).split('-');
  assert.equal(parts.length, 6);
  assert.match(parts[5], /^\d{4}$/);
  const n = Number(parts[5]);
  assert.ok(n >= 1000 && n <= 9999);
});

test('passphrase words use the whole wordlist, not only the first 256', () => {
  const words = Array.from({ length: 40 }, () => generatePassphrase({ words: 5, separator: ' ' }).split(' ')).flat();
  for (const w of words) assert.ok(wordlist.includes(w));
  assert.ok(words.some((w) => wordlist.indexOf(w) >= 256));
});

test('generatePassword follows the length and keeps it between 1 and the maximum', async () => {
  const { PASSWORD_GEN } = await import('../src/core/constants.js');
  assert.equal(generatePassword({ length: 32 }).length, 32);
  assert.equal(generatePassword({ length: 0 }).length, 1);
  assert.equal(generatePassword({ length: 9999 }).length, PASSWORD_GEN.MAX_LENGTH);
});

test('generatePassword uses every class that is on, and only those', () => {
  for (let i = 0; i < 50; i++) {
    const p = generatePassword({ length: 12, lowercase: true, uppercase: true, numbers: true, symbols: false });
    assert.match(p, /[a-z]/); assert.match(p, /[A-Z]/); assert.match(p, /[0-9]/);
    assert.match(p, /^[A-Za-z0-9]+$/);
  }
  assert.match(generatePassword({ length: 16, lowercase: false, uppercase: false, numbers: true, symbols: false }), /^[0-9]{16}$/);
});

test('generatePassword with a length that is not a number uses the default, not an empty string', () => {
  assert.ok(generatePassword({ length: NaN }).length > 0);
  assert.ok(generatePassword({ length: undefined }).length > 0);
});
