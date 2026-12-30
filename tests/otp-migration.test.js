import { test } from 'node:test';
import assert from 'node:assert/strict';
import { importOtpAuthUris, readOtpLinks, sniffFormat } from '../src/core/import-export.js';
import { generateTOTP, parseTotpInput, totpOptions } from '../src/core/totp.js';
import { otpFromQrText } from '../src/core/qr-scan.js';

// Three accounts, made by another program (the example of github.com/dim13/otpauth), not by our own code.
const THREE = 'otpauth-migration://offline?data=CjEKCkhlbGxvId6tvu8SGFRlc3QxOnRlc3QxQGV4YW1wbGUxLmNvbRoFVGVzdDEgASgBMAIKMQoKSGVsbG8h3q2%2B8BIYVGVzdDI6dGVzdDJAZXhhbXBsZTIuY29tGgVUZXN0MiABKAEwAgoxCgpIZWxsbyHerb7xEhhUZXN0Mzp0ZXN0M0BleGFtcGxlMy5jb20aBVRlc3QzIAEoATACEAEYASAAKI3orYEE';

const bytes = (no, b) => [no << 3 | 2, b.length, ...b];
const text = (no, s) => bytes(no, [...Buffer.from(s)]);
const account = ({ secret = 'Hello!1234', name = 'me', issuer = 'Site', algorithm = 1, digits = 1, type = 2 } = {}) =>
  bytes(1, [...text(1, secret), ...text(2, name), ...text(3, issuer), 4 << 3, algorithm, 5 << 3, digits, 6 << 3, type]);
/** A Google Authenticator code. `part` of `of` codes. */
export const migration = (accounts, { part = 0, of = 1, id = 7 } = {}) =>
  `otpauth-migration://offline?data=${encodeURIComponent(Buffer.from([...accounts.flatMap(account), 2 << 3, 1, 3 << 3, of, 4 << 3, part, 5 << 3, id]).toString('base64'))}`;

test('all accounts of a Google Authenticator code are read, with their names', () => {
  const items = importOtpAuthUris(THREE);
  assert.deepEqual(items.map((i) => [i.siteName, i.username, i.totpSecret]), [
    ['Test1', 'test1@example1.com', 'JBSWY3DPEHPK3PXP'],
    ['Test2', 'test2@example2.com', 'JBSWY3DPEHPK3PXQ'],
    ['Test3', 'test3@example3.com', 'JBSWY3DPEHPK3PXR'],
  ]);
  assert.equal(sniffFormat(THREE), 'otp');
});

test('8 digits and SHA-256 survive, and give the same code as an ordinary link', async () => {
  const [item] = importOtpAuthUris(migration([{ digits: 2, algorithm: 2 }]));
  const [same] = importOtpAuthUris(`otpauth://totp/Site:me?secret=${item.totpSecret}&issuer=Site&digits=8&algorithm=SHA256`);
  const at = { timestamp: 1_700_000_000_000 };
  const code = (i) => generateTOTP(i.totpSecret, { ...totpOptions(i), ...at }).then((r) => r.code);
  assert.equal(await code(item), await code(same));
  assert.match(await code(item), /^\d{8}$/);
});

test('it says which QR codes are still missing, and a code scanned twice counts once', () => {
  const one = migration([{ name: 'a', secret: 'aaaaaaaaaa' }], { part: 0, of: 3 });
  const three = migration([{ name: 'c', secret: 'cccccccccc' }], { part: 2, of: 3 });
  const read = readOtpLinks([one, one, three].join('\n'));
  assert.equal(read.items.length, 2);
  assert.deepEqual(read.missing, [2]);
  assert.equal(read.parts, 3);
  assert.deepEqual(readOtpLinks(THREE).missing, []);
});

test('counter based accounts and unknown algorithms are counted as skipped, not imported with a wrong code', () => {
  const read = readOtpLinks(migration([{ type: 1, name: 'hotp' }, { algorithm: 4, name: 'md5' }, { name: 'fine' }]));
  assert.deepEqual(read.items.map((i) => i.username), ['fine']);
  assert.equal(read.skipped, 2);
});

test('a code that was cut off or is not one says so and never crashes', () => {
  for (const bad of [THREE.slice(0, 90), 'otpauth-migration://offline?data=', 'otpauth-migration://offline?data=%%%', 'otpauth-migration://offline?data=AAAA', 'otpauth-migration://offline?data=CjEKCg==']) {
    const read = readOtpLinks(bad);
    assert.equal(read.items.length, 0, bad);
    assert.equal(read.broken, 1, bad);
    assert.throws(() => parseTotpInput(bad), /Google Authenticator/, bad);
  }
  assert.deepEqual(readOtpLinks('hello'), { items: [], skipped: 0, broken: 0, parts: 0, missing: [] });
});

test('in the 2FA box of one login, a code with one account works and one with several points to the import', () => {
  const one = migration([{ name: 'only' }]);
  assert.equal(parseTotpInput(one).secret, importOtpAuthUris(one)[0].totpSecret);
  assert.throws(() => parseTotpInput(THREE), /3 accounts.*Settings/);
  assert.equal(otpFromQrText(one).account, 'only');
  assert.match(otpFromQrText(one).rawUri, /^otpauth:\/\/totp\//);
  assert.throws(() => otpFromQrText(THREE), /3 accounts.*Settings/);
});
