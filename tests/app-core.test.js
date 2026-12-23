import { test } from 'node:test';
import assert from 'node:assert/strict';

// app-core only touches document to fire the sync-status event.
globalThis.document ??= new EventTarget();
const { ctx, trySync, attachCore } = await import('../src/ui/app-core.js');
const { MemoryStorage } = await import('./helpers.js');
attachCore({ storage: new MemoryStorage(), vault: /** @type {any} */ ({}) });

test('trySync hands the unlocked vault to CloudSync.sync', async () => {
  let seen = null;
  ctx.vault = { isUnlocked: () => true };
  ctx.user = { uid: 'u1' };
  ctx.cloudSync = {
    async sync(v) { seen = v; return { pushed: 0, pulled: 0 }; },
    async pullSettings(s) { return s; },
  };
  await trySync();
  assert.equal(seen, ctx.vault);
  assert.equal(ctx.syncStatus, 'ok');
});

test('two fast trySync calls make one sync()', async () => {
  let calls = 0;
  let release;
  ctx.vault = { isUnlocked: () => true };
  ctx.user = { uid: 'u1' };
  ctx.cloudSync = {
    sync() { calls++; return calls === 1 ? new Promise((r) => { release = r; }) : Promise.resolve({}); },
    async pullSettings(s) { return s; },
  };
  const a = trySync();
  const b = trySync();
  release({});
  await Promise.all([a, b]);
  assert.equal(calls, 1);
  assert.equal(ctx.syncStatus, 'ok');
  await trySync(); // a later call runs again
  assert.equal(calls, 2);
});

test('a failed sync keeps the real reason, and a different vault in the cloud is said plainly', async () => {
  const { CloudError } = await import('../src/core/cloud.js');
  ctx.vault = { isUnlocked: () => true };
  ctx.user = { uid: 'u1' };
  ctx.cloudSync = { async sync() { throw new CloudError('This account already holds a different vault.', 'VAULT_EXISTS'); }, async pullSettings(s) { return s; } };
  await trySync();
  assert.equal(ctx.syncStatus, 'err');
  assert.equal(ctx.syncError?.code, 'VAULT_EXISTS');
  ctx.cloudSync = { async sync() { throw new CloudError('Network error: x', 'NETWORK'); }, async pullSettings(s) { return s; } };
  await trySync();
  assert.equal(ctx.syncError?.code, 'NETWORK');
  ctx.cloudSync = { async sync() { return { pushed: 1, pulled: 0, skipped: ['big'] }; }, async pullSettings(s) { return s; } };
  await trySync();
  assert.equal(ctx.syncStatus, 'ok');
  assert.equal(ctx.syncError, null);
  assert.equal(ctx.syncNote, '1 login could not be synced');
});

test('a trySync call made while one runs causes exactly one more sync afterwards (F108)', async () => {
  let calls = 0;
  const gates = [];
  ctx.vault = { isUnlocked: () => true };
  ctx.user = { uid: 'u1' };
  ctx.cloudSync = {
    sync() { calls++; return new Promise((r) => gates.push(r)); },
    async pullSettings(s) { return s; },
  };
  const first = trySync();
  trySync('change'); trySync('change'); // the user edits twice while the first sync runs
  assert.equal(calls, 1);
  gates[0]({});
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(calls, 2, 'one more run for the changes made meanwhile');
  gates[1]({});
  await first;
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(calls, 2, 'not one run per call');
  ctx.cloudSync = { async sync() { calls++; return {}; }, async pullSettings(s) { return s; } };
});
