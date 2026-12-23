/**
 * Look through open shadow roots. Sites built from web components keep their boxes and
 * buttons in shadow roots, which document.querySelectorAll does not enter.
 * Closed shadow roots stay closed: the site chose to hide them from every script.
 */

/** Every open shadow root under `root`, nested ones too, in page order. */
export function openShadowRoots(root) {
  const out = [];
  const visit = (n) => {
    if (!n.shadowRoot) return;
    out.push(n.shadowRoot, ...openShadowRoots(n.shadowRoot));
  };
  if (root.nodeType === 1) visit(root);
  root.querySelectorAll?.('*').forEach(visit);
  return out;
}

/** querySelectorAll that also searches open shadow roots. */
export function deepQueryAll(root, selector) {
  return [root, ...openShadowRoots(root)].flatMap((r) => [...(r.querySelectorAll?.(selector) || [])]);
}

/** The next node up. From the top of a shadow root this is the root itself, then its host element. */
export function parentAcross(n) {
  return n.parentElement || (n.parentNode?.nodeType === 11 ? n.parentNode : n.nodeType === 11 ? n.host : null) || null;
}

/** The parent element, stepping over shadow roots, for checks that read styles. */
export function parentElementAcross(n) {
  const p = parentAcross(n);
  return p?.nodeType === 11 ? p.host : p;
}
