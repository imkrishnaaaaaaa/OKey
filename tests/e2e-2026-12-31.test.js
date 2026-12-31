/** Bugs that the full test of the app found (tests/local/web-more.test.mjs has the ones that need a browser). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTotpInput } from '../src/core/totp.js';
import { otpFromQrText } from '../src/core/qr-scan.js';
import { importBitwarden } from '../src/core/import-export.js';
import { generateRecoveryMnemonic, normalizeMnemonic } from '../src/core/recovery.js';

const KEY = 'JBSWY3DPEHPK3PXP';

test('a counter-based 2FA link is refused, because its codes would always be wrong', () => {
  const link = `otpauth://hotp/x?secret=${KEY}&counter=1`;
  assert.throws(() => parseTotpInput(link), /change with the clock/);
  assert.throws(() => otpFromQrText(link));
  assert.equal(parseTotpInput(`otpauth://totp/x?secret=${KEY}`).secret, KEY);
  assert.equal(parseTotpInput(`OTPAUTH://TOTP/x?secret=${KEY}`).secret, KEY);
});

test('a 2FA link without a key says so', () => {
  assert.throws(() => parseTotpInput('otpauth://totp/x?secret='), /no key/);
});

test('an import keeps the password of a login whose 2FA link cannot be used', () => {
  const [e] = importBitwarden(JSON.stringify({ items: [{ type: 1, name: 'A', login: { username: 'u', password: 'p', totp: `otpauth://hotp/x?secret=${KEY}` } }] }));
  assert.deepEqual([e.password, e.totpSecret || ''], ['p', '']);
});

test('recovery words may have the numbers of a list, dots, commas and capitals', () => {
  const words = generateRecoveryMnemonic();
  const list = words.split(' ');
  for (const text of [list.map((w, i) => `${i + 1}. ${w}`).join('\n'), list.map((w, i) => `${i + 1}) ${w.toUpperCase()},`).join(' '), `  ${list.join(' \t ')}. `]) assert.equal(normalizeMnemonic(text), words);
});

test('PIN boxes: the late first focus does not pull the cursor back from someone who types already', async () => {
  const { installFakeDom } = await import('./helpers.js');
  installFakeDom();
  const frames = [];
  globalThis.requestAnimationFrame = /** @type {any} */ ((f) => { frames.push(f); });
  const { pinInput } = await import('../src/ui/kit.js');
  const pin = pinInput({ autoFocus: true });
  const focused = [];
  pin.cells.forEach((c, i) => { c.focus = () => { focused.push(i); Object.defineProperty(document, 'activeElement', { value: c, configurable: true, writable: true }); }; });
  pin.cells[2].focus();
  frames.forEach((f) => f());
  assert.deepEqual(focused, [2]);
  Object.defineProperty(document, 'activeElement', { value: null, configurable: true, writable: true });
  frames.forEach((f) => f());
  assert.deepEqual(focused, [2, 0], 'with the cursor elsewhere the first box gets it');
});
