import { test } from 'node:test';
import assert from 'node:assert/strict';
import { t } from '../src/core/i18n.js';

test('t returns the English text, fills in placeholders, and shows the key when a text is missing', () => {
  assert.equal(t('settings.security'), 'Security');
  assert.equal(t('health.issues', { count: 3, suffix: 's' }), '3 issues');
  assert.equal(t('health.issues', { count: 3 }), '3 issue{suffix}');
  assert.equal(t('missing.key.example'), 'missing.key.example');
});
