import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isNativeApp,
  parseDeepLink,
  bindNativeBackButton,
  bindNativeDeepLinks,
  selectSecureStorage,
} from '../src/pwa/lib/native-bridge.js';

function fakeCapacitor() {
  const listeners = new Map();
  let exited = 0;
  return {
    isNativePlatform: () => true,
    Plugins: {
      App: {
        addListener: (name, fn) => listeners.set(name, fn),
        exitApp: () => { exited++; },
      },
    },
    emit: (name, payload) => listeners.get(name)?.(payload),
    get exited() { return exited; },
  };
}

test('isNativeApp is false outside Capacitor and true when native flag is set', () => {
  assert.equal(isNativeApp({}), false);
  assert.equal(isNativeApp({ Capacitor: fakeCapacitor() }), true);
});

test('parseDeepLink maps safe okey:// and https:// hash routes and blocks bad schemes', () => {
  assert.deepEqual(parseDeepLink('okey://new'), { view: 'edit', args: [] });
  assert.deepEqual(parseDeepLink('okey://health'), { view: 'health', args: [] });
  assert.deepEqual(parseDeepLink('okey://item/abc-123'), { view: 'detail', args: ['abc-123'] });
  assert.deepEqual(parseDeepLink('https://okey.pages.dev/#/settings'), { view: 'settings', args: [] });
  assert.equal(parseDeepLink('javascript:alert(1)'), null);
  assert.equal(parseDeepLink('not a url'), null);
  assert.equal(parseDeepLink('https://okey.pages.dev/no-hash'), null);
});

test('bindNativeBackButton closes modals first, exits when locked or at home, otherwise navigates back', () => {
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
  assert.equal(cap.exited, 1);

  unlocked = true;
  hash = '#/';
  cap.emit('backButton', { canGoBack: false });
  assert.equal(cap.exited, 2);
});

test('bindNativeDeepLinks forwards valid routes only', () => {
  const cap = fakeCapacitor();
  const seen = [];
  assert.equal(bindNativeDeepLinks({ Capacitor: cap, onRoute: (r) => seen.push(r) }), true);
  cap.emit('appUrlOpen', { url: 'javascript:alert(1)' });
  cap.emit('appUrlOpen', { url: 'okey://generator' });
  assert.deepEqual(seen, [{ view: 'generator', args: [] }]);
});

test('selectSecureStorage uses native OKeyKeystore when available, else fallback', () => {
  const fallback = { get: async () => ({}), set: async () => {}, remove: async () => {} };
  assert.equal(selectSecureStorage({ Capacitor: fakeCapacitor(), fallback }), fallback);

  const nativeStore = { get: async () => ({}), set: async () => {}, remove: async () => {} };
  const cap = fakeCapacitor();
  cap.Plugins.OKeyKeystore = nativeStore;
  assert.equal(selectSecureStorage({ Capacitor: cap, fallback }), nativeStore);
});
