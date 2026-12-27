// dialogs.js - the dialog root: How to play and Stats. Kit file: never edited in a game.
//
// createDialogs() owns what a dialog needs: the markup (.overlay--dialog > .dialog with #dlg-title, .dialog__close
// and .dialog__buttons), the page behind it made inert while one is open, focus going to the close button and
// returning to whatever opened it, Escape, a click on the backdrop, and the Stats dialog's filter, exports and Clear.
// It installs no listener of its own: the page's one click, change and key handlers call handleClick, handleChange
// and handleKey, which return true when they dealt with the event.
//
//   const dialogs = createDialogs({
//     root: document.getElementById('dialog-root'),   // where the dialog is drawn
//     app: document.getElementById('app'),            // the page behind it (made inert)
//     rules: () => rulesInForce,                      // optional: the rules the How to play body is drawn for
//     onRulesOpened: () => {}, onStatsOpened: () => {}, onStatsExported: () => {},   // optional hooks (already guarded)
//   });
//
// The How to play body is the game's: setup.howToPlayHtml(rules). The Stats body is the kit's (stats-view.js).
// Reads the game only inside its functions, through adapter.js.

import { game } from './adapter.js';
import { esc } from './assets.js';
import { statsStore, toCsv, toJson, exportFilename } from './stats-store.js';
import { statsHtml, statsButtonsHtml, download } from './stats-view.js';

export function createDialogs({ root, app, rules = null, onRulesOpened = null, onStatsOpened = null, onStatsExported = null } = {}) {
  let kind = null; // 'rules' | 'stats' | null
  let opener = null;
  let statsFilter = 'all'; // the stats screen's rules_code filter

  const hasStats = () => { try { return statsStore.load().games.length > 0; } catch { return false; } };
  const statsBody = () => {
    try { return statsHtml(statsStore.load(), statsFilter); } catch { return '<p class="st__empty">The stats could not be shown.</p>'; }
  };
  const currentRules = () => (typeof rules === 'function' ? rules() : game().engine.DEFAULT_RULES);

  /** Dialog kinds: { title, body(): html, wide?, buttons?(): html }. */
  const defs = () => ({
    rules: { title: 'How to play', body: () => game().setup.howToPlayHtml(currentRules()) },
    stats: { title: 'Stats', body: statsBody, wide: true, buttons: () => statsButtonsHtml(hasStats()) },
  });

  function render() {
    const def = kind ? defs()[kind] : null;
    if (!def) {
      root.innerHTML = '';
      app.inert = false;
      if (opener && opener.isConnected) opener.focus();
      opener = null;
      return;
    }
    root.innerHTML = `<div class="overlay overlay--dialog" data-overlay="dialog"><div class="dialog${def.wide ? ' dialog--wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="dlg-title">
    <button type="button" class="dialog__close" data-action="close-dialog" aria-label="Close">&times;</button>
    <h2 id="dlg-title">${esc(def.title)}</h2>
    ${def.body()}
    <div class="dialog__buttons">${def.buttons ? def.buttons() : ''}<button type="button" class="btn btn--primary" data-action="close-dialog">Close</button></div>
  </div></div>`;
    app.inert = true;
    const close = root.querySelector('.dialog__close');
    if (close) close.focus();
  }

  function open(which, from) {
    kind = which;
    opener = from || null;
    if (which === 'stats') statsFilter = 'all';
    render();
    if (which === 'rules' && onRulesOpened) onRulesOpened('dialog');
    else if (which === 'stats' && onStatsOpened) onStatsOpened();
  }

  function close() {
    kind = null;
    render();
  }

  function exportStats(format) {
    const data = statsStore.load();
    const ok = format === 'csv'
      ? download(exportFilename('csv'), toCsv(data.games), 'text/csv;charset=utf-8')
      : download(exportFilename('json'), toJson(data), 'application/json');
    if (ok && onStatsExported) onStatsExported();
  }

  /** A click anywhere on the page. True when a dialog action or the backdrop took it. */
  function handleClick(e) {
    const overlay = e.target.closest && e.target.closest('[data-overlay="dialog"]');
    if (overlay && e.target === overlay) { close(); return true; }
    const el = e.target.closest && e.target.closest('[data-action]');
    if (!el) return false;
    switch (el.dataset.action) {
      case 'open-rules': open('rules', el); return true;
      case 'open-stats': open('stats', el); return true;
      case 'export-csv': exportStats('csv'); return true;
      case 'export-json': exportStats('json'); return true;
      case 'clear-stats':
        if (window.confirm('Delete all saved results from this browser? This cannot be undone.')) { statsStore.clear(); statsFilter = 'all'; render(); }
        return true;
      case 'close-dialog': close(); return true;
      default: return false;
    }
  }

  /** A change event on the dialog root: the stats screen's rules filter. */
  function handleChange(e) {
    if (!e.target.matches || !e.target.matches('[data-action="stats-filter"]')) return false;
    statsFilter = e.target.value;
    render();
    const sel = root.querySelector('[data-action="stats-filter"]');
    if (sel) sel.focus();
    return true;
  }

  /** Escape closes the open dialog. */
  function handleKey(e) {
    if (e.key === 'Escape' && kind) { close(); return true; }
    return false;
  }

  return {
    open, close, render, handleClick, handleChange, handleKey,
    isOpen: () => kind !== null,
    kind: () => kind,
    filter: () => statsFilter,
  };
}
