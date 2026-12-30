/**
 * A small web page for running the real content script in Node: elements, open shadow roots,
 * events that bubble, forms and simple selectors. It has no real layout or CSS. Every box and
 * button gets its own place on a 1000 x 100000 window, unless a test gives it a style.
 */
import { createFillSessions } from '../src/extension/lib/fill-session.js';
import { MemoryStorage } from './helpers.js';

const CONTAINER = { left: 0, top: 0, width: 1000, height: 100000 };
const rectOf = ({ left, top, width, height }) => ({ left, top, width, height, right: left + width, bottom: top + height });
let nextTop = 0;
let observers = [];

function changed(target, addedNodes = []) {
  for (const o of observers) if (o.target === target || o.target.contains?.(target)) o.cb([{ addedNodes }]);
}

export class FakeEvent {
  constructor(type, opts = {}) { Object.assign(this, { bubbles: false, composed: false, isTrusted: false, defaultPrevented: false }, opts, { type }); }
  preventDefault() { this.defaultPrevented = true; }
  stopPropagation() { this.stopped = true; }
  composedPath() { return this.path; }
}

class Target {
  constructor() { this.listeners = []; }
  addEventListener(type, fn, opts) { this.listeners.push({ type, fn, capture: opts === true || !!opts?.capture, once: !!opts?.once }); }
  removeEventListener(type, fn) { this.listeners = this.listeners.filter((l) => l.type !== type || l.fn !== fn); }
  dispatchEvent(ev) {
    const path = [];
    for (let n = this; n;) {
      path.push(n);
      if (n instanceof ShadowRoot) n = ev.composed ? n.host : null;
      else n = n.parentNode || (n === document ? globalThis : null);
    }
    ev.path = path;
    // Outside a shadow root the target is the host, as in a browser.
    const seenAs = (node) => { let t = this; while (t instanceof Node && node !== globalThis && t.getRootNode() !== node.getRootNode?.() && t.getRootNode() instanceof ShadowRoot) t = t.getRootNode().host; if (node === globalThis) while (t.getRootNode?.() instanceof ShadowRoot) t = t.getRootNode().host; return t; };
    const run = (n, capture) => {
      for (const l of [...n.listeners]) {
        if (l.type !== ev.type || l.capture !== capture || ev.stopped) continue;
        if (l.once) n.removeEventListener(l.type, l.fn);
        ev.target = seenAs(n);
        l.fn(ev);
      }
    };
    for (const n of [...path].reverse()) run(n, true);
    for (const n of ev.bubbles ? path : [this]) run(n, false);
    return !ev.defaultPrevented;
  }
}

const parseSelector = (sel) => sel.split(',').map((part) => {
  const [, tag, rest] = part.trim().match(/^([a-z*-]*)(.*)$/i);
  return { tag: tag === '*' ? '' : tag.toUpperCase(), attrs: [...rest.matchAll(/\[([a-z-]+)(?:=["']?([^"'\]]*)["']?)?\]/gi)].map((m) => [m[1], m[2]]) };
});

class Node extends Target {
  constructor() { super(); this.children = []; this.parentNode = null; }
  get parentElement() { return this.parentNode instanceof Element ? this.parentNode : null; }
  append(...kids) { for (const k of kids) { k.remove(); k.parentNode = this; this.children.push(k); changed(this, [k]); } }
  appendChild(k) { this.append(k); return k; }
  replaceChildren(...kids) { for (const k of [...this.children]) k.remove(); this.append(...kids); }
  remove() {
    const p = this.parentNode;
    if (!p) return;
    p.children = p.children.filter((c) => c !== this);
    this.parentNode = null;
    changed(p);
  }
  getRootNode() { let n = this; while (n.parentNode) n = n.parentNode; return n; }
  get isConnected() { const r = this.getRootNode(); return r === document || (r instanceof ShadowRoot && r.host.isConnected); }
  contains(n) { for (; n; n = n.parentNode) if (n === this) return true; return false; }
  querySelectorAll(sel) {
    const want = parseSelector(sel);
    const out = [];
    const walk = (n) => { for (const c of n.children) { if (want.some((w) => c.fits(w))) out.push(c); walk(c); } };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}

class Element extends Node {
  constructor(tag) {
    super();
    this.tagName = tag.toUpperCase(); this.nodeType = 1; this.attrs = {}; this.dataset = {}; this.ownText = ''; this.shadowRoot = null;
    this.style = { setProperty(k, v) { this[k] = v; } };
    const set = new Set();
    this.classList = { add: (c) => set.add(c), remove: (c) => set.delete(c), contains: (c) => set.has(c), toggle: (c, on) => (on ? set.add(c) : set.delete(c)) };
    this.place = null;
  }
  fits({ tag, attrs }) { return (!tag || tag === this.tagName) && attrs.every(([k, v]) => (v === undefined ? k in this.attrs : (k === 'type' ? this.type : this.attrs[k]) === v)); }
  matches(sel) { return sel.startsWith(':') ? false : parseSelector(sel).some((w) => this.fits(w)); }
  closest(sel) { for (let n = this; n instanceof Element; n = n.parentNode) if (n.matches(sel)) return n; return null; }
  getAttribute(k) { return this.attrs[k] ?? null; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  removeAttribute(k) { delete this.attrs[k]; }
  get name() { return this.attrs.name || ''; }
  get id() { return this.attrs.id || ''; }
  get placeholder() { return this.attrs.placeholder || ''; }
  get autocomplete() { return this.attrs.autocomplete || ''; }
  get type() { return this.attrs.type || (this.tagName === 'BUTTON' ? 'submit' : this.tagName === 'INPUT' ? 'text' : ''); }
  set type(v) { this.attrs.type = v; }
  get disabled() { return 'disabled' in this.attrs; }
  get readOnly() { return 'readonly' in this.attrs; }
  get maxLength() { return this.attrs.maxlength ? Number(this.attrs.maxlength) : -1; }
  get form() { return this.closest('form'); }
  get textContent() { return this.ownText + this.children.map((c) => c.textContent).join(''); }
  set textContent(v) { this.children = []; this.ownText = String(v); }
  get hiddenByStyle() { for (let n = this; n; n = n.parentElement || n.getRootNode().host) if (n.style.display === 'none') return true; return false; }
  get offsetParent() { return this.hiddenByStyle ? null : document.body; }
  get offsetWidth() { return this.getBoundingClientRect().width; }
  get offsetHeight() { return this.getBoundingClientRect().height; }
  getBoundingClientRect() {
    if (this.hiddenByStyle) return rectOf({ left: 0, top: 0, width: 0, height: 0 });
    if (this.tagName === 'OKEY-BADGE') return rectOf(Object.fromEntries(['left', 'top', 'width', 'height'].map((k) => [k, parseFloat(this.style[k]) || 0])));
    return rectOf(this.place || CONTAINER);
  }
  getClientRects() { return this.hiddenByStyle ? [] : [this.getBoundingClientRect()]; }
  attachShadow({ mode }) { const r = new ShadowRoot(this); if (mode === 'open') this.shadowRoot = r; return r; }
  focus() {
    const old = document.focused;
    if (old === this) return;
    old?.blur();
    document.focused = this;
    this.dispatchEvent(new FakeEvent('focus', { composed: true }));
    this.dispatchEvent(new FakeEvent('focusin', { bubbles: true, composed: true }));
  }
  blur() { if (document.focused !== this) return; document.focused = null; this.dispatchEvent(new FakeEvent('blur')); }
  click() { if (!this.disabled) this.dispatchEvent(new FakeEvent('click', { bubbles: true, composed: true })); }
}

class HTMLInputElement extends Element {
  constructor() { super('input'); this.typed = ''; }
  get value() { return this.typed; }
  set value(v) { this.typed = String(v); }
}

const activeIn = (root) => { let n = document.focused; while (n && n.getRootNode() !== root) n = n.getRootNode().host; return n || null; };
function topAt(root, x, y) {
  const hit = root.querySelectorAll('*').reverse().find((n) => {
    if (n.style.display === 'none' || n.style['pointer-events'] === 'none' || !(n.place || n.tagName === 'OKEY-BADGE')) return false;
    const r = n.getBoundingClientRect();
    return x >= r.left && x < r.right && y >= r.top && y < r.bottom;
  });
  if (hit) return hit;
  // Something inside a shadow root is reported as its host from the outside.
  return root.querySelectorAll('*').reverse().find((n) => n.shadowRoot && topAt(n.shadowRoot, x, y)) || null;
}

class ShadowRoot extends Node {
  constructor(host) { super(); this.host = host; this.nodeType = 11; }
  get activeElement() { return activeIn(this); }
  elementFromPoint(x, y) { return topAt(this, x, y); }
}

class Document extends Node {
  constructor() { super(); this.nodeType = 9; this.readyState = 'complete'; this.focused = null; }
  get activeElement() { return activeIn(this) || this.body; }
  createElement(tag) { return tag === 'input' ? new HTMLInputElement() : new Element(tag); }
  elementFromPoint(x, y) { return topAt(this, x, y); }
}

globalThis.document = new Document(); // so a test can build elements before it opens the page

/** Build elements: el('input', { type: 'password' }), el('div', {}, child, child), el('button', { text: 'Next' }). */
export function el(tag, { text = '', style = {}, place = null, value, ...attrs } = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  Object.assign(n.style, style);
  if (text) n.textContent = text;
  if (value !== undefined) n.value = value;
  if (['input', 'button', 'a'].includes(tag) || place) {
    n.place = place || { left: 100, top: (nextTop += 50), width: attrs.maxlength === '1' ? 40 : 240, height: 32 };
  }
  n.append(...kids);
  return n;
}

/** A host element whose children live in an open shadow root. */
export function shadow(tag, ...kids) {
  const host = el(tag);
  host.attachShadow({ mode: 'open' }).append(...kids);
  return host;
}

// The page that is open now.
let run = 0;

/**
 * Open a page with the content script running on it.
 * @param {import('node:test').TestContext} t its timers are faked, use `page.wait(ms)`
 * @param {() => Array<any>} build makes the page's elements
 * @param {{ login?: object|null, locked?: boolean, settings?: object, tab?: object }} [opts]
 *   reply: answers a message itself, or returns nothing to leave it to the normal answers
 *   tab: pass the same object to a second page to act as the next page in the same tab
 */
export async function openPage(t, build, { login = null, locked = false, settings = {}, tab = {}, reply = null } = {}) {
  observers = [];
  if (!tab.sessions) {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 });
    tab.sessions = createFillSessions(new MemoryStorage());
    tab.timers = { setTimeout, setInterval };
  }
  // Leaving a page stops its script, so timers of an earlier page in this tab do nothing.
  const id = ++run;
  for (const [name, real] of Object.entries(tab.timers)) globalThis[name] = (fn, ms) => real(() => { if (run === id) fn(); }, ms);
  const doc = new Document();
  const win = new Target();
  globalThis.document = doc;
  Object.assign(globalThis, {
    window: globalThis, top: globalThis, listeners: win.listeners, innerWidth: 1000, innerHeight: 100000, scrollX: 0, scrollY: 0,
    addEventListener: win.addEventListener, removeEventListener: win.removeEventListener, dispatchEvent: win.dispatchEvent,
    HTMLInputElement, Event: FakeEvent, InputEvent: FakeEvent, KeyboardEvent: FakeEvent, MouseEvent: FakeEvent,
    matchMedia: () => ({ matches: false }), requestAnimationFrame: (f) => setTimeout(f, 16),
    getComputedStyle: (n) => ({ display: 'block', visibility: 'visible', opacity: '1', overflow: 'visible', position: 'static', filter: 'none', ...n.style }),
    ResizeObserver: class { observe() {} disconnect() {} },
    MutationObserver: class {
      constructor(cb) { this.cb = cb; }
      observe(target) { observers.push({ target, cb: this.cb, owner: this }); }
      disconnect() { observers = observers.filter((o) => o.owner !== this); }
    },
    IntersectionObserver: class {
      constructor(cb) { this.cb = cb; }
      observe(target) { queueMicrotask(() => this.cb([{ target, isVisible: true, intersectionRatio: 1 }])); }
      unobserve() {} disconnect() {}
    },
  });

  const asked = []; // message types the page sent to the worker, in order
  const sent = []; // the same messages in full
  const answer = async (m) => {
    asked.push(m.type);
    sent.push(m);
    const own = reply?.(m);
    if (own) return own;
    switch (m.type) {
      case 'GET_SETTINGS': return { success: true, settings: { autoSubmitEnabled: true, autoFillSingleMatch: false, ...settings } };
      case 'GET_SITE_CREDENTIALS': return { success: true, locked, matches: login && !locked ? [{ id: 'L1', exact: true, oneClick: true }] : [], others: [] };
      case 'GET_CREDENTIAL_SECRET': return login ? { success: true, cred: { id: 'L1', hasTotp: !!login.totpCode, totpCode: null, ...login } } : { success: false };
      case 'SET_ACTIVE_FILLING_SESSION': await tab.sessions.set(1, 'https://site.test', m.cred, m); return { success: true };
      case 'GET_ACTIVE_FILLING_SESSION': return { success: true, session: await tab.sessions.get(1, 'https://site.test') };
      case 'CLEAR_ACTIVE_FILLING_SESSION': await tab.sessions.clear(1); return { success: true };
      default: return { success: true };
    }
  };
  globalThis.chrome = { runtime: { id: 'okey', sendMessage: answer, getURL: (p) => `chrome-extension://okey/${p}`, onMessage: { addListener() {} } } };

  const root = el('html');
  doc.documentElement = root;
  doc.append(root);
  doc.body = el('body');
  root.append(doc.body);
  doc.body.append(...build());

  const settle = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };
  const wait = async (ms) => { for (let left = ms; left > 0; left -= 50) { t.mock.timers.tick(Math.min(50, left)); await settle(); } };
  await import(`../src/extension/content/content.js?page=${id}`);
  await settle();

  const badges = () => doc.querySelectorAll('okey-badge');
  const badgeOf = (box) => {
    const b = box.getBoundingClientRect();
    return badges().find((n) => { const r = n.getBoundingClientRect(); return n.style.display !== 'none' && r.top >= b.top && r.bottom <= b.bottom && r.right <= b.right && r.left >= b.left; }) || null;
  };
  return {
    asked, sent, wait, badgeOf,
    count: (type) => asked.filter((x) => x === type).length,
    toasts: () => doc.querySelectorAll('div').filter((d) => d.className === 'okey-toast').map((d) => d.textContent),
    /** The user clicks into the box and then on the lock icon in it. */
    async clickIcon(box) {
      box.focus();
      await settle();
      const badge = badgeOf(box);
      if (!badge) throw new Error('No lock icon on this box');
      badge.dispatchEvent(new FakeEvent('click', { bubbles: true, composed: true, isTrusted: true }));
      await wait(1000);
    },
  };
}

/** Counts real presses on a button. */
export function presses(button) {
  const log = { count: 0 };
  button.addEventListener('click', () => { log.count++; });
  return log;
}
