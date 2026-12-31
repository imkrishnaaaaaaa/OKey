/**
 * OKey Core: the texts of the app by key (English only).
 *
 * An unknown key gives back the key itself, so the UI never renders `undefined`.
 */
import { EN } from './locales/en.js';

/** @param {string} key */
export const t = (key) => EN[key] ?? key;
