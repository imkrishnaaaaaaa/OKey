/**
 * Are we inside the OKey Android app? Capacitor puts `window.Capacitor` in the page
 * before our code runs. In a browser and in the extension there is none.
 */
export function isNativeApp(win = globalThis) {
  try { return !!(/** @type {any} */ (win))?.Capacitor?.isNativePlatform?.(); } catch { return false; }
}

/**
 * Our own Android code (OKeyNativePlugin.java), or null outside the app.
 * @returns {any}
 */
export const nativePlugin = (win = globalThis) => (isNativeApp(win) ? (/** @type {any} */ (win)).Capacitor.Plugins?.OKeyNative ?? null : null);
