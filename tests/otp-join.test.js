/** Imported 2FA codes go into the saved login they belong to. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStorage } from './helpers.js';
import { Vault } from '../src/core/vault.js';
import { planOtpImport, readOtpLinks } from '../src/core/import-export.js';

const KEY = 'JBSWY3DPEHPK3PXP';
const OTHER = 'GEZDGNBVGY3TQOJQ';
const link = (issuer, account, secret = KEY, more = '') => `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}${more}`;
const login = (siteName, domain, username, more = {}) => ({ siteName, domain, username, password: `pw-${siteName}`, entryType: 'password', ...more });

async function vaultWith(...logins) {
  const vault = new Vault(new MemoryStorage());
  await vault.setup('4242');
  const { failed } = await vault.addEntries(logins);
  assert.deepEqual(failed, []);
  return vault;
}
/** The same steps as the import screen. */
async function importInto(vault, ...links) {
  const plan = planOtpImport(readOtpLinks(links.join('\n')).items, vault.getEntries());
  const result = await vault.addEntries(plan.filter((p) => p.state === 'new').map((p) => p.item), plan.filter((p) => p.state === 'join'));
  return { states: plan.map((p) => p.state), ...result };
}
const live = (vault) => vault.getEntries().map((e) => [e.siteName, e.entryType, e.totpSecret]).sort();

test('"GitHub" joins the login for github.com, and nothing else in that login changes', async () => {
  const vault = await vaultWith(login('Work code', 'github.com', 'Me@x.com', { notes: 'mine', tags: ['work'], isFavorite: true }));
  const [old] = vault.getEntries();
  const r = await importInto(vault, link('GitHub', 'me@x.com', KEY, '&digits=8&period=60'));
  assert.deepEqual([r.states, r.added, r.changed, r.failed], [['join'], 0, 1, []]);
  const [now] = vault.getEntries();
  assert.equal(vault.getEntries().length, 1);
  const { totpSecret, totpDigits, totpPeriod, version, updatedAt, ...rest } = now;
  assert.deepEqual([totpSecret, totpDigits, totpPeriod], [KEY, 8, 60]);
  assert.equal(version, old.version + 1, 'the other devices must see a newer version');
  for (const [k, v] of Object.entries(rest)) if (k !== 'updatedBy') assert.deepEqual(v, old[k], k);
});

test('a full address as the issuer joins too, where the import refused it before', async () => {
  const vault = await vaultWith(login('LeetCode', 'leetcode.com', 'me'));
  const r = await importInto(vault, link('leetcode.com', 'me'));
  assert.deepEqual([r.states, r.failed], [['join'], []]);
});

test('no guess: another user, another site, a look-alike address, or two logins that fit', async () => {
  const vault = await vaultWith(
    login('GitHub', 'github.com', 'someone-else'),
    login('Shop', 'github.evil.com', 'me'),
    login('Bank A', 'accounts.bank.com', 'me'), login('Bank B', 'bank.com', 'me'),
    login('Fake', 'leetcode.xyz', 'me'),
  );
  const before = vault.getEntries().filter((e) => e.totpSecret).length;
  const r = await importInto(vault, link('GitHub', 'me', KEY), link('Bank', 'me', OTHER), link('leetcode.com', 'me', 'MFRGGZDFMZTWQ2LK'));
  assert.deepEqual([before, r.states, r.failed], [0, ['new', 'new', 'new'], []]);
  assert.equal(vault.getEntries({ type: 'password' }).some((e) => e.totpSecret), false);
  assert.equal(vault.getEntries({ type: 'totp' }).length, 3);
});

test('a key that is there is never replaced, and the new one is still saved', async () => {
  const vault = await vaultWith(login('LeetCode', 'leetcode.com', 'me', { totpSecret: OTHER }));
  const r = await importInto(vault, link('leetcode.com', 'me', KEY));
  assert.deepEqual([r.states, r.failed], [['new'], []]);
  assert.equal(vault.getEntries({ type: 'password' })[0].totpSecret, OTHER);
  assert.equal(vault.getEntries({ type: 'totp' })[0].totpSecret, KEY);
});

test('the same key twice adds nothing, also when it was typed with spaces', async () => {
  const vault = await vaultWith(login('GitHub', 'github.com', 'me', { totpSecret: 'jbsw y3dp ehpk 3pxp' }));
  const r = await importInto(vault, link('GitHub', 'me'));
  assert.deepEqual([r.states, r.added, vault.getEntries().length], [['have'], 0, 1]);
});

test('an entry of an earlier import moves into the login, with what the user added to it', async () => {
  const vault = await vaultWith(login('GitHub', 'github.com', 'me'));
  await vault.addEntries(readOtpLinks(link('GitHub', 'me')).items); // the old import
  const extra = vault.getEntries({ type: 'totp' })[0];
  await vault.updateEntry(extra.id, { notes: 'backup codes are in the safe' });
  const r = await importInto(vault, link('GitHub', 'me'));
  assert.deepEqual(r.states, ['join']);
  assert.deepEqual(live(vault), [['GitHub', 'password', KEY]]);
  const [e] = vault.getEntries();
  assert.match(e.notes, /in the safe/);
  assert.deepEqual(e.tags, [], 'no import tags in the login');
  assert.deepEqual((await importInto(vault, link('GitHub', 'me'))).states, ['have'], 'a third import changes nothing');
});

test('two codes for one login: the first joins and the second stays on its own', async () => {
  const vault = await vaultWith(login('GitHub', 'github.com', 'me'));
  const r = await importInto(vault, link('GitHub', 'me', KEY), link('GitHub', 'me', OTHER));
  assert.deepEqual([r.states, r.failed], [['join', 'new'], []]);
  assert.equal(vault.getEntries().filter((e) => e.totpSecret).length, 2);
});

test('when the save fails, the logins are as they were', async () => {
  const vault = await vaultWith(login('GitHub', 'github.com', 'me'));
  await vault.addEntries(readOtpLinks(link('GitHub', 'me')).items);
  const before = live(vault);
  const set = vault.storage.set;
  vault.storage.set = async () => { throw new Error('Disk is full'); };
  await assert.rejects(importInto(vault, link('GitHub', 'me'), link('New', 'x', OTHER)), /Disk is full/);
  vault.storage.set = set;
  assert.deepEqual(live(vault), before);
});
