/** Vault health and Diagnostics screens: loaded, slow, failed and empty, plus what the buttons do. */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom, MemoryStorage } from './helpers.js';

const dom = installFakeDom();
globalThis.requestAnimationFrame ??= (f) => f();

const { Vault } = await import('../src/core/vault.js');
const { DEFAULT_SETTINGS, STORAGE_KEYS } = await import('../src/core/constants.js');
const { analyzeVaultHealth } = await import('../src/core/vault-health.js');
const { mergeDuplicateEntries } = await import('../src/core/import-export.js');
const { ctx, attachCore, setView, resetIdle } = await import('../src/ui/app-core.js');
const { closeModal } = await import('../src/ui/kit.js');

const flush = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const app = () => dom.getElementById('app');
/** Wait until something is true. A fixed wait is too short on a busy computer. */
async function until(check, what) {
  for (const end = Date.now() + 5000; Date.now() < end; await flush(5)) if (check()) return;
  assert.fail(`never happened: ${what}`);
}
const texts = (n = app()) => n.findAll((x) => x.textContent).map((x) => x.textContent);
const shows = (text) => texts().some((x) => x.includes(text));
const button = (label, root = app()) => root.find((n) => n.tag === 'button' && n.textContent === label);
const realFetch = globalThis.fetch;

afterEach(() => { closeModal(); resetIdle.cancel(); globalThis.fetch = realFetch; });

async function open(view, entries = [], settings = {}) {
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  attachCore({ storage, vault });
  ctx.settings = { ...DEFAULT_SETTINGS, ...settings };
  ctx.user = null;
  ctx.cloudSync = null;
  await vault.setup('1234');
  for (const e of entries) await vault.addEntry(e);
  setView(view);
  await flush();
  return { storage, vault };
}
const login = (siteName, over = {}) => ({ siteName, domain: `${siteName.toLowerCase()}.com`, username: 'me', password: 'hV7#qkL2!pZ9wXe4', totpSecret: 'JBSWY3DPEHPK3PXP', ...over });
/** A breach service whose answers the test releases one by one. */
function slowFetch() {
  const waiting = [];
  globalThis.fetch = () => new Promise((resolve, reject) => waiting.push({ ok: (body = '') => resolve({ ok: true, text: async () => body }), fail: () => reject(new Error('network down')), status: (s) => resolve({ ok: false, status: s }) }));
  return waiting;
}

// ---- health: what counts as old ----

test('a password stays old when only the note was changed', async () => {
  const now = Date.parse('2026-12-24T00:00:00Z');
  const entry = { id: 'entry-0001', entryType: 'password', domain: 'a.com', password: 'hV7#qkL2!pZ9wXe4', totpSecret: 'X', createdAt: '2021-01-01T00:00:00Z', updatedAt: '2026-12-23T00:00:00Z', passwordHistory: [] };
  assert.equal(analyzeVaultHealth([entry], { now }).old.length, 1);
  const changed = { ...entry, passwordHistory: [{ password: 'before', changedAt: '2026-12-01T00:00:00Z' }] };
  assert.equal(analyzeVaultHealth([changed], { now }).old.length, 0, 'the password itself was changed this month');
});

test('a vault with only a note has no logins to check, and does not claim they passed', async () => {
  await open('health', [{ siteName: 'Wifi', entryType: 'note', notes: 'x' }]);
  assert.ok(shows('Nothing to check yet'));
  assert.ok(!shows('Looking good'));
});

// ---- health: duplicates ----

/** Two devices can each add the same login before they sync, so the vault really holds exact copies. */
async function withDuplicate(over = {}) {
  const first = await open('health', [login('Shop', { password: 'newest-Pass#99' })]);
  const other = new Vault(new MemoryStorage());
  await other.unlockWithDek(first.vault.exportDek());
  await other.addEntry(login('Shop', { password: 'older-Pass#11', ...over }));
  const [rec] = await other.exportRecords();
  await first.vault.mergeRemoteRecords([{ ...rec, updatedAt: '2026-01-01T00:00:00.000Z' }]);
  setView('settings'); setView('health');
  await flush();
  return first;
}

test('Merge works for two exact copies of one login and leaves one', async () => {
  const { vault } = await withDuplicate();
  assert.equal(vault.getEntries().length, 2);
  button('Merge').dispatch('click');
  await flush();
  dom.body.findAll((n) => n.tag === 'button' && n.textContent === 'Merge').at(-1).dispatch('click');
  await flush(60);
  const left = vault.getEntries();
  assert.equal(left.length, 1);
  assert.equal(left[0].password, 'newest-Pass#99');
  assert.equal(left[0].passwordHistory[0].password, 'older-Pass#11');
});

test('merging keeps the attachments, address patterns, history and 2FA settings of the copy that goes away', () => {
  const primary = { password: 'new', totpSecret: '', totpDigits: 6, totpPeriod: 30, totpAlgorithm: 'SHA-1', tags: [], notes: '', customFields: [], passwordHistory: [], attachments: [], matchPatterns: [], isFavorite: false, folder: '' };
  const dup = { ...primary, password: 'old', updatedAt: '2026-02-01', totpSecret: 'ABC', totpDigits: 8, totpPeriod: 60, totpAlgorithm: 'SHA-256', attachments: [{ name: 'a.txt', mime: 'text/plain', dataBase64: 'QQ==', size: 1 }], matchPatterns: ['x.com/*'], isFavorite: true, folder: 'Work', passwordHistory: [{ password: 'oldest', changedAt: '2025-01-01' }] };
  const m = mergeDuplicateEntries(primary, dup);
  assert.deepEqual([m.totpSecret, m.totpDigits, m.totpPeriod, m.totpAlgorithm], ['ABC', 8, 60, 'SHA-256']);
  assert.equal(m.attachments.length, 1);
  assert.deepEqual(m.matchPatterns, ['x.com/*']);
  assert.deepEqual([m.isFavorite, m.folder], [true, 'Work']);
  assert.deepEqual(m.passwordHistory.map((x) => x.password), ['old', 'oldest']);
});

test('merging refuses, instead of dropping a file, when the attachments do not fit in one login', () => {
  const file = (name) => ({ name, mime: 'text/plain', dataBase64: 'QQ==', size: 1 });
  assert.throws(() => mergeDuplicateEntries({ attachments: [file('1'), file('2')] }, { attachments: [file('3'), file('4')] }), /attachments/i);
  assert.throws(() => mergeDuplicateEntries({ notes: 'a'.repeat(15_000) }, { notes: 'b'.repeat(15_000) }), /notes/i);
});

// ---- breach check ----

test('breach check slow: it says it is checking, and a second click sends nothing more', async () => {
  const waiting = slowFetch();
  await open('health', [login('One')]);
  const btn = button('Turn on and check');
  btn.dispatch('click'); btn.dispatch('click');
  await until(() => waiting.length, 'the first request');
  await flush(); // time for a second request, which must not come
  assert.ok(shows('Checking hashes privately'));
  assert.equal(waiting.length, 1);
  waiting[0].ok();
  await until(() => shows('None found in known breaches'), 'the result');
});

test('breach check failed: it says so, and Retry runs it again', async () => {
  const waiting = slowFetch();
  await open('health', [login('One')], { breachCheckEnabled: true });
  button('Run check').dispatch('click');
  await until(() => waiting.length === 1, 'the first request');
  waiting[0].status(503);
  await until(() => shows('Breach check failed (HTTP 503)'), 'the error');
  assert.ok(!shows('None found'));
  button('Retry').dispatch('click');
  await until(() => waiting.length === 2, 'the second request');
  waiting[1].ok();
  await until(() => shows('None found in known breaches'), 'the result');
});

test('breach check that breaks off half way keeps the answers it already has', async () => {
  const waiting = slowFetch();
  await open('health', [login('One'), login('Two', { password: 'Another#Pass22xy' })], { breachCheckEnabled: true });
  button('Run check').dispatch('click');
  await until(() => waiting.length === 1, 'the first request');
  waiting[0].ok();
  await until(() => waiting.length === 2, 'the second request');
  waiting[1].fail();
  await until(() => button('Retry'), 'the Retry button');
  button('Retry').dispatch('click');
  await until(() => waiting.length === 3, 'the third request');
  waiting[2].ok();
  await until(() => shows('Checked 2 unique passwords'), 'the result');
  assert.equal(waiting.length, 3, 'only the missing one is asked again');
});

test('health: only 2FA is missing, so the screen says all clear and shows the tip last', async () => {
  await open('health', [login('One', { totpSecret: '' }), login('Two', { password: 'Another#Pass22xy' })]);
  assert.ok(shows('Looking good') && !shows('Needs attention') && !shows('issue'));
  assert.ok(!shows('and 2FA'), 'does not claim that every login has 2FA');
  assert.ok(shows('Could add 2FA') && shows('Optional'));
  assert.ok(app().find((n) => n.className === 'ok-health-row'), 'the row still opens the login');
});

test('health: every login has 2FA, so there is no tip', async () => {
  await open('health', [login('One')]);
  assert.ok(shows('Looking good') && !shows('Could add 2FA'));
});

// ---- diagnostics ----

test('diagnostics loaded: version, number of items and no secret or domain', async () => {
  await open('diagnostics', [login('Bank')], { diagnosticsEnabled: true });
  assert.ok(shows('2.3.0'));
  assert.ok(!texts().some((x) => /bank\.com|hV7#/.test(x)));
});

test('diagnostics slow: two paints at once do not show every row twice', async () => {
  const { storage } = await open('diagnostics', []);
  const realGet = storage.get.bind(storage);
  storage.get = async (k) => { await flush(20); return realGet(k); };
  button('Clear counters').dispatch('click');
  button('Clear counters').dispatch('click');
  await flush(200);
  assert.equal(texts().filter((x) => x === 'App version').length, 1);
});

test('diagnostics failed: storage that cannot be read gives a message, not an empty box', async () => {
  const { storage } = await open('settings', []);
  storage.get = async (k) => { if ([k].flat().includes(STORAGE_KEYS.DIAGNOSTICS_LOG)) throw new Error('disk error'); return {}; };
  setView('diagnostics');
  await flush();
  assert.ok(shows('Could not read the counters'));
});
