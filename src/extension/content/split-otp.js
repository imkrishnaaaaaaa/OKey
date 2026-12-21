/**
 * Split one-time-code boxes (for example six boxes holding one digit each).
 * Returns the boxes when 4 to 8 contiguous empty single-digit inputs share
 * either the same parent container, or each sit alone in a sibling wrapper
 * under the same grandparent container.
 */

import { isDigitBox } from './field-kinds.js';

const MIN_DIGITS = 4;
const MAX_DIGITS = 8;
const OTP_TYPES = new Set(['text', 'number', 'tel', '']);

function isSplitDigitCandidate(el, isFillable) {
  if (!el || el.tagName !== 'INPUT') return false;
  if (!OTP_TYPES.has(el.type || '')) return false;
  if (!isDigitBox(el)) return false;
  if (String(el.value || '').length > 0) return false;
  return isFillable(el);
}

/** True when two digit boxes belong to the same split-code row. */
function shareOtpContainer(prev, el) {
  if (prev.parentElement === el.parentElement) return true;
  const p1 = prev.parentElement;
  const p2 = el.parentElement;
  if (!p1 || !p2 || !p1.parentElement) return false;
  if (p1.parentElement !== p2.parentElement) return false;
  // Require each wrapper to hold only one input so unrelated fields never group.
  const countInputs = (node) => (node.querySelectorAll ? node.querySelectorAll('input').length : 1);
  return countInputs(p1) === 1 && countInputs(p2) === 1;
}

/**
 * Find the first contiguous group of 4 to 8 empty single-digit code boxes.
 * @param {Iterable<Element>} inputs
 * @param {(el: Element) => boolean} isFillable
 * @returns {Element[]}
 */
export function findSplitOtpBoxes(inputs, isFillable) {
  let group = [];
  for (const el of inputs) {
    if (!isSplitDigitCandidate(el, isFillable)) {
      if (group.length >= MIN_DIGITS && group.length <= MAX_DIGITS) return group;
      group = [];
      continue;
    }
    const prev = group[group.length - 1];
    if (prev && !shareOtpContainer(prev, el)) {
      if (group.length >= MIN_DIGITS && group.length <= MAX_DIGITS) return group;
      group = [el];
      continue;
    }
    group.push(el);
  }
  return group.length >= MIN_DIGITS && group.length <= MAX_DIGITS ? group : [];
}

/**
 * Write one digit per box only when the code length matches the box count.
 * @returns {boolean} true when every box was filled
 */
export function fillSplitOtpBoxes(boxes, code, setValue) {
  const digits = String(code || '').replace(/\s+/g, '');
  if (!boxes.length || digits.length !== boxes.length) return false;
  for (let i = 0; i < boxes.length; i++) setValue(boxes[i], digits[i]);
  return true;
}
