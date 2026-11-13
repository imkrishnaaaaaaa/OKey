import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom } from './helpers.js';

const dom = installFakeDom();
const { shell, ctx, adoptFooter } = await import('../src/ui/app-core.js');

test('building the header again and again does not pile up sync listeners', () => {
  const before = dom.listenerCount('okey-sync-status');
  for (let i = 0; i < 6; i++) shell({ title: 'Settings', back: () => {} });
  assert.ok(dom.listenerCount('okey-sync-status') - before <= 1, `listeners: ${dom.listenerCount('okey-sync-status')}`);
});

test('the sync dot follows the status of the newest header only', () => {
  ctx.syncStatus = 'ok';
  const first = shell({ title: 'A', back: () => {} });
  const second = shell({ title: 'B', back: () => {} });
  dom.body.append(first.footer, second.footer);
  ctx.syncStatus = 'err';
  dom.dispatch('okey-sync-status');
  const dot = (f) => f.find((n) => n.className?.startsWith?.('ok-dot'));
  assert.notEqual(dot(first.footer).className, dot(second.footer).className, 'only the live header repaints');
});

test('a failed sync changes the footer text as well as the dot', () => {
  ctx.syncStatus = 'ok';
  const { footer } = shell({ title: 'A', back: () => {} });
  dom.body.append(footer);
  const label = () => footer.find((n) => n.className === 'sync-label');
  ctx.syncStatus = 'err';
  dom.dispatch('okey-sync-status');
  assert.match(label().textContent, /Offline/);
});

test('the footer that is shown gets the status, even if a hidden one was built later', () => {
  ctx.syncStatus = 'ok';
  const shown = shell({ title: 'List' });
  const hidden = shell({ title: 'Detail', back: () => {} });
  adoptFooter(shown.footer);
  ctx.syncStatus = 'err';
  dom.dispatch('okey-sync-status');
  const dot = (f) => f.find((n) => n.className?.startsWith?.('ok-dot'));
  assert.match(dot(shown.footer).className, /err/);
  assert.doesNotMatch(dot(hidden.footer).className, /err/);
});

test('the footer says why a sync failed, not always "Offline"', () => {
  ctx.syncStatus = 'err'; ctx.syncError = { code: 'VAULT_EXISTS', message: 'x' }; ctx.syncNote = '';
  const { footer } = shell({ title: 'A', back: () => {} });
  dom.body.append(footer);
  const label = () => footer.find((n) => n.className === 'sync-label').textContent;
  dom.dispatch('okey-sync-status');
  assert.match(label(), /different vault/i);
  ctx.syncError = { code: 'NETWORK', message: 'x' }; dom.dispatch('okey-sync-status');
  assert.match(label(), /Offline/);
  ctx.syncError = { code: 'REMOTE', message: 'Server said no' }; dom.dispatch('okey-sync-status');
  assert.match(label(), /Sync problem/);
  ctx.syncStatus = 'ok'; ctx.syncError = null; ctx.syncNote = '2 logins are too big to sync'; dom.dispatch('okey-sync-status');
  assert.match(label(), /too big/);
  ctx.syncNote = ''; ctx.syncStatus = 'ok';
});

test('in the two-pane layout the right pane has no back arrow (the list is always beside it)', async () => {
  const { configureShell } = await import('../src/ui/app-core.js');
  configureShell({ twoPane: () => true });
  const two = shell({ title: 'Settings', back: () => {} });
  assert.equal(two.header.findAll((n) => n.attrs?.['aria-label'] === 'Back').length, 0);
  configureShell({ twoPane: () => false });
  const one = shell({ title: 'Settings', back: () => {} });
  assert.equal(one.header.findAll((n) => n.attrs?.['aria-label'] === 'Back').length, 1);
});
