/**
 * What the service worker tells a web page about saved logins.
 *
 * Two steps, so a page never sees a secret it did not earn:
 *   1. listSiteCredentials: names only (id, site, username). No password, no code.
 *   2. getCredentialSecret: the fill data for ONE login, after the user clicked it.
 *      A login that does not match the page's site is refused unless the user
 *      picked it by hand from the "other logins" list.
 */

import { ENTRY_TYPES } from '../../core/constants.js';
import { matchDomain } from '../../core/domain-matcher.js';
import { generateTOTP, isValidTotpSecret, totpOptions } from '../../core/totp.js';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Only https pages, plus local development. On http, anyone on the same network
 * can change the page, so a login must not be offered or filled there.
 */
export function isSecurePage(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || (u.protocol === 'http:' && LOCAL_HOSTS.has(u.hostname));
  } catch {
    return false;
  }
}

const summary = (e) => ({ id: e.id, siteName: e.siteName || e.domain, domain: e.domain, username: e.username });

/**
 * @param {import('../../core/vault.js').Vault} vault an unlocked vault
 * @param {string} url the page asking
 * @param {{ others?: boolean }} [opts] others: also the names of all other logins. Only for OKey's own picker frame,
 *   whose search needs them. A script on a web page has no use for them.
 */
export function listSiteCredentials(vault, url, { others = false } = {}) {
  if (!isSecurePage(url)) return { matches: [], others: [], insecure: true };
  const all = vault.getEntries({ type: 'password' });
  const ranked = matchDomain(url, all);
  const rankedIds = new Set(ranked.map((m) => m.id));
  return {
    // exact: the page's host is the login's own host (not a parent or sibling subdomain).
    // oneClick: the login was saved for this host or a parent domain ("google.com" on
    // accounts.google.com), so a click on the lock icon may fill it. A sibling (mail.google.com) may not.
    matches: ranked.map((m) => {
      const e = all.find((x) => x.id === m.id);
      return e && { ...summary(e), exact: m.confidence >= 95, oneClick: m.confidence >= 80 };
    }).filter(Boolean),
    others: others ? all.filter((e) => !rankedIds.has(e.id)).map(summary) : [],
  };
}

/**
 * The saved login that a typed or generated one belongs to, or null. Only logins for this very site count,
 * not those of a sibling subdomain. A 2FA code saved without a password counts too: the password goes into it.
 *
 * Without a user name OKey cannot know the account. On a sign-in page it can be anyone's, so only a login
 * that has no name either fits. On a page that changes a password it is the only login of the site.
 * @param {import('../../core/vault.js').Vault} vault an unlocked vault
 * @param {{ hostname: string, username: string, password?: string, changing?: boolean }} draft
 */
export function savedLoginFor(vault, { hostname, username, password = '', changing = false }) {
  const all = vault.getEntries().filter((e) => e.entryType === ENTRY_TYPES.PASSWORD || e.entryType === ENTRY_TYPES.TOTP);
  const here = matchDomain(`https://${hostname}`, all).filter((m) => m.confidence >= 80).map((m) => all.find((e) => e.id === m.id));
  const logins = here.filter((e) => e.entryType === ENTRY_TYPES.PASSWORD);
  const name = username.trim().toLowerCase();
  const called = (list) => list.filter((e) => e.username.trim().toLowerCase() === name);
  if (name) return called(logins)[0] || called(here)[0] || null;
  const known = password && logins.find((e) => e.password === password);
  if (known) return known;
  const fits = changing ? logins : called(logins);
  return fits.length === 1 ? fits[0] : null;
}

/** Put a typed password into a saved login. The old password stays in its history. */
export const updatePassword = (vault, id, password) => vault.updateEntry(id, { password, entryType: ENTRY_TYPES.PASSWORD });

/** Save a typed login as a new entry. addEntries finds a free name when there is a user name to add to it. */
export async function addTypedLogin(vault, { siteName, username, ...rest }) {
  const taken = new Set(vault.getEntries().map((e) => e.siteName.trim().toLowerCase()));
  let name = siteName;
  if (!username) for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${siteName} (${n})`;
  const { failed } = await vault.addEntries([{ ...rest, siteName: name, username, entryType: ENTRY_TYPES.PASSWORD }]);
  if (failed.length) throw new Error(failed[0].message);
}

/**
 * @param {import('../../core/vault.js').Vault} vault an unlocked vault
 * @param {string} url the page asking
 * @param {string} id the login the user clicked
 * @param {{ picked?: boolean }} [opts] picked: the user chose it from "other logins"
 */
export async function getCredentialSecret(vault, url, id, { picked = false } = {}) {
  if (!isSecurePage(url)) throw Object.assign(new Error('OKey does not fill on pages that are not https'), { code: 'INSECURE' });
  const e = vault.getEntries({ type: 'password' }).find((x) => x.id === id);
  if (!e) throw Object.assign(new Error('Login not found'), { code: 'NOT_FOUND' });
  if (!picked && !matchDomain(url, [e]).length) {
    throw Object.assign(new Error('This login does not match this site'), { code: 'NO_MATCH' });
  }
  // Made now, not when the list was drawn, so the code is current when it is filled.
  const totpCode = e.totpSecret && isValidTotpSecret(e.totpSecret)
    ? (await generateTOTP(e.totpSecret, totpOptions(e)).catch(() => null))?.code || null
    : null;
  return { id: e.id, username: e.username, password: e.password, hasTotp: !!e.totpSecret, totpCode };
}
