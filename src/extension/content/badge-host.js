/**
 * The OKey badge lives in its own closed shadow root, so page CSS cannot reach its insides, and the
 * host's place and size are inline `!important`, which beats any page stylesheet. A page script can
 * still change the host; badgeLooksIntact() refuses the click then.
 *
 * State stays on the host (class `okey-badge-live`, `data-mode`) and the shadow CSS reads it.
 */

const FACE_CSS = `
.face {
  box-sizing: border-box; width: 100%; height: 100%;
  display: flex; align-items: center; justify-content: center;
  border-radius: 9px;
  background: rgba(255, 255, 255, 0.88);
  backdrop-filter: blur(10px) saturate(160%);
  -webkit-backdrop-filter: blur(10px) saturate(160%);
  border: 1px solid rgba(123, 104, 238, 0.4);
  box-shadow: 0 2px 10px rgba(28, 28, 46, 0.18);
  cursor: pointer;
  opacity: 0;
  transform: translateY(2px) scale(0.94);
  transition: opacity 0.18s cubic-bezier(.32,.72,0,1), transform 0.22s cubic-bezier(.34,1.56,.64,1), box-shadow 0.2s, border-color 0.2s;
}
:host(.okey-badge-live) .face { opacity: 1; transform: translateY(0) scale(1); }
:host(:hover) .face { border-color: rgba(123, 104, 238, 0.9); box-shadow: 0 4px 16px rgba(123, 104, 238, 0.45); transform: scale(1.1); }
:host(:active) .face { transform: scale(0.93); }
:host([data-mode='generate']) .face { border-color: rgba(139, 92, 246, 0.5); }
:host(:focus-visible) .face { outline: 2px solid #7b68ee; outline-offset: 2px; }
svg { display: block; }
`;

// Reset first, then the few values OKey owns. Order matters: `all` would undo anything set before it.
const HOST_BASE = [
  ['all', 'initial'], ['position', 'absolute'], ['z-index', '2147483646'], ['display', 'none'],
  ['box-sizing', 'border-box'], ['margin', '0'], ['padding', '0'], ['opacity', '1'],
  ['transform', 'none'], ['filter', 'none'], ['clip-path', 'none'], ['visibility', 'visible'],
  ['pointer-events', 'auto'], ['cursor', 'pointer'], ['outline', 'none'],
];

export function setHostStyle(host, props) {
  for (const [k, v] of props) host.style.setProperty(k, v, 'important');
}

/** @returns {HTMLElement} the host. Its insides are not reachable from the page. */
export function createBadgeHost(doc, svgMarkup) {
  const host = doc.createElement('okey-badge');
  host.className = 'okey-badge';
  setHostStyle(host, HOST_BASE);
  const root = host.attachShadow({ mode: 'closed' });
  const style = doc.createElement('style');
  style.textContent = FACE_CSS;
  const face = doc.createElement('div');
  face.className = 'face';
  face.innerHTML = svgMarkup;
  root.append(style, face);
  return host;
}
