import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGeneratedDrafts } from '../src/extension/lib/generated-draft.js';

function fakeSessionStorage() {
  const data = {};
  return {
    data,
    async get(k) { return k === null ? { ...data } : { [k]: data[k] }; },
    async set(items) { Object.assign(data, items); },
    async remove(keys) { for (const k of [].concat(keys)) delete data[k]; },
  };
}

function setup() {
  let clock = 1_000_000;
  const storage = fakeSessionStorage();
  const drafts = createGeneratedDrafts(storage, { now: () => clock });
  return { storage, drafts, advance: (ms) => { clock += ms; } };
}

const DRAFT = { hostname: 'shop.example', title: 'Shop', username: 'me@x.com', password: 'S3cret-generated' };

test('a draft is kept per tab and offered back with the site it came from', async () => {
  const { drafts } = setup();
  await drafts.set(5, DRAFT);
  const d = await drafts.get(5);
  assert.equal(d.hostname, 'shop.example');
  assert.equal(d.password, 'S3cret-generated');
  assert.equal(await drafts.get(6), null, 'another tab sees nothing');
});

test('the offer is made at most twice, then it stops', async () => {
  const { drafts } = setup();
  await drafts.set(5, DRAFT);
  assert.equal((await drafts.offer(5)).hostname, 'shop.example');
  assert.equal((await drafts.offer(5)).hostname, 'shop.example');
  assert.equal(await drafts.offer(5), null);
});

test('the offer never carries the password', async () => {
  const { drafts } = setup();
  await drafts.set(5, DRAFT);
  assert.equal('password' in (await drafts.offer(5)), false);
});

test('a draft ends after 10 minutes and the password is dropped from storage', async () => {
  const { drafts, storage, advance } = setup();
  await drafts.set(5, DRAFT);
  advance(10 * 60_000);
  assert.equal(await drafts.get(5), null);
  assert.equal(JSON.stringify(storage.data).includes('S3cret'), false);
});

test('a newer generated password replaces the older one in the same tab', async () => {
  const { drafts } = setup();
  await drafts.set(5, DRAFT);
  await drafts.set(5, { ...DRAFT, password: 'second-one' });
  assert.equal((await drafts.get(5)).password, 'second-one');
});

test('clear and clearAll remove the password', async () => {
  const { drafts, storage } = setup();
  await drafts.set(5, DRAFT);
  await drafts.set(6, DRAFT);
  await drafts.clear(5);
  assert.equal(await drafts.get(5), null);
  await drafts.clearAll();
  assert.equal(JSON.stringify(storage.data).includes('S3cret'), false);
});

test('a draft without a site is refused', async () => {
  const { drafts } = setup();
  await assert.rejects(() => drafts.set(5, { ...DRAFT, hostname: '' }));
  await assert.rejects(() => drafts.set(5, { ...DRAFT, password: '' }));
});

// Source rules: the page-facing wiring must keep these guards.
import { readFileSync } from 'node:fs';
const worker = readFileSync(new URL('../src/extension/background/service-worker.js', import.meta.url), 'utf8');
const content = readFileSync(new URL('../src/extension/content/content.js', import.meta.url), 'utf8');

test('draft messages are content-script only and refuse extension pages', () => {
  for (const type of ['REMEMBER_GENERATED', 'GET_GENERATED_OFFER', 'SAVE_GENERATED', 'DISMISS_GENERATED']) {
    assert.match(worker, new RegExp(`CONTENT_ONLY_TYPES = new Set\\([\\s\\S]*MSG\\.${type}`), type);
    assert.match(worker, new RegExp(`case MSG\\.${type}:`), type);
  }
  assert.match(worker, /case MSG\.DISMISS_GENERATED:\s*\n\s*\/\/[^\n]*\n\s*if \(isExtensionPageSender/);
});

test('the save button works only for a real click and the offer never sends a password', () => {
  assert.match(content, /e\.isTrusted\) handler\(\)/);
  assert.equal(/GET_GENERATED_OFFER[\s\S]{0,200}password/.test(content), false);
});

test('the lock clears drafts and a closed tab clears its draft', () => {
  const session = readFileSync(new URL('../src/extension/lib/session.js', import.meta.url), 'utf8');
  assert.match(session, /createGeneratedDrafts\(chrome\.storage\.session\)\.clearAll\(\)/);
  assert.match(worker, /onRemoved[\s\S]{0,120}generatedDrafts\.clear\(tabId\)/);
});
