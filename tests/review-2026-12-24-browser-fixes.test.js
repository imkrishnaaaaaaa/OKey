import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFakeDom } from './helpers.js';

const dom = installFakeDom();
const { toast, clearToast, openModal, closeModal, strengthMeter } = await import('../src/ui/kit.js');
const { DEFAULT_SETTINGS } = await import('../src/core/constants.js');

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

test('R1, R3, R4, R7, R10, R14, R15c: shared CSS layout, contrast, hidden, and touch targets', () => {
  const screens = read('styles/nebula/screens.css');
  const components = read('styles/nebula/components.css');
  const popup = read('src/extension/popup/popup.css');
  assert.match(screens, /\.ok-header-title\s*\{[^}]*text-overflow:\s*ellipsis/);
  assert.match(screens, /\.ok-acct-img\s*\{[^}]*flex-shrink:\s*0/);
  assert.match(components, /\[hidden\]\s*\{\s*display:\s*none\s*!important;\s*\}/);
  assert.match(components, /\.nb-btn-primary:hover:not\(:disabled\)\s*\{[^}]*var\(--accent-strong\)/);
  assert.match(screens, /\.nb-input\[aria-invalid='true'\]:focus\s*\{/);
  assert.match(screens, /\.ok-dot-i\s*\{[^}]*width:\s*24px;\s*height:\s*24px/);
  assert.match(screens, /\.ok-field-value\s*\{[^}]*overflow-wrap:\s*anywhere/);
  assert.match(screens, /summary\.ok-disclosure/);
  assert.match(popup, /\.nb-toast-container/);
});

test('R2 & R9: clearToast removes active toast and openModal clears it; empty password keeps strength level 0', () => {
  toast('Stale warning', 'error', 5000);
  const box = () => dom.body.find((n) => n.className === 'nb-toast-container');
  assert.equal(box()?.children.length, 1);
  clearToast();
  assert.equal(box()?.children.length, 0);

  toast('Before modal', 'info', 5000);
  assert.equal(box()?.children.length, 1);
  openModal([dom.createElement('div')]);
  assert.equal(box()?.children.length, 0);
  closeModal();

  const meter = strengthMeter();
  meter.update('abc123');
  assert.notEqual(meter.el.getAttribute('data-level'), '0');
  meter.update('');
  assert.equal(meter.el.getAttribute('data-level'), '0');
});

test('R5, R6, R8, R11, R12, R13, R15, R16: picker, unlock, generator, health, Android, and docs', () => {
  const pickerJs = read('src/extension/picker/picker.js');
  const pickerCss = read('src/extension/picker/picker.css');
  const content = read('src/extension/content/content.js');
  const viewsVault = read('src/extension/ui/views-vault.js');
  const viewsHealth = read('src/extension/ui/views-health.js');
  const viewsAuth = read('src/extension/ui/views-auth.js');
  const mainAct = read('android/app/src/main/java/app/okey/vault/MainActivity.java');
  const androidDoc = read('docs/android-setup.md');

  assert.equal(DEFAULT_SETTINGS.theme, 'light');
  assert.match(content, /panelEl\.setAttribute\('data-theme', 'light'\)/);
  assert.doesNotMatch(content, /panelEl\.appendChild\(header\('OKey is locked'\)\)/);
  assert.match(pickerJs, /'aria-label': 'Search logins'/);
  assert.match(pickerJs, /class: 'discard-bar'/);
  assert.match(pickerJs, /class: 'mini mini-danger'/);
  assert.match(pickerCss, /--brand:\s*#6552d9/);
  assert.match(pickerCss, /\.close\s*\{[^}]*min-height:\s*28px/);
  assert.match(viewsVault, /'aria-label': 'Password length slider'/);
  assert.match(viewsVault, /ok-disclosure/);
  assert.match(viewsVault, /ctx\.user\.displayName \?/);
  assert.match(viewsHealth, /item\.label === 'Weak' \? 'danger' : 'warn'/);
  assert.match(viewsAuth, /const say = \(msg\) => \{ clearToast\(\);/);
  assert.match(mainAct, /onConfigurationChanged/);
  assert.match(mainAct, /requestApplyInsets/);
  assert.match(androidDoc, /Node\.js 24/);
});
