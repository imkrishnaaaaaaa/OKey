import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ENTRY_TYPES, APP } from '../src/core/constants.js';
import { createEntry, validateEntry } from '../src/core/schema.js';
import { analyzeVaultHealth } from '../src/core/vault-health.js';
import { Vault } from '../src/core/vault.js';
import { MemoryStorage } from './helpers.js';

let seq = 0;
const genId = () => `id-0000000${++seq}`;
const nowIso = () => '2026-12-21T00:00:00.000Z';

test('schema supports note, card, identity, and capped attachments', () => {
  const note = createEntry({ entryType: ENTRY_TYPES.NOTE, siteName: 'WiFi backup', notes: 'Code 1234' }, genId, nowIso);
  assert.equal(note.entryType, 'note');
  assert.equal(validateEntry(note), true);

  const card = createEntry({
    entryType: ENTRY_TYPES.CARD,
    siteName: 'Visa',
    card: { holder: 'Krishna', number: '4111 1111 1111 1234', expMonth: '08', expYear: '2029', cvv: '999' },
  }, genId, nowIso);
  assert.equal(card.entryType, 'card');
  assert.equal(card.card.expYear, '2029');
  assert.equal(validateEntry(card), true);

  const identity = createEntry({
    entryType: ENTRY_TYPES.IDENTITY,
    siteName: 'Home',
    identity: { fullName: 'Krishna', email: 'k@example.com' },
  }, genId, nowIso);
  assert.equal(identity.entryType, 'identity');
  assert.equal(validateEntry(identity), true);

  // Oversized attachment is dropped while small attachment is kept.
  const tiny = btoa('hello');
  const huge = 'A'.repeat(APP.MAX_ATTACHMENT_BYTES * 2);
  const withAtt = createEntry({
    entryType: ENTRY_TYPES.NOTE,
    siteName: 'Files',
    notes: 'x',
    attachments: [
      { name: 'small.txt', mime: 'text/plain', dataBase64: tiny },
      { name: 'huge.bin', mime: 'application/octet-stream', dataBase64: huge },
    ],
  }, genId, nowIso);
  assert.equal(withAtt.attachments.length, 1);
  assert.equal(withAtt.attachments[0].name, 'small.txt');
});

test('vault health skips note, card, and identity entries', () => {
  const items = [
    createEntry({ entryType: ENTRY_TYPES.NOTE, siteName: 'Note', notes: 'hello' }, genId, nowIso),
    createEntry({ entryType: ENTRY_TYPES.CARD, siteName: 'Card', card: { number: '4111 1111 1111 1111' } }, genId, nowIso),
    createEntry({ entryType: ENTRY_TYPES.IDENTITY, siteName: 'Me', identity: { fullName: 'A' } }, genId, nowIso),
  ];
  const h = analyzeVaultHealth(items);
  assert.equal(h.issueCount, 0);
  assert.equal(h.score, 100);
});

test('card and identity survive vault lock/unlock encryption and wipe on delete', async () => {
  const store = new MemoryStorage();
  const vault = new Vault(store);
  await vault.setup('1234', { fastTestKdf: true });
  const card = await vault.addEntry({
    entryType: ENTRY_TYPES.CARD,
    siteName: 'Debit',
    card: { holder: 'K', number: '4000 0000 0000 0002', cvv: '123' },
  });
  vault.lock();
  await vault.unlock('1234');
  const loaded = vault.getEntry(card.id);
  assert.equal(loaded.card.number, '4000 0000 0000 0002');
  assert.equal(loaded.card.cvv, '123');
  await vault.deleteEntry(card.id);
  assert.equal(vault.getEntry(card.id), null);
});
