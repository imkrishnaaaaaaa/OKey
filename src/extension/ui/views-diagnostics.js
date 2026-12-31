/**
 * OKey UI: Opt-in local diagnostics screen (#/diagnostics).
 * Shows safe counters only. Never displays secrets, domains, or raw messages.
 */
import { buildDiagnosticsSnapshot, clearDiagnosticsLog } from '../../core/diagnostics.js';
import { t } from '../../core/i18n.js';
import { h, clear, switchRow, toast } from '../../ui/kit.js';
import { ctx, shell, setView, saveSettings, rerender } from '../../ui/app-core.js';

function formatBytes(n) {
  if (!n) return '0 B';
  if (n < 1024) return `${n} B`;
  return `${(n / 1024).toFixed(1)} KB`;
}

export function renderDiagnostics(c, root) {
  const body = h('div', { class: 'nb-col', style: { gap: '12px' } });
  const statsWrap = h('div', { class: 'ok-group glass' });

  const toggle = switchRow(
    t('diagnostics.enable'),
    !!ctx.settings.diagnosticsEnabled,
    async (enabled) => {
      try {
        await saveSettings({ diagnosticsEnabled: enabled });
        if (!enabled) await clearDiagnosticsLog(ctx.store);
      } catch (e) { toast(e.message || 'Could not save the setting', 'error'); }
      rerender();
    },
    t('diagnostics.optInHint'),
  );

  body.append(
    h('div', { class: 'ok-group glass' }, toggle),
    statsWrap,
    h('button', {
      class: 'nb-btn nb-btn-glass nb-btn-block',
      text: t('diagnostics.clear'),
      onclick: async () => {
        await clearDiagnosticsLog(ctx.store);
        toast('Diagnostics cleared', 'success');
        paint();
      },
    }),
  );

  async function paint() {
    let snap;
    try {
      snap = await buildDiagnosticsSnapshot({
        store: ctx.store,
        entryCount: ctx.vault.isUnlocked() ? ctx.vault.getEntries().length : 0,
        settings: ctx.settings,
      });
    } catch {
      clear(statsWrap);
      statsWrap.append(h('div', { class: 'ok-setting-row', role: 'alert', text: 'Could not read the counters from this device.' }));
      return;
    }
    clear(statsWrap); // after the wait, so two paints at once cannot both add their rows
    const rows = [
      [t('diagnostics.version'), snap.appVersion],
      [t('diagnostics.entries'), String(snap.entryCount)],
      [t('diagnostics.lastSyncError'), snap.lastSyncErrorCode || t('diagnostics.none')],
      [t('diagnostics.cacheSize'), `${formatBytes(snap.cacheBytes)} (vault ${formatBytes(snap.vaultBytes)})`],
    ];
    for (const [label, value] of rows) {
      statsWrap.append(h('div', { class: 'ok-setting-row' },
        h('span', { style: { flex: '1', fontSize: 'var(--nb-fs-sm)' }, text: label }),
        h('span', { class: 'nb-mono nb-muted', style: { fontSize: 'var(--nb-fs-xs)' }, text: value })));
    }
  }

  const { header, footer } = shell({ title: t('diagnostics.title'), back: () => setView('settings') });
  root.append(header, h('main', { class: 'ok-body' }, body), footer);
  paint();
}
