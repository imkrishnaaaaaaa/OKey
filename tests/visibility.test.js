import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isReallyVisible, badgeLooksIntact, pageApi } from '../src/extension/content/visibility.js';

/** A tiny page: each node has style, rect and parent. at(x, y) says which node is on top at a point. */
function page(nodes, { topAt } = {}) {
  const api = {
    style: (n) => ({ opacity: '1', display: 'block', visibility: 'visible', overflow: 'visible', ...n.style }),
    rect: (n) => n.rect,
    parent: (n) => n.parent || null,
    contains: (a, b) => { for (let x = b; x; x = x.parent) if (x === a) return true; return false; },
    at: () => (topAt ? topAt(nodes) : nodes.box),
    view: { w: 1000, h: 800, scrollX: 0, scrollY: 0 },
  };
  return api;
}
const rect = (l, t, w, h) => ({ left: l, top: t, width: w, height: h, right: l + w, bottom: t + h });
const make = (over = {}) => {
  const wrap = { rect: rect(0, 0, 900, 600), style: {}, parent: null };
  const box = { rect: rect(100, 100, 200, 30), style: {}, parent: wrap, tag: 'input' };
  return { wrap, box, ...over };
};

test('a normal box on screen is visible', () => {
  const n = make();
  assert.equal(isReallyVisible(n.box, page(n)), true);
});

test('a box inside a parent with opacity 0 is not visible (the parent hides it)', () => {
  const n = make(); n.wrap.style = { opacity: '0' };
  assert.equal(isReallyVisible(n.box, page(n)), false);
  const m = make(); m.wrap.style = { opacity: '0.5' }; m.box.style = { opacity: '0.01' };
  assert.equal(isReallyVisible(m.box, page(m)), false, 'opacity multiplies down the chain');
});

test('a box pushed far off the page is not visible', () => {
  const n = make(); n.box.rect = rect(-5000, 100, 200, 30);
  assert.equal(isReallyVisible(n.box, page(n)), false);
});

test('a box with a hidden or display none ancestor is not visible', () => {
  const a = make(); a.wrap.style = { display: 'none' };
  assert.equal(isReallyVisible(a.box, page(a)), false);
  const b = make(); b.wrap.style = { visibility: 'hidden' };
  assert.equal(isReallyVisible(b.box, page(b)), false);
});

test('a box clipped away by an ancestor with overflow hidden is not visible', () => {
  const n = make(); n.wrap.style = { overflow: 'hidden' }; n.wrap.rect = rect(0, 0, 100, 50); n.box.rect = rect(400, 300, 200, 30);
  assert.equal(isReallyVisible(n.box, page(n)), false);
});

test('a box with something else on top of its centre is not visible (a click would not reach it)', () => {
  const n = make();
  const other = { tag: 'div', rect: rect(0, 0, 900, 600), style: {}, parent: n.wrap };
  assert.equal(isReallyVisible(n.box, page(n, { topAt: () => other })), false);
  assert.equal(isReallyVisible(n.box, page(n, { topAt: () => n.box })), true);
  const child = { parent: n.box };
  assert.equal(isReallyVisible(n.box, page(n, { topAt: () => child })), true, 'a child of the box on top is fine');
});

test('a box below the fold is still a normal page (only the point check is skipped there)', () => {
  const n = make(); n.box.rect = rect(100, 2000, 200, 30);
  assert.equal(isReallyVisible(n.box, page(n)), true);
});

test('too small a box is not visible', () => {
  const n = make(); n.box.rect = rect(100, 100, 5, 5);
  assert.equal(isReallyVisible(n.box, page(n)), false);
});

import { visibleLongEnough } from '../src/extension/content/visibility.js';

test('a panel counts only after the browser has reported it visible for 300 ms in a row (F89)', () => {
  assert.equal(visibleLongEnough(null, 10_000), false, 'never reported visible');
  assert.equal(visibleLongEnough(9_900, 10_000), false, 'visible for only 100 ms: a page that shows it at the last moment');
  assert.equal(visibleLongEnough(9_700, 10_000), true);
  assert.equal(visibleLongEnough(0, 10_000), false, '0 means not visible');
});

// ---- the badge itself (F89: a page stretches or hides the badge over its own button) ----

const badgeOn = (over = {}) => {
  const body = { rect: rect(0, 0, 1000, 800), style: {}, parent: null };
  const box = { rect: rect(500, 300, 22, 22), style: {}, parent: body, ...over };
  return { body, box };
};

test('the badge at its own size, seen and on top, accepts a click', () => {
  const n = badgeOn();
  assert.equal(badgeLooksIntact(n.box, page(n)), true);
  const small = badgeOn({ rect: rect(500, 300, 18, 18) });
  assert.equal(badgeLooksIntact(small.box, page(small)), true, 'the small 18 px badge too');
  const hover = badgeOn({ rect: rect(500, 300, 24.2, 24.2) });
  assert.equal(badgeLooksIntact(hover.box, page(hover)), true, 'the 1.1 hover zoom too');
});

test('a badge stretched by the page over its own content is refused', () => {
  const n = badgeOn({ rect: rect(0, 0, 1000, 800) });
  assert.equal(badgeLooksIntact(n.box, page(n)), false);
  const wide = badgeOn({ rect: rect(400, 300, 200, 22) });
  assert.equal(badgeLooksIntact(wide.box, page(wide)), false);
});

test('a see-through or covered badge is refused', () => {
  const faint = badgeOn({ style: { opacity: '0.02' } });
  assert.equal(badgeLooksIntact(faint.box, page(faint)), false);
  const parentFaint = badgeOn(); parentFaint.body.style = { opacity: '0.05' };
  assert.equal(badgeLooksIntact(parentFaint.box, page(parentFaint)), false);
  const filtered = badgeOn({ style: { filter: 'opacity(0.02)' } });
  assert.equal(badgeLooksIntact(filtered.box, page(filtered)), false, 'a filter on the badge itself');
  const covered = badgeOn();
  assert.equal(badgeLooksIntact(covered.box, page(covered, { topAt: (x) => x.body })), false);
});

// ---- the badge's own shadow root (F89) ----
import { readFileSync } from 'node:fs';

test('the badge is drawn in a closed shadow root and its place is inline !important', () => {
  const host = readFileSync(new URL('../src/extension/content/badge-host.js', import.meta.url), 'utf8');
  const content = readFileSync(new URL('../src/extension/content/content.js', import.meta.url), 'utf8');
  assert.match(host, /attachShadow\(\{ mode: 'closed' \}\)/);
  assert.match(host, /setProperty\(k, v, 'important'\)/);
  assert.match(host, /\['position', 'fixed'\]/, 'fixed viewport placement prevents offset on position:relative bodies');
  assert.match(content, /const badge = createBadgeHost\(document, SVG_KEY\)/);
  assert.equal(/badge\.style\.(width|height|left|top|display)\s*=/.test(content), false, 'no plain inline style a page rule could beat');
});

test('setHostStyle writes every value as important', async () => {
  const { setHostStyle } = await import('../src/extension/content/badge-host.js');
  const seen = [];
  setHostStyle({ style: { setProperty: (...a) => seen.push(a) } }, [['left', '5px'], ['display', 'none']]);
  assert.deepEqual(seen, [['left', '5px', 'important'], ['display', 'none', 'important']]);
});

test('a badge click needs the browser to have reported the badge visible (F117)', () => {
  const content = readFileSync(new URL('../src/extension/content/content.js', import.meta.url), 'utf8');
  assert.match(content, /trackVisibility: true/);
  assert.match(content, /function badgeClickAllowed\(badge\) \{\s*\n\s*if \(badgeSeen\.get\(badge\) === true && badgeLooksIntact/);
  assert.match(content, /badgeObserver\?\.observe\(badge\)/);
  assert.match(content, /badgeObserver\?\.unobserve\(badge\)/);
});

test('a floating label drawn over a box counts as the box, any other cover does not', () => {
  Object.assign(globalThis, { innerWidth: 1000, innerHeight: 800, scrollX: 0, scrollY: 0 });
  const box = { contains: () => false, getRootNode: () => ({}) };
  const node = (control) => ({ closest: (sel) => (sel === 'label' && control !== undefined ? { control } : null) });
  const { contains } = pageApi();
  assert.equal(contains(box, node(box)), true, 'its own <label for> sends the click to the box');
  assert.equal(contains(box, node({})), false, 'a label of some other box');
  assert.equal(contains(box, node(undefined)), false, 'a div laid over the box');
});
