import { test } from 'node:test';
import assert from 'node:assert/strict';
import { t } from '../src/core/i18n.js';

test('t returns the English text, and shows the key when a text is missing', () => {
  assert.equal(t('health.title'), 'Vault health');
  assert.equal(t('missing.key.example'), 'missing.key.example');
});
