/**
 * OKey: Vault health dashboard view (shared by extension popup and PWA).
 * All checks run on device. Each row opens the entry directly.
 */

import { analyzeVaultHealth } from '../../core/vault-health.js';
import { checkPasswordsForBreaches } from '../../core/breach-check.js';
import { findDuplicateEntries, mergeDuplicateEntries } from '../../core/import-export.js';
import { t } from '../../core/i18n.js';
import { STORAGE_KEYS } from '../../core/constants.js';
import { h, clear, toast, confirmModal } from '../../ui/kit.js';
import { I } from '../../ui/icons.js';
import { ctx, shell, setView, saveSettings, scheduleSync, rerender } from '../../ui/app-core.js';

function healthRow(item, detail, tone = 'warn') {
  return h('button', {
    type: 'button',
    class: 'ok-health-row',
    onclick: () => setView('detail', item.id),
  },
    h('div', { class: 'ok-health-main' },
      h('span', { class: 'ok-health-title', text: item.title }),
      item.sub ? h('span', { class: 'ok-health-sub', text: item.sub }) : null),
    detail ? h('span', { class: `ok-health-badge ok-health-${tone}`, text: detail }) : null);
}

function healthSection(title, count, rows) {
  if (!rows.length) return null;
  return [
    h('div', { class: 'ok-group-title ok-health-section-head' },
      h('span', { text: title }),
      h('span', { class: 'ok-health-count', text: String(count) })),
    h('div', { class: 'ok-group' }, ...rows),
  ];
}

export function renderHealth(c, root) {
  const report = analyzeVaultHealth(ctx.vault.getEntries());
  const { header, footer } = shell({ title: t('health.title'), back: () => setView('settings') });

  const body = h('main', { class: 'ok-body' });

  const summaryTone = report.score >= 85 ? 'ok' : report.score >= 60 ? 'warn' : 'danger';
  const summaryText = report.issueCount === 0
    ? `All ${report.total} item${report.total === 1 ? '' : 's'} passed every check.`
    : `${report.issueCount} issue${report.issueCount === 1 ? '' : 's'} across ${report.total} item${report.total === 1 ? '' : 's'}. Checked locally.`;

  // With no logins there is nothing to score.
  if (report.total > 0) body.append(h('div', { class: 'ok-health-summary' },
    h('div', { class: `ok-health-score ok-health-${summaryTone}`, text: `${report.score}` }),
    h('div', { class: 'ok-health-summary-copy' },
      h('div', { class: 'ok-health-summary-title', text: report.issueCount === 0 ? 'Looking good' : 'Needs attention' }),
      h('div', { class: 'ok-health-summary-sub', text: summaryText }))));

  if (report.total === 0) {
    body.append(h('div', { class: 'ok-empty' },
      h('div', { class: 'ok-empty-art', html: I.shield }),
      h('h3', { text: 'Nothing to check yet' }),
      h('p', { text: 'Save a login and OKey will check its strength, reuse, age, 2FA, and domain here.' }),
      h('button', { type: 'button', class: 'nb-btn nb-btn-primary', text: 'Add your first item', onclick: () => setView('edit') })));
    root.append(header, body, footer);
    return;
  }

  if (report.issueCount === 0) {
    body.append(h('div', { class: 'ok-empty' },
      h('div', { class: 'ok-empty-art', html: I.shield }),
      h('h3', { text: t('health.allClear') }),
      h('p', { text: 'No weak, reused, or old passwords found. Every login has a domain.' })));
    body.append(buildDuplicateSection(), buildBreachSection(), ...twoFactorTip(report.missingTotp));
    root.append(header, body, footer);
    return;
  }

  const reusedRows = report.reused.flatMap((group) =>
    group.entries.map((item) => healthRow(item, `Used ${group.count}x`, 'danger')));

  const sections = [
    healthSection('Weak passwords', report.weak.length, report.weak.map((item) => healthRow(item, item.label, item.label === 'Weak' ? 'danger' : 'warn'))),
    healthSection('Reused passwords (groups)', report.reused.length, reusedRows),
    healthSection('Old passwords (180+ days)', report.old.length, report.old.map((item) => healthRow(item, `${item.ageDays}d`, 'warn'))),
    healthSection('No domain', report.missingDomain.length, report.missingDomain.map((item) => healthRow(item, 'Missing', 'muted'))),
  ];

  for (const part of sections) {
    if (part) body.append(...part);
  }

  body.append(buildDuplicateSection(), buildBreachSection(), ...twoFactorTip(report.missingTotp));
  root.append(header, body, footer);
}

/** A tip, not an issue: OKey cannot know which sites offer 2FA. */
function twoFactorTip(items) {
  const section = healthSection('Could add 2FA', items.length, items.map((item) => healthRow(item, 'Optional', 'muted')));
  if (!section) return [];
  const [title, rows] = section;
  return [title, h('p', { class: 'nb-muted', style: { fontSize: 'var(--nb-fs-xs)', margin: '0 6px 8px' }, text: 'Not counted in the score. Worth adding where the website offers it. Skip it if your code is in another app.' }), rows];
}

function buildDuplicateSection() {
  const groups = findDuplicateEntries(ctx.vault.getEntries());
  if (!groups.length) return h('div', {});
  const rows = groups.map((g) => h('div', { class: 'ok-setting-row', style: { gap: '8px' } },
    h('div', { class: 'ok-health-main', style: { flex: '1', minWidth: '0' } },
      h('span', { class: 'ok-health-title', text: `${g.domain} (${g.count}x)` }),
      h('span', { class: 'ok-health-sub', text: g.username })),
    h('button', {
      type: 'button',
      class: 'nb-btn nb-btn-glass nb-btn-sm',
      text: 'Merge',
      onclick: async (ev) => {
        const btn = ev.currentTarget;
        if (btn.disabled) return;
        const ok = await confirmModal(
          `Merge ${g.count} logins for ${g.domain} (${g.username})? Keeps the newest password and merges unique tags, notes, and custom fields.`,
          { confirmLabel: 'Merge' },
        );
        if (!ok) return;
        btn.disabled = true;
        try {
          let merged = g.primary;
          for (const dup of g.duplicates) merged = mergeDuplicateEntries(merged, dup);
          await ctx.vault.updateEntry(g.primary.id, merged, { replaces: g.duplicates.map((d) => d.id) });
          scheduleSync();
          toast('Duplicates merged', 'success');
          rerender();
        } catch (err) {
          btn.disabled = false;
          toast(err?.message || 'Could not merge duplicates', 'error');
        }
      },
    })));
  return h('div', {}, ...healthSection(t('health.duplicates'), groups.length, rows));
}

function buildBreachSection() {
  const slot = h('div', {});
  let busy = false;
  let runToken = 0;

  async function turnOff() {
    runToken++;
    busy = false;
    try {
      await saveSettings({ breachCheckEnabled: false });
      await ctx.store.remove(STORAGE_KEYS.BREACH_CACHE);
      toast('Breach check turned off and cache cleared', 'info');
      paint();
    } catch (e) {
      toast(e?.message || 'Could not turn off breach check', 'error');
    }
  }

  async function runCheck(cardBody, { again = false } = {}) {
    if (busy) return;
    busy = true;
    const token = ++runToken;
    clear(cardBody);
    cardBody.append(h('div', { class: 'ok-setting-row' },
      h('span', { class: 'nb-muted', style: { fontSize: 'var(--nb-fs-sm)' }, text: 'Checking hashes privately…' })));
    try {
      const res = await checkPasswordsForBreaches(ctx.vault.getEntries(), { store: ctx.store, again });
      if (token !== runToken) return;
      // User may have turned breach checks off while the network request was running.
      if (!ctx.settings.breachCheckEnabled) {
        await ctx.store.remove(STORAGE_KEYS.BREACH_CACHE).catch(() => {});
        return;
      }
      clear(cardBody);
      if (!res.breached.length) {
        cardBody.append(h('div', { class: 'ok-setting-row' },
          h('span', { style: { fontSize: 'var(--nb-fs-sm)' }, text: `Checked ${res.checkedCount} unique password${res.checkedCount === 1 ? '' : 's'}. None found in known breaches.` })));
      } else {
        for (const item of res.breached) {
          cardBody.append(healthRow(item, `${item.count.toLocaleString()} hits`, 'danger'));
        }
      }
      cardBody.append(h('div', { class: 'ok-setting-row', style: { gap: '8px' } },
        h('button', { type: 'button', class: 'nb-btn nb-btn-glass nb-btn-sm', text: 'Check again', onclick: () => runCheck(cardBody, { again: true }) }),
        h('div', { class: 'nb-spacer' }),
        h('button', { type: 'button', class: 'nb-btn nb-btn-ghost nb-btn-sm', text: 'Turn off', onclick: turnOff })));
    } catch (e) {
      if (token !== runToken) return;
      if (!ctx.settings.breachCheckEnabled) { await ctx.store.remove(STORAGE_KEYS.BREACH_CACHE).catch(() => {}); return; }
      clear(cardBody);
      cardBody.append(
        h('div', { class: 'ok-setting-row' },
          h('span', { style: { fontSize: 'var(--nb-fs-sm)', color: 'var(--nb-danger)' }, text: e?.message || 'Breach check failed. Check your connection.' })),
        h('div', { class: 'ok-setting-row' },
          h('button', { type: 'button', class: 'nb-btn nb-btn-glass nb-btn-sm', text: 'Retry', onclick: () => runCheck(cardBody) })));
    } finally {
      if (token === runToken) busy = false;
    }
  }

  function paint() {
    clear(slot);
    const card = h('div', { class: 'ok-group' });
    slot.append(h('div', { class: 'ok-group-title', text: 'Breach check (optional)' }), card);
    if (!ctx.settings.breachCheckEnabled) {
      card.append(
        h('div', { style: { padding: '12px 16px 8px', fontSize: 'var(--nb-fs-sm)', color: 'var(--nb-text-mut)', lineHeight: '1.5' },
          text: 'Off by default. If you turn this on, only the first 5 characters of each password SHA-1 hash are sent to Have I Been Pwned. Your real password never leaves this device. Results are cached locally for 7 days.' }),
        h('div', { class: 'ok-setting-row' },
          h('button', { type: 'button', class: 'nb-btn nb-btn-primary nb-btn-sm', text: 'Turn on and check', onclick: async (ev) => {
            const btn = ev.currentTarget;
            if (btn.disabled || busy) return;
            btn.disabled = true;
            try {
              await saveSettings({ breachCheckEnabled: true });
              const nextCard = paint();
              runCheck(nextCard);
            } catch (e) {
              btn.disabled = false;
              toast(e?.message || 'Could not enable breach check', 'error');
            }
          } })));
      return card;
    }
    card.append(
      h('div', { class: 'ok-setting-row', style: { gap: '8px' } },
        h('span', { class: 'nb-muted nb-spacer', style: { fontSize: 'var(--nb-fs-xs)' }, text: 'Uses 5-character SHA-1 prefix checks via Have I Been Pwned.' }),
        h('button', { type: 'button', class: 'nb-btn nb-btn-primary nb-btn-sm', text: 'Run check', onclick: () => runCheck(card) }),
        h('button', { type: 'button', class: 'nb-btn nb-btn-ghost nb-btn-sm', text: 'Turn off', onclick: turnOff })));
    return card;
  }

  paint();
  return slot;
}
