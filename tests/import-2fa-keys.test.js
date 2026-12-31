/** 2FA keys and websites that other apps export in odd forms. Nothing may vanish without a word. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { importBitwarden, importLastPass, importOkeyCsv, importOnePasswordCsv, readOtpLinks } from '../src/core/import-export.js';
import { base32Decode, isValidTotpSecret, parseOtpAuthUri, parseTotpInput } from '../src/core/totp.js';
import { matchDomain } from '../src/core/domain-matcher.js';

const KEY = 'JBSWY3DPEHPK3PXP';
const bitwarden = (login, more = {}) => importBitwarden(JSON.stringify({ items: [{ type: 1, name: 'A', notes: 'mine', ...more, login: { username: 'u', password: 'p', ...login } }] }))[0];
const through = {
  Bitwarden: (totp) => bitwarden({ totp }),
  LastPass: (totp) => importLastPass(`url,username,password,totp,extra,name,grouping,fav\nhttps://a.com,u,p,${totp},mine,A,,0`)[0],
  'OKey CSV': (totp) => importOkeyCsv(`Site Name,Domain,Username,Password,TOTP Secret,Notes,Tags,Type\nA,a.com,u,p,${totp},mine,,password`)[0],
  '1Password': (totp) => importOnePasswordCsv(`Title,Url,Username,Password,OTPAuth,Notes\nA,a.com,u,p,${totp},mine`)[0],
};

for (const [name, read] of Object.entries(through)) test(`${name}: a key OKey can use is cleaned, one it cannot use goes to the notes`, () => {
  for (const good of [KEY, 'JBSW-Y3DP-EHPK-3PXP', 'jbsw y3dp ehpk 3pxp', `otpauth://totp/A:u?secret=${KEY}&digits=8`]) {
    const e = read(good);
    assert.deepEqual([e.totpSecret.toUpperCase(), e.lostTotp, e.notes], [KEY, undefined, 'mine'], good);
  }
  assert.equal(read(`otpauth://totp/A:u?secret=${KEY}&digits=8`).totpDigits, 8);
  for (const bad of ['steam://ABCDEFGH', 'notakey!', 'JBSWY3DP', `otpauth://hotp/A:u?secret=${KEY}&counter=1`]) {
    const e = read(bad);
    assert.deepEqual([e.totpSecret, e.lostTotp, e.password], ['', true, 'p'], bad);
    assert.ok(e.notes.startsWith('mine') && e.notes.includes(bad), `${bad} is kept in the notes`);
  }
  assert.deepEqual([read('').totpSecret, read('').lostTotp, read('').notes], ['', undefined, 'mine']);
});

test('a key with dashes works in the form, and one that was saved with dashes before works too', () => {
  assert.equal(parseTotpInput('JBSW-Y3DP-EHPK-3PXP').secret, KEY);
  assert.equal(isValidTotpSecret('JBSW-Y3DP-EHPK-3PXP'), true);
  assert.deepEqual(base32Decode('JBSW-Y3DP-EHPK-3PXP'), base32Decode(KEY));
});

test('a link that counts up is reported, not ignored', () => {
  const totp = `otpauth://totp/GitHub:me?secret=${KEY}`;
  const hotp = `otpauth://hotp/Bank:me?secret=${KEY}&counter=1`;
  const both = readOtpLinks(`${totp}\n${hotp}\n${hotp}`);
  assert.deepEqual([both.items.length, both.skipped, both.broken], [1, 1, 0]);
  assert.deepEqual([readOtpLinks(hotp).items.length, readOtpLinks(hotp).skipped], [0, 1]);
});

test('2FA links are read the same where the browser does not split them (Chrome before 130)', () => {
  const Real = globalThis.URL;
  const links = [`otpauth://totp/GitHub:me?secret=${KEY}&issuer=GitHub`, `otpauth://totp/My%20Bank:me%40x.com?secret=${KEY}&period=60`, `OTPAUTH://TOTP/solo?secret=${KEY}`];
  const want = links.map(parseOtpAuthUri);
  assert.deepEqual([want[0].issuer, want[0].account, want[1].issuer, want[1].account, want[1].period, want[2].account], ['GitHub', 'me', 'My Bank', 'me@x.com', 60, 'solo']);
  class OldUrl extends Real {
    get hostname() { return this.protocol === 'otpauth:' ? '' : super.hostname; }
    get pathname() { return this.protocol === 'otpauth:' ? `//${super.hostname}${super.pathname}` : super.pathname; }
  }
  globalThis.URL = /** @type {any} */ (OldUrl);
  try {
    assert.deepEqual(links.map(parseOtpAuthUri), want);
    assert.throws(() => parseOtpAuthUri(`otpauth://hotp/x?secret=${KEY}`), /change with the clock/);
  } finally { globalThis.URL = Real; }
});

test('Bitwarden: every website of a login is found, and old passwords come along', () => {
  const e = bitwarden({ uris: [{ uri: 'androidapp://com.a.app' }, { uri: 'https://www.a.com/login' }, { uri: 'https://b.com' }, { uri: 'https://a.com' }, { uri: 'c.org:8443/x' }, { uri: 'https://never.com', match: 5 }] },
    { passwordHistory: [{ password: 'older', lastUsedDate: '2025-01-01T00:00:00.000Z' }, { password: null }] });
  assert.equal(e.domain, 'a.com');
  assert.deepEqual(e.matchPatterns, ['b.com/*', 'c.org/*']);
  const saved = { ...e, id: 'x' };
  for (const url of ['https://a.com/', 'https://b.com/', 'https://b.com/login', 'https://c.org/']) assert.equal(matchDomain(url, [saved]).length, 1, url);
  for (const url of ['https://never.com/', 'https://b.com.evil.com/']) assert.equal(matchDomain(url, [saved]).length, 0, url);
  assert.deepEqual(e.passwordHistory, [{ password: 'older', changedAt: '2025-01-01T00:00:00.000Z' }]);
  const many = bitwarden({ uris: Array.from({ length: 30 }, (_, i) => ({ uri: `https://site${i}.com` })) });
  assert.equal(many.matchPatterns.length, 20);
  assert.match(many.notes, /site29\.com/, 'what does not fit is written in the notes');
});
