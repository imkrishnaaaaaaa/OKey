import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CloudStore } from '../src/core/cloud.js';
import { CloudSync } from '../src/core/cloud-sync.js';
import { MemoryStorage } from './helpers.js';

function mockFetch(handler) {
  const calls = [];
  const prev = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url: String(url), method: init.method || 'GET', body });
    const res = handler(String(url), init.method || 'GET', body);
    const text = res?.json === undefined ? '' : JSON.stringify(res.json);
    return { ok: (res?.status ?? 200) < 300, status: res?.status ?? 200, text: async () => text, json: async () => (text ? JSON.parse(text) : {}) };
  };
  return { calls, restore: () => { globalThis.fetch = prev; } };
}

test('CloudStore.pushDevice writes allowed device fields and listDevices sorts newest first', async () => {
  const mock = mockFetch((url, method) => {
    if (method === 'GET' && url.includes('/devices')) {
      return {
        json: {
          documents: [
            { fields: { id: { stringValue: 'd1' }, name: { stringValue: 'Old Laptop' }, platform: { stringValue: 'Linux' }, lastSeenAt: { stringValue: '2026-12-01T00:00:00.000Z' } } },
            { fields: { id: { stringValue: 'd2' }, name: { stringValue: 'Phone' }, platform: { stringValue: 'Android' }, lastSeenAt: { stringValue: '2026-12-20T00:00:00.000Z' } } },
          ],
        },
      };
    }
    return { json: {} };
  });
  try {
    const cloud = new CloudStore({ projectId: 'p', getToken: async () => 'tok' });
    await cloud.pushDevice('u1', { id: 'd2', name: 'Phone', platform: 'Android', lastSeenAt: '2026-12-20T00:00:00.000Z' });
    const patch = mock.calls.find((c) => c.method === 'PATCH');
    assert.ok(patch.url.endsWith('/users/u1/devices/d2'));
    assert.deepEqual(Object.keys(patch.body.fields).sort(), ['id', 'lastSeenAt', 'name', 'platform']);

    const devices = await cloud.listDevices('u1');
    assert.deepEqual(devices.map((d) => d.id), ['d2', 'd1']);
  } finally {
    mock.restore();
  }
});

test('CloudSync.listDevices and registerDevice delegate with signed-in uid', async () => {
  const seen = [];
  const fakeCloud = {
    pushDevice: async (uid, dev) => { seen.push(['push', uid, dev.id, dev.name]); },
    listDevices: async (uid) => { seen.push(['list', uid]); return [{ id: 'd1', name: 'Mac', platform: 'macOS', lastSeenAt: '2026-12-21T00:00:00.000Z' }]; },
  };
  const sync = new CloudSync({
    store: new MemoryStorage(), cloud: fakeCloud, getUid: async () => 'u1',
    getLastSyncAt: async () => null, setLastSyncAt: async () => {},
  });
  await sync.registerDevice({ id: 'd1', name: 'Mac', platform: 'macOS' });
  const list = await sync.listDevices();
  assert.equal(list.length, 1);
  assert.deepEqual(seen, [['push', 'u1', 'd1', 'Mac'], ['list', 'u1']]);
});
