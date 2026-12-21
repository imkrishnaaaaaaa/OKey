/**
 * OKey — Core: Domain extraction & credential matching
 *
 * Extracts a registrable domain (eTLD+1) and ranks stored credentials by how
 * confidently they match the current page. Supports optional glob URL
 * `matchPatterns` for path-scoped matches (e.g. "site.com/admin/*").
 *
 * The registrable domain comes from the Public Suffix List (tldts) with private
 * suffixes on, so hosting domains such as github.io or vercel.app count as
 * suffixes. Without that, one user's site would look like the same site as
 * another user's and be offered their login.
 */

import { parse } from 'tldts';
import { APP } from './constants.js';

const PSL = { allowPrivateDomains: true };

/**
 * Registrable domain of a lowercase hostname. IPs and localhost are their own
 * domain. Null when the host is itself a public suffix (github.io, co.uk, com).
 */
function registrable(hostname) {
  if (hostname === 'localhost' || hostname.includes(':') || /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname)) return hostname;
  return parse(hostname, PSL).domain;
}

/**
 * Extract the registrable domain (eTLD+1) from a URL or hostname.
 * @param {string} input URL or bare hostname
 * @returns {string|null}
 */
export function extractDomain(input) {
  let hostname = input;
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(input)) hostname = new URL(input).hostname;
    else hostname = new URL('https://' + input).hostname;
  } catch {
    return null;
  }
  hostname = hostname.toLowerCase().replace(/\.$/, '');
  if (!hostname) return null;
  return registrable(hostname) ?? hostname;
}

/**
 * Normalize a domain string for storage (strip scheme, path, port, leading www).
 * @param {string} input
 * @returns {string}
 */
export function normalizeDomain(input) {
  if (!input) return '';
  const cleaned = String(input).trim().replace(/^\*\./, '');
  let host;
  try {
    host = new URL(cleaned.includes('://') ? cleaned : 'https://' + cleaned).hostname.toLowerCase();
  } catch {
    host = cleaned.toLowerCase().replace(/^(https?:\/\/)?/, '').replace(/^\*\./, '').replace(/[/:?#].*$/, '');
  }
  return host.replace(/^\*\./, '').replace(/^www\./, '').replace(/\.$/, '').trim();
}

/**
 * The https address to open for a saved login, or null when the saved domain is not a plain host name.
 * Only letters, digits, dots and hyphens pass, so a saved value cannot carry a user name, a port or a script.
 */
export function loginUrl(domain) {
  const raw = String(domain ?? '').trim().replace(/^https?:\/\//i, '');
  const hostPart = raw.split(/[/?#]/)[0];
  if (!/^[a-z0-9.-]+$/i.test(hostPart)) return null;
  const host = normalizeDomain(hostPart);
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) return null;
  if (/^\d+(\.\d+)+$/.test(host)) return null; // an IP address
  return 'https://' + host;
}

/** Friendly hostname for display: the subdomain plus the name, without the suffix. */
export function getDisplayDomain(url) {
  try {
    const host = new URL(url.includes('://') ? url : 'https://' + url).hostname.toLowerCase()
      .replace(/^www\./, '').replace(/\.$/, '');
    const { subdomain, domainWithoutSuffix } = parse(host, PSL);
    return subdomain && domainWithoutSuffix ? `${subdomain}.${domainWithoutSuffix}` : host;
  } catch {
    return url;
  }
}

/**
 * Build a short, clean site name from a tab title (or domain fallback).
 * Capped at `maxLen` (default `APP.MAX_SITE_NAME_LENGTH`).
 */
export function suggestSiteName(title, domain = '', maxLen = APP.MAX_SITE_NAME_LENGTH) {
  const fromTitle = String(title || '').split(/\s*[|—–]\s*|\s+-\s+/)[0].trim();
  if (fromTitle) return fromTitle.slice(0, maxLen).trim();
  const host = normalizeDomain(domain);
  if (!host) return '';
  const name = getDisplayDomain(host).split('.')[0] || host;
  return name.slice(0, maxLen).trim();
}

/**
 * Convert a glob pattern ("site.com/login/*") to a RegExp anchored to a
 * scheme-less "host/path" string. `*` matches within a segment span, not `/`
 * unless trailing `/*` (then it spans everything).
 * @param {string} pattern
 * @returns {RegExp}
 */
function globToRegExp(pattern) {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  const body = escaped.replace(/\*/g, '.*');
  return new RegExp('^' + body + '$', 'i');
}

/**
 * Match a URL against stored entries; returns matches sorted by confidence desc.
 * @param {string} url current page URL
 * @param {Array<{id:string, domain:string, matchPatterns?:string[]}>} entries
 * @returns {Array<{id:string, domain:string, confidence:number}>}
 */
export function matchDomain(url, entries) {
  let hostname;
  let normHostPath;
  try {
    const u = new URL(url.includes('://') ? url : 'https://' + url);
    hostname = u.hostname.toLowerCase();
    normHostPath = (hostname.replace(/^www\./, '') + u.pathname).replace(/\/$/, '');
  } catch {
    return [];
  }
  const root = extractDomain(url);
  if (!root) return [];

  const matches = [];
  for (const entry of entries) {
    if (!entry || !entry.domain) continue;
    const entryDomain = normalizeDomain(entry.domain);
    // A dotless entry domain ("com") would match every site under that TLD —
    // only "localhost" is a legitimate dotless host (revamp M8).
    if (!entryDomain.includes('.') && entryDomain !== 'localhost') continue;
    // A login saved on a shared suffix itself ("github.io") would be offered on
    // every site under it. Skip it, like the dotless case above.
    if (registrable(entryDomain) === null) continue;
    let confidence = 0;

    // Highest precedence: explicit path pattern match. The pattern's host
    // part must actually belong to the current site, so "site.com*" can
    // never bless "site.com.evil.com" (revamp M8).
    if (Array.isArray(entry.matchPatterns)) {
      for (const pat of entry.matchPatterns) {
        const normPat = String(pat || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '');
        if (!normPat) continue;
        const patHost = normPat.split('/')[0].replace(/\*/g, '').replace(/^\.+/, '') || '';
        const patRoot = patHost ? registrable(patHost) : null;
        const sameSite = patRoot && (patRoot === root || hostname.endsWith('.' + patRoot));
        if (!sameSite) continue;
        const candidates = [normPat];
        if (normPat.endsWith('/*')) candidates.push(normPat.slice(0, -2));
        if (normPat.startsWith('*.')) {
          const bare = normPat.slice(2);
          candidates.push(bare);
          if (bare.endsWith('/*')) candidates.push(bare.slice(0, -2));
        }
        if (candidates.some((p) => globToRegExp(p).test(normHostPath))) {
          confidence = Math.max(confidence, 100);
          break;
        }
      }
    }
    if (hostname === entryDomain || hostname.replace(/^www\./, '') === entryDomain) {
      confidence = Math.max(confidence, 95);
    } else if (root === entryDomain) {
      confidence = Math.max(confidence, 88);
    } else if (hostname.endsWith('.' + entryDomain)) {
      confidence = Math.max(confidence, 80);
    } else if (entryDomain.endsWith('.' + root)) {
      confidence = Math.max(confidence, 70);
    }

    if (confidence > 0) matches.push({ id: entry.id, domain: entry.domain, confidence });
  }
  matches.sort((a, b) => b.confidence - a.confidence || a.domain.localeCompare(b.domain));
  return matches;
}
