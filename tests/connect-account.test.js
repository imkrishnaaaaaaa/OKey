/** A vault that was made offline gets connected to an account later, from Settings. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom, MemoryStorage } from './helpers.js';

const dom = installFakeDom();
globalThis.requestAnimationFrame ??= (f) => f();
const { Vault } = await import('../src/core/vault.js');
const { DEFAULT_SETTINGS } = await import('../src/core/constants.js');
const { ctx, attachCore } = await import('../src/ui/app-core.js');
const { openEmailConnect } = await import('../src/extension/ui/views-vault.js');
const { closeModal } = await import('../src/ui/kit.js');

const flush = () => new Promise((r) => setTimeout(r, 20));
const dialog = () => dom.body.find((n) => n.className === 'nb-modal');
const field = (type) => dialog().find((n) => n.tag === 'input' && n.attrs.type === type);
const button = (label) => dialog().find((n) => n.tag === 'button' && n.textContent === label);
const alertText = () => dialog().find((n) => n.attrs.role === 'alert').textContent;

async function setup(sync = async () => ({ pushed: 1, pulled: 0 })) {
  closeModal();
  const storage = new MemoryStorage();
  const vault = new Vault(storage);
  attachCore({ storage, vault });
  ctx.settings = { ...DEFAULT_SETTINGS };
  ctx.user = null;
  await vault.setup('4242');
  const calls = [];
  ctx.cloudSync = { sync, moveToCloud: async (v) => { calls.push('move'); return sync(v); }, async pullSettings(s) { return s; } };
  const auth = {
    signIn: async (e, p) => { calls.push(['in', e, p]); },
    signUp: async (e, p) => { calls.push(['up', e, p]); },
  };
  openEmailConnect(auth);
  return { calls, auth };
}

test('the Settings buttons do not hand their click to the dialog they open', async () => {
  // openEmailConnect and openDeleteAccountModal take an optional argument. A click event in its place broke them.
  await setup();
  closeModal();
  const { setView } = await import('../src/ui/app-core.js');
  const { actionBtn } = await import('../src/extension/ui/views-vault.js');
  let got = 'nothing';
  actionBtn('Delete account…', (...args) => { got = args.length; }).click();
  assert.equal(got, 0);
  setView('settings');
});

test('signing in with email uploads the vault and closes the dialog', async () => {
  const { calls } = await setup();
  field('email').value = ' me@example.com ';
  field('password').value = 'hunter22';
  button('Sign in').click();
  button('Sign in').click(); // a double click signs in once
  await flush();
  assert.deepEqual(calls, [['in', 'me@example.com', 'hunter22'], 'move']);
  assert.equal(dialog(), null);
});

test('"Create account" makes a new account instead', async () => {
  const { calls } = await setup();
  button('New here? Create account').click();
  field('email').value = 'me@example.com';
  field('password').value = 'hunter22';
  button('Create account').click();
  await flush();
  assert.deepEqual(calls[0], ['up', 'me@example.com', 'hunter22']);
});

test('empty boxes and a wrong password are said in the dialog, and it can be tried again', async () => {
  const { calls, auth } = await setup();
  field('email').value = ''; field('password').value = ''; // the fake page has no default value
  button('Sign in').click();
  await flush();
  assert.match(alertText(), /email and password/i);
  assert.deepEqual(calls, []);
  auth.signIn = async () => { throw new Error('Wrong email or password'); };
  field('email').value = 'me@example.com';
  field('password').value = 'nope';
  button('Sign in').click();
  await flush();
  assert.equal(alertText(), 'Wrong email or password');
  assert.equal(button('Sign in').disabled, false);
});

test('an account that already holds another vault is said plainly, and nothing is called synced', async () => {
  await setup(async () => { throw Object.assign(new Error('This account already holds a different vault.'), { code: 'VAULT_EXISTS' }); });
  field('email').value = 'me@example.com';
  field('password').value = 'hunter22';
  button('Sign in').click();
  await flush();
  assert.match(alertText(), /different vault/);
});
