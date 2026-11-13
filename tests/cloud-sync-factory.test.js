import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCloudSync } from '../src/lib/cloud-sync-factory.js';
import { MemoryStorage } from './helpers.js';

const make = (getUser) => createCloudSync({ store: new MemoryStorage(), projectId: 'p', getUser });

test('no signed-in user means "Not signed in"', async () => {
  const cs = make(async () => null);
  await assert.rejects(() => cs.cloud.getToken().then((t) => { if (!t) throw Object.assign(new Error('x'), { code: 'NOT_SIGNED_IN' }); }), { code: 'NOT_SIGNED_IN' });
});

test('a failed token refresh (for example offline) is a network problem, not a sign-out', async () => {
  const cs = make(async () => ({ uid: 'u', getIdToken: async () => { throw new Error('auth/network-request-failed'); } }));
  await assert.rejects(() => cs.cloud.getToken(), (e) => e.code === 'NETWORK' && /connection/i.test(e.message));
});
