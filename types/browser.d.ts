/** Browser features that TypeScript's own library does not describe. */

/** Put in by build.mjs. Missing when src/pwa/sw.js runs without the build. */
declare const __BUILD_ID__: string | undefined;

/** IntersectionObserver v2: the browser itself says if an element is really visible. */
interface IntersectionObserverInit { trackVisibility?: boolean; delay?: number }
interface IntersectionObserverEntry { readonly isVisible?: boolean }

interface Navigator { readonly userAgentData?: { readonly platform?: string } }
