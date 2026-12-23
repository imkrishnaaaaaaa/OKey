import { parentElementAcross } from './deep-dom.js';

/**
 * Can the user really see and click this box? OKey fills a box only when they can.
 * A page can hide a password box on purpose, so every ancestor is checked, not only the box:
 * opacity multiplies down the chain, a hidden or display:none parent hides the box, an
 * overflow clip can push it out of view, and it must not sit far off the page. Last, whatever is
 * on top of the box's centre must be the box (or part of it), so a click would reach it.
 *
 * `api` lets tests run this without a browser: style(el), rect(el), parent(el), contains(a, b),
 * at(x, y) and view { w, h, scrollX, scrollY }.
 */
export function isReallyVisible(el, api, { minWidth = 20, minHeight = 8 } = {}) {
  const r = api.rect(el);
  if (r.width < minWidth || r.height < minHeight) return false;
  const { w, h, scrollX, scrollY } = api.view;
  // Far outside the page (left: -5000px). Below the fold is normal, so only left, right and above count.
  if (r.right + scrollX <= 0 || r.left + scrollX >= w + scrollX + 50 || r.bottom + scrollY <= 0) return false;

  let opacity = 1;
  for (let n = el; n; n = api.parent(n)) {
    const s = api.style(n);
    if (s.display === 'none' || s.visibility === 'hidden' || s.visibility === 'collapse') return false;
    opacity *= Number(s.opacity);
    if (opacity < 0.1) return false;
    // A clipping ancestor: the box must overlap its area.
    if (n !== el && s.overflow !== 'visible' && s.overflow !== '') {
      const c = api.rect(n);
      if (r.right <= c.left || r.left >= c.right || r.bottom <= c.top || r.top >= c.bottom) return false;
    }
  }

  // Something else drawn over the box would take the click. Only checkable when the centre is in view.
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  if (cx >= 0 && cx < w && cy >= 0 && cy < h) {
    const top = api.at(cx, cy);
    if (top && top !== el && !api.contains(el, top)) return false;
  }
  return true;
}

// The badge is 18 or 22 px, 1.1 times that on hover. Anything bigger was stretched by the page.
const BADGE_MAX_PX = 30;

/**
 * May a click on the badge count? A page can stretch the badge over its own "Continue" button, or make
 * it see-through, so the user clicks it without knowing. The badge must keep its own size, be seen
 * (no faint opacity on it or a parent, no filter on it) and be the thing on top.
 */
export function badgeLooksIntact(el, api) {
  const r = api.rect(el);
  if (r.width > BADGE_MAX_PX || r.height > BADGE_MAX_PX) return false;
  const f = api.style(el).filter;
  if (f && f !== 'none') return false;
  return isReallyVisible(el, api, { minWidth: 12, minHeight: 12 });
}

/** The browser's side of `api`. */
export const pageApi = () => ({
  style: (n) => getComputedStyle(n),
  rect: (n) => n.getBoundingClientRect(),
  parent: parentElementAcross,
  // An input inside a shadow root is reported as its host by elementFromPoint, so the host counts too.
  // A floating label drawn over the box counts as the box, because a click on a label goes to its input.
  contains: (a, b) => a.contains(b) || ((h) => !!h && (h === b || h.contains(b)))(a.getRootNode?.().host)
    || (!!b.closest && b.closest('label')?.control === a),
  at: (x, y) => {
    let top = document.elementFromPoint(x, y);
    // From outside, everything in a shadow root is reported as its host. Ask the root what is really on top.
    for (let inner; (inner = top?.shadowRoot?.elementFromPoint(x, y)) && inner !== top;) top = inner;
    return top;
  },
  view: { w: innerWidth, h: innerHeight, scrollX: scrollX, scrollY: scrollY },
});

const PANEL_VISIBLE_MS = 300;

/**
 * Has the browser said the panel was visible for long enough? `since` is when it last became visible
 * (the browser's own check, which a page's styles cannot fake), or null/0 when it is not.
 */
export function visibleLongEnough(since, now) {
  return !!since && now - since >= PANEL_VISIBLE_MS;
}
