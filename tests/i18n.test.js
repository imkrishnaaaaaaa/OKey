import { test } from 'node:test';
import assert from 'node:assert/strict';
import { t, registerLocale, setLocale, getLocale, listLocales } from '../src/core/i18n.js';

test('t returns default English strings and interpolates placeholders', () => {
  setLocale('en');
  assert.equal(t('settings.security'), 'Security');
  assert.equal(t('health.issues', { count: 3, suffix: 's' }), '3 issues');
  assert.equal(t('missing.key.example'), 'missing.key.example');
});

test('registerLocale and setLocale fall back cleanly to base locale and English', () => {
  registerLocale('fr', { 'settings.security': 'Securite' });
  assert.ok(listLocales().includes('fr'));
  assert.equal(setLocale('fr-CA'), 'fr');
  assert.equal(getLocale(), 'fr');
  assert.equal(t('settings.security'), 'Securite');
  assert.equal(t('settings.sync'), 'Sync');
  assert.equal(setLocale('zz'), 'en');
});
