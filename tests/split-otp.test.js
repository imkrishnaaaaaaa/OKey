import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findSplitOtpBoxes, fillSplitOtpBoxes } from '../src/extension/content/split-otp.js';

function box({ maxLength = 1, type = 'text', value = '', tagName = 'INPUT', fillable = true, form = null, parent = null, name = '' } = {}) {
  return {
    tagName, type, maxLength, value, form, name, parentElement: parent,
    _fillable: fillable,
  };
}

const isFillable = (el) => el._fillable !== false;

test('finds six contiguous one-digit code boxes inside the same parent', () => {
  const row = { id: 'otp-row' };
  const other = { id: 'other' };
  const inputs = [
    box({ maxLength: 0, type: 'text', parent: other, name: 'search' }),
    ...Array.from({ length: 6 }, (_, i) => box({ parent: row, name: `code_${i}` })),
  ];
  const found = findSplitOtpBoxes(inputs, isFillable);
  assert.equal(found.length, 6);
  assert.equal(found[0].name, 'code_0');
  assert.equal(found[5].name, 'code_5');
});

test('ignores fewer than 4 digit boxes (such as month and year)', () => {
  const row = { id: 'card-exp' };
  const inputs = [box({ maxLength: 2, parent: row }), box({ maxLength: 2, parent: row })];
  assert.deepEqual(findSplitOtpBoxes(inputs, isFillable), []);
});

test('ignores more than 8 digit boxes', () => {
  const row = { id: 'too-many' };
  const inputs = Array.from({ length: 9 }, () => box({ parent: row }));
  assert.deepEqual(findSplitOtpBoxes(inputs, isFillable), []);
});

test('ignores non-fillable boxes and non-text/number/tel types', () => {
  const row = { id: 'otp-hidden' };
  const inputs = [
    ...Array.from({ length: 5 }, () => box({ parent: row })),
    box({ parent: row, fillable: false }),
  ];
  assert.equal(findSplitOtpBoxes(inputs, isFillable).length, 5);
  const bad = Array.from({ length: 6 }, () => box({ parent: row, type: 'checkbox' }));
  assert.deepEqual(findSplitOtpBoxes(bad, isFillable), []);
});

test('fillSplitOtpBoxes fills one digit per box and refuses length mismatch', () => {
  const written = [];
  const row = { id: 'otp-row' };
  const boxes = Array.from({ length: 6 }, () => box({ parent: row }));
  const ok = fillSplitOtpBoxes(boxes, '482913', (el, v) => { el.value = v; written.push(v); });
  assert.equal(ok, true);
  assert.deepEqual(written, ['4', '8', '2', '9', '1', '3']);
  assert.equal(boxes.map((b) => b.value).join(''), '482913');

  const shortWritten = [];
  const boxes2 = Array.from({ length: 6 }, () => box({ parent: row }));
  const bad = fillSplitOtpBoxes(boxes2, '1234', (el, v) => shortWritten.push(v));
  assert.equal(bad, false);
  assert.deepEqual(shortWritten, []);
});

test('fillSplitOtpBoxes ignores already-filled groups', () => {
  const row = { id: 'otp-row' };
  const boxes = Array.from({ length: 6 }, () => box({ parent: row, value: '1' }));
  assert.deepEqual(findSplitOtpBoxes(boxes, isFillable), []);
});

test('finds six single-digit boxes each wrapped in its own sibling div', () => {
  const row = { id: 'otp-grid' };
  const inputs = Array.from({ length: 6 }, (_, i) => {
    const el = box({ name: `digit_${i}` });
    el.parentElement = {
      parentElement: row,
      querySelectorAll: (sel) => (sel === 'input' ? [el] : []),
    };
    return el;
  });
  const found = findSplitOtpBoxes(inputs, isFillable);
  assert.equal(found.length, 6);
  assert.equal(found[0].name, 'digit_0');
  assert.equal(found[5].name, 'digit_5');
});

test('refuses sibling wrappers when a wrapper contains multiple inputs', () => {
  const row = { id: 'form-grid' };
  const inputs = Array.from({ length: 6 }, (_, i) => {
    const el = box({ name: `cell_${i}` });
    el.parentElement = {
      parentElement: row,
      querySelectorAll: () => [el, box({ name: 'extra' })],
    };
    return el;
  });
  assert.deepEqual(findSplitOtpBoxes(inputs, isFillable), []);
});
