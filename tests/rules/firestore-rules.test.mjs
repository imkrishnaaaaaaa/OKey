// Runs only against the Firestore emulator: npm run test:rules
// It drives the app's own CloudStore, so the REST shape and the rules are checked together.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CloudStore } from '../../src/core/cloud.js';

const HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
const PID = 'demo-okey';

// The emulator accepts unsigned tokens. Real Firebase never does.
function tokenFor(uid) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  return `${b64({ alg: 'none', typ: 'JWT' })}.${b64({
    sub: uid, user_id: uid, aud: PID, iss: `https://securetoken.google.com/${PID}`,
    iat: now, exp: now + 3600, auth_time: now, firebase: { sign_in_provider: 'custom' },
  })}.`;
}

function storeFor(uid) {
  const s = new CloudStore({ projectId: PID, getToken: async () => tokenFor(uid) });
  s.base = `http://${HOST}/v1/projects/${PID}/databases/(default)/documents`;
  return s;
}

let n = 0;
const freshUid = () => `u${Date.now()}x${n++}`;
const META = { salt: 'SALT', kdfParams: { t: 3 }, wrappedRecovery: 'W'.repeat(80), recoveryVersion: 1 };
const rec = (id, version, extra = {}) => ({ id, version, payload: 'cipher', updatedAt: new Date().toISOString(), ...extra });

async function raw(uid, path, body) {
  const res = await fetch(`http://${HOST}/v1/projects/${PID}/databases/(default)/documents/users/${uid}${path}`, {
    method: 'PATCH', headers: { Authorization: `Bearer ${tokenFor(uid)}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return res.status;
}

test('item 4: the second "create only" meta write is refused as CONFLICT', async () => {
  const uid = freshUid();
  const a = storeFor(uid);
  await a.pushMeta(uid, META, { mustNotExist: true });
  await assert.rejects(storeFor(uid).pushMeta(uid, { ...META, salt: 'OTHER' }, { mustNotExist: true }), (e) => e.code === 'CONFLICT');
  assert.equal((await a.pullMeta(uid)).salt, 'SALT', 'the first device keeps its salt');
});

test('an owner can write and read meta, settings and entries the way the app does', async () => {
  const uid = freshUid();
  const s = storeFor(uid);
  await s.pushMeta(uid, META);
  await s.pushSettings(uid, { theme: 'dark', passwordGeneratorDefaults: { length: 20 } });
  assert.equal(await s.pushEntries(uid, [rec('e1', 1), rec('e2', 3)]), 2);
  const { records } = await s.pullEntriesDelta(uid, '1970-01-01T00:00:00.000Z');
  assert.deepEqual(records.map((r) => r.id).sort(), ['e1', 'e2']);
});

test('another account can neither read nor write', async () => {
  const uid = freshUid();
  await storeFor(uid).pushMeta(uid, META);
  await assert.rejects(storeFor('intruder').pullMeta(uid), (e) => e.code === 'FORBIDDEN');
  await assert.rejects(storeFor('intruder').pushMeta(uid, META), (e) => e.code === 'FORBIDDEN');
});

test('item 6: a lower version cannot replace a higher one; the same version can be sent again', async () => {
  const uid = freshUid();
  const s = storeFor(uid);
  await s.pushEntries(uid, [rec('e1', 5)]);
  const skipped = [];
  await assert.rejects(s.pushEntries(uid, [rec('e1', 4)], { skipped }));
  assert.equal(await s.pushEntries(uid, [rec('e1', 5)]), 1);
  assert.equal(await s.pushEntries(uid, [rec('e1', 6)]), 1);
});

test('item 6: the entry id must match the doc name, and the payload must be text', async () => {
  const uid = freshUid();
  const f = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? { integerValue: String(v) } : Array.isArray(v) ? { arrayValue: { values: v.map((x) => ({ stringValue: x })) } } : { stringValue: v }]));
  assert.equal(await raw(uid, '/entries/abc', { fields: f({ id: 'abc', version: 1, payload: 'x' }) }), 200);
  assert.equal(await raw(uid, '/entries/abc2', { fields: f({ id: 'other', version: 1, payload: 'x' }) }), 403);
  assert.equal(await raw(uid, '/entries/abc3', { fields: f({ id: 'abc3', version: 1, payload: ['a', 'b'] }) }), 403);
  assert.equal(await raw(uid, '/entries/abc4', { fields: f({ id: 'abc4', version: 1, payload: 'y'.repeat(102401) }) }), 403);
});

test('item 6: vault holds only meta and settings, and meta has only the known small fields', async () => {
  const uid = freshUid();
  const s = { stringValue: 'x' };
  assert.equal(await raw(uid, '/vault/junk', { fields: { a: s } }), 403);
  assert.equal(await raw(uid, '/vault/meta', { fields: { salt: s, extra: s } }), 403);
  assert.equal(await raw(uid, '/vault/meta', { fields: { salt: s, wrappedMaster: s } }), 403);
  assert.equal(await raw(uid, '/vault/meta', { fields: { salt: { stringValue: 'x'.repeat(257) } } }), 403);
  assert.equal(await raw(uid, '/vault/meta', { fields: { salt: s, wrappedRecovery: { stringValue: 'w'.repeat(4097) } } }), 403);
  const many = Object.fromEntries(Array.from({ length: 61 }, (_, i) => [`k${i}`, s]));
  assert.equal(await raw(uid, '/vault/settings', { fields: many }), 403);
  assert.equal(await raw(uid, '/vault/meta', { fields: { salt: s } }), 200);
});

test('F117: a meta update may not lower recoveryVersion or change the salt; a higher version passes', async () => {
  const uid = freshUid();
  const s = storeFor(uid);
  await s.pushMeta(uid, { ...META, recoveryVersion: 3 }, { mustNotExist: true });
  await assert.rejects(s.pushMeta(uid, { ...META, recoveryVersion: 2 }), (e) => e.code === 'FORBIDDEN');
  await assert.rejects(s.pushMeta(uid, { ...META, salt: 'NEW-SALT', recoveryVersion: 4 }), (e) => e.code === 'FORBIDDEN');
  await s.pushMeta(uid, { ...META, recoveryVersion: 3 }); // same version: a retry
  await s.pushMeta(uid, { ...META, recoveryVersion: 4 });
  assert.equal((await s.pullMeta(uid)).recoveryVersion, 4);
});

test('start fresh: the owner deletes the whole vault (entries over many pages); another account cannot', async () => {
  const uid = freshUid();
  const s = storeFor(uid);
  s.listPageSize = 7;
  await s.pushMeta(uid, META, { mustNotExist: true });
  await s.pushSettings(uid, { theme: 'dark' });
  await s.pushEntries(uid, Array.from({ length: 60 }, (_, i) => rec(`e${i}`, 1)));
  await assert.rejects(storeFor('intruder').deleteVault(uid), (e) => e.code === 'FORBIDDEN');
  assert.equal((await s.pullMeta(uid)).salt, 'SALT', 'still there after the intruder');
  await s.deleteVault(uid);
  assert.equal(await s.pullMeta(uid), null);
  assert.deepEqual((await s.pullEntriesDelta(uid, '1970-01-01T00:00:00.000Z')).records, []);
  assert.equal(await s.pullSettings(uid), null);
  // A brand new vault can now be created on the same account.
  await s.pushMeta(uid, { ...META, salt: 'NEW' }, { mustNotExist: true });
  assert.equal((await s.pullMeta(uid)).salt, 'NEW');
});

test('in-app account deletion: only the owner can delete their user doc', async () => {
  const uid = freshUid();
  const created = await raw(uid, '', { fields: { email: { stringValue: 'a@b.c' }, createdAt: { stringValue: new Date().toISOString() }, displayName: { stringValue: 'A' } } });
  assert.equal(created, 200);
  // N28: update must also obey the allowlist and field size limits.
  assert.equal(await raw(uid, '', { fields: { email: { stringValue: 'a@b.c' }, evil: { stringValue: 'x' } } }), 403);
  assert.equal(await raw(uid, '', { fields: { email: { stringValue: 'a@b.c' }, displayName: { stringValue: 'A2' } } }), 200);
  assert.equal(await raw(uid, '/vault/meta', { fields: { salt: { stringValue: 'S' }, formatVersion: { stringValue: 'bad' } } }), 403);
  assert.equal(await raw(uid, '/vault/settings', { fields: { theme: { stringValue: 't'.repeat(33) } } }), 403);
  await assert.rejects(storeFor('intruder').deleteUserDoc(uid), (e) => e.code === 'FORBIDDEN');
  await storeFor(uid).deleteUserDoc(uid);
});

test('device list: owner can write and read own devices; intruder is refused', async () => {
  const uid = freshUid();
  const s = storeFor(uid);
  const dev = { id: 'dev-1', name: 'Chrome Extension (macOS)', platform: 'macOS', lastSeenAt: new Date().toISOString() };
  await s.pushDevice(uid, dev);
  const list = await s.listDevices(uid);
  assert.equal(list.length, 1);
  assert.equal(list[0].id, 'dev-1');
  await assert.rejects(storeFor('intruder').listDevices(uid), (e) => e.code === 'FORBIDDEN');
  await assert.rejects(storeFor('intruder').pushDevice(uid, dev), (e) => e.code === 'FORBIDDEN');
  await s.deleteDevices(uid);
  assert.deepEqual(await s.listDevices(uid), []);
});
