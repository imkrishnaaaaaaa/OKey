/**
 * OKey Core: the texts of the app by key (English only).
 *
 * An unknown key gives back the key itself, so the UI never renders `undefined`.
 */
import { EN } from './locales/en.js';

/**
 * Look up a text and fill in `{name}` placeholders.
 * @param {string} key
 * @param {Record<string, string|number>} [params]
 */
export function t(key, params = null) {
  const raw = EN[key] ?? key;
  if (!params || typeof params !== 'object') return raw;
  return String(raw).replace(/\{(\w+)\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match,
  );
}
