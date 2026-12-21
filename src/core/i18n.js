/**
 * OKey Core: Lightweight i18n helper (zero dependencies, English default).
 *
 * Unknown keys fall back to English, then to the key string itself so the UI
 * never renders `undefined`.
 */
import { EN } from './locales/en.js';

const catalogs = new Map([['en', EN]]);
let currentLocale = 'en';

export function registerLocale(locale, messages) {
  if (!locale || typeof locale !== 'string' || !messages || typeof messages !== 'object') return;
  catalogs.set(locale.toLowerCase(), Object.freeze({ ...messages }));
}

export function setLocale(locale) {
  const code = String(locale || 'en').toLowerCase();
  if (catalogs.has(code)) {
    currentLocale = code;
    return currentLocale;
  }
  const base = code.split('-')[0];
  currentLocale = catalogs.has(base) ? base : 'en';
  return currentLocale;
}

export function getLocale() {
  return currentLocale;
}

export function listLocales() {
  return [...catalogs.keys()];
}

/**
 * Look up a translated string and interpolate `{name}` placeholders.
 * @param {string} key
 * @param {Record<string, string|number>} [params]
 * @param {string} [locale]
 */
export function t(key, params = null, locale = currentLocale) {
  const code = String(locale || 'en').toLowerCase();
  const base = code.split('-')[0];
  const raw =
    catalogs.get(code)?.[key] ??
    catalogs.get(base)?.[key] ??
    EN[key] ??
    key;
  if (!params || typeof params !== 'object') return raw;
  return String(raw).replace(/\{(\w+)\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match,
  );
}
