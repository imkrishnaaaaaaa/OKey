/**
 * The OKey screen that opens over another Android app and hands it one login.
 * The app asks through Android's autofill service (OKeyAutofillService.java). The vault
 * is opened here, with the same lock screen as always, so the Java code never sees its key.
 *
 * Which logins are offered:
 *  - A known browser says which website is open, so the logins of that website.
 *  - Any other app could lie about a website, so it is not asked. The user picks a login
 *    once, and OKey remembers it for exactly that app: package name plus signing key.
 */
import { h, clear, toast } from '../ui/kit.js';
import { ctx } from '../ui/app-core.js';
import { ENTRY_TYPES, STORAGE_KEYS } from '../core/constants.js';
import { matchDomain } from '../core/domain-matcher.js';
import { generateTOTP } from '../core/totp.js';

/**
 * @param {{ appName: string, packageName: string, cert: string, domain: string, scheme: string, fields: string[] }} request
 * @param {{ autofillFinish: (values: object) => Promise<void> }} plugin
 * @returns {(c: object, root: HTMLElement) => void} a screen for configureShell({ picker })
 */
export function autofillPicker(request, plugin) {
  const hasCert = typeof request.cert === 'string' && request.cert.length > 0;
  const appKey = hasCert ? `${request.packageName}|${request.cert}` : '';
  const where = request.domain || request.appName;
  let finished = false;

  const finish = (values) => {
    if (finished) return;
    finished = true;
    plugin.autofillFinish(values);
  };
  const cancelBtn = () => h('button', { type: 'button', class: 'nb-btn nb-btn-ghost nb-btn-block', style: { marginTop: '10px' }, text: 'Cancel', onclick: () => finish({}) });

  const logins = () => ctx.vault.getEntries()
    .filter((e) => (e.entryType === ENTRY_TYPES.PASSWORD || e.entryType === ENTRY_TYPES.TOTP) && (request.fields.includes('code') && request.fields.length === 1 ? e.totpSecret : true));
  const links = async () => (await ctx.store.get(STORAGE_KEYS.APP_LINKS))[STORAGE_KEYS.APP_LINKS] || {};

  async function choose(entry) {
    const values = {};
    if (request.fields.includes('username')) values.username = entry.username || '';
    if (request.fields.includes('password')) values.password = entry.password || '';
    if (request.fields.includes('code') && entry.totpSecret) {
      values.code = (await generateTOTP(entry.totpSecret, { digits: entry.totpDigits, period: entry.totpPeriod, algorithm: entry.totpAlgorithm })).code;
    }
    // A failed write must not stop the fill. OKey asks again next time. Never save without a signing certificate.
    if (!request.domain && hasCert) await ctx.store.set({ [STORAGE_KEYS.APP_LINKS]: { ...await links(), [appKey]: entry.id } }).catch(() => {});
    finish(values);
  }

  async function show(root) {
    if (!ctx.vault.isUnlocked()) {
      root.append(h('div', { class: 'ok-fullscreen', style: { justifyContent: 'center', textAlign: 'center' } },
        h('p', { text: 'Open OKey first and make or restore your vault. Then it can fill in other apps.' }), cancelBtn()));
      return;
    }
    const all = logins();
    const linked = !request.domain && hasCert ? (await links())[appKey] : null;
    let offered = request.domain
      ? matchDomain(`${request.scheme || 'https'}://${request.domain}`, all).map((m) => all.find((e) => e.id === m.id))
      : all.filter((e) => e.id === linked);
    const unknownApp = !request.domain && !offered.length;
    if (unknownApp) offered = all;

    const list = h('div', {});
    const search = h('input', { class: 'nb-input', type: 'search', placeholder: 'Search logins…', 'aria-label': 'Search logins', style: { marginBottom: '12px' } });
    search.hidden = !unknownApp;
    const showAll = h('button', { type: 'button', class: 'nb-btn nb-btn-ghost nb-btn-block', text: 'Show all logins', onclick: () => {
      offered = all; search.hidden = false; showAll.hidden = true; paint();
    } });
    showAll.hidden = offered.length === all.length;

    function paint() {
      const q = (search.value || '').trim().toLowerCase();
      const hits = offered.filter((e) => [e.siteName, e.nickname, e.domain, e.username].join(' ').toLowerCase().includes(q));
      clear(list);
      if (!hits.length) list.append(h('p', { class: 'nb-muted', text: q ? 'Nothing found.' : `No login saved for ${where}.` }));
      for (const e of hits) {
        const title = e.nickname || e.siteName || e.domain || 'Untitled';
        const pick = () => choose(e).catch(() => toast('Could not fill this login', 'error'));
        list.append(h('div', { class: 'ok-entry glass card' },
          h('button', { type: 'button', class: 'ok-entry-open', 'aria-label': `${title}, ${e.username || e.domain}`, onclick: pick },
            h('div', { class: 'ok-entry-main' },
              h('div', { class: 'ok-entry-title', text: title }),
              h('span', { class: 'ok-entry-sub', text: e.username || e.domain })))));
      }
    }
    search.addEventListener('input', paint);

    root.append(
      h('header', { class: 'ok-header' }, h('h1', { style: { fontSize: 'var(--nb-fs-lg)', margin: '0' }, text: `Fill in ${where}` })),
      h('main', { class: 'ok-body' },
        unknownApp ? h('div', { class: 'ok-warn-box', text: hasCert
          ? `OKey has not filled in ${request.appName} before. Only pick a login that belongs to it. OKey remembers your choice.`
          : `OKey could not verify ${request.appName}'s signature, so your choice will not be remembered.` }) : null,
        request.scheme === 'http' ? h('div', { class: 'ok-warn-box', text: 'This page is not encrypted. Others on the same network could read what you fill in.' }) : null,
        search, list, showAll, cancelBtn()));
    paint();
  }

  return (_c, root) => { show(root).catch(() => finish({})); };
}
