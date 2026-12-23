import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseDeepLink,
  bindNativeBackButton,
  bindNativeDeepLinks,
} from '../src/pwa/lib/native-bridge.js';

function fakeCapacitor() {
  const listeners = new Map();
  let minimized = 0;
  return {
    isNativePlatform: () => true,
    Plugins: {
      App: {
        addListener: (name, fn) => listeners.set(name, fn),
        minimizeApp: () => { minimized++; },
      },
    },
    emit: (name, payload) => listeners.get(name)?.(payload),
    get minimized() { return minimized; },
  };
}

test('parseDeepLink maps safe okey:// and https:// hash routes and blocks bad schemes', () => {
  assert.deepEqual(parseDeepLink('okey://new'), { view: 'edit', args: [] });
  assert.deepEqual(parseDeepLink('okey://health'), { view: 'health', args: [] });
  assert.deepEqual(parseDeepLink('okey://item/abc-123'), { view: 'detail', args: ['abc-123'] });
  assert.deepEqual(parseDeepLink('https://okey.pages.dev/#/settings'), { view: 'settings', args: [] });
  assert.equal(parseDeepLink('javascript:alert(1)'), null);
  assert.equal(parseDeepLink('not a url'), null);
  assert.equal(parseDeepLink('https://okey.pages.dev/no-hash'), null);
});

test('bindNativeBackButton closes modals first, minimizes when locked or at home, otherwise navigates back', () => {
  const cap = fakeCapacitor();
  let modalOpen = true;
  let closed = 0;
  let unlocked = true;
  let hash = '#/settings';
  let backs = 0;

  assert.equal(bindNativeBackButton({
    Capacitor: cap,
    isModalOpen: () => modalOpen,
    closeModal: () => { closed++; modalOpen = false; },
    isUnlocked: () => unlocked,
    getHash: () => hash,
    onBack: () => { backs++; },
  }), true);

  cap.emit('backButton', { canGoBack: true });
  assert.equal(closed, 1);
  assert.equal(backs, 0);

  cap.emit('backButton', { canGoBack: true });
  assert.equal(backs, 1);

  unlocked = false;
  cap.emit('backButton', { canGoBack: true });
  assert.equal(cap.minimized, 1);

  unlocked = true;
  hash = '#/';
  cap.emit('backButton', { canGoBack: false });
  assert.equal(cap.minimized, 2);
});

test('bindNativeDeepLinks forwards valid routes only', () => {
  const cap = fakeCapacitor();
  const seen = [];
  assert.equal(bindNativeDeepLinks({ Capacitor: cap, onRoute: (r) => seen.push(r) }), true);
  cap.emit('appUrlOpen', { url: 'javascript:alert(1)' });
  cap.emit('appUrlOpen', { url: 'okey://generator' });
  assert.deepEqual(seen, [{ view: 'generator', args: [] }]);
});

test('Back on a screen opened by a link goes to the list, because there is no earlier page', () => {
  const cap = fakeCapacitor();
  let home = 0;
  bindNativeBackButton({ Capacitor: cap, getHash: () => '#/health', onBack: () => assert.fail('no history'), onHome: () => { home++; } });
  cap.emit('backButton', { canGoBack: false });
  assert.equal(home, 1);
  assert.equal(cap.minimized, 0);
});
