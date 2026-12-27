// bug-report.js - the in-game bug reporter: a bug button on document.body plus Ctrl+Shift+B. Kit file:
// never edited in a game. Everything that belongs to one game comes from
// game(): identity (name, slug, footer), names (archiveKey, reportIdPrefix), engine (viewFor,
// legalActionsFromView, getPlayBlockReason) and bugReport.actionEntry.
//
// Four promises:
//   1. It never throws. Every section of a report runs in section(); a failure becomes
//      { error } in that section's place, never a lost report.
//   2. It never mutates. Everything is computed from JSON clones of the live state.
//   3. The output is JSON-safe, proven by a round trip before it is written.
//   4. (GF1) With two or more humans at one screen, a report holds only the view of the seat on show:
//      never another player's hand, the order of a hidden pile, or the seed, which fixes both. The
//      address is cut to origin and path (it may carry a seed). With one human or none the report holds
//      the whole state, which is what reproduces a bug.
//      Kit 2.2: a game with bugReport.seatView (one player, cards hidden from that player) gets the seat's
//      view in every report, however many humans.
//
// Every report also carries build { game, version } and eventTail, the last 12 action-log entries (GF10).
//
// The snapshot is frozen when the modal opens (a bot may move while the player types). No backend: the
// report is downloaded as a JSON file and a copy is kept in a small localStorage archive (<= 20) for
// re-download. The mailto link names only the public contact address. The button and the shortcut are
// disabled while the pass-and-play cover is up, because a report holds hands.
//
// Nothing in this file reads game() at module load.

import { game } from './adapter.js';
import { esc } from './assets.js';

export const BUG_REPORT_EMAIL = 'info@wombatgamefactory.com'; // the one public contact address; the mailto link is hidden if this is empty
export const SCHEMA_VERSION = 1;
export const ARCHIVE_MAX = 20;
export const LOG_MAX = 60;
/** How many action-log entries a report repeats as eventTail. */
export const TAIL_MAX = 12;
const STR_MAX = 2000;

/** The localStorage key of the archive (the port's names.archiveKey). */
export const archiveKey = () => game().names.archiveKey;

// ---------- ring buffers ----------

const actionLog = [];
const eventLog = [];
const clone = (x) => JSON.parse(JSON.stringify(x));
const clip = (s) => String(s).slice(0, STR_MAX);

function push(buf, entry) {
  buf.push(entry);
  if (buf.length > LOG_MAX) buf.shift();
}

/** An applied action (human or bot). The one choke point: the page feeds it from the engine's events. */
export function logAction(entry) {
  try { push(actionLog, { t: new Date().toISOString(), ...clone(entry) }); } catch { /* a logger never costs a turn */ }
}

/**
 * One engine event, through the game's bugReport.actionEntry(event, seatType). `seatType` is a function:
 * seat number -> 'human', the bot level, or null. Nothing is logged when the game maps the event to null.
 */
export function logActionEvent(ev, seatType) {
  try {
    const entry = game().bugReport.actionEntry(ev, seatType);
    if (entry) logAction(entry);
  } catch { /* silent */ }
}

/** An error, warning or refused click. */
export function logEvent(kind, message) {
  try { push(eventLog, { t: new Date().toISOString(), kind, message: clip(message) }); } catch { /* silent */ }
}

export function _resetLogs() { actionLog.length = 0; eventLog.length = 0; }

let hooked = false;
function installLoggers() {
  if (hooked || typeof window === 'undefined') return;
  hooked = true;
  try {
    window.addEventListener('error', (e) => logEvent('error', `${e.message || 'error'} (${e.filename || ''}:${e.lineno || ''})`));
    window.addEventListener('unhandledrejection', (e) => logEvent('unhandledrejection', e.reason && e.reason.stack ? e.reason.stack : String(e.reason)));
    for (const level of ['error', 'warn']) {
      const original = console[level];
      console[level] = function wrapped(...args) {
        try { logEvent(`console.${level}`, args.map((a) => (typeof a === 'string' ? a : safeStringify(a))).join(' ')); } catch { /* silent */ }
        return original.apply(this, args);
      };
    }
  } catch { /* silent */ }
}

function safeStringify(x) {
  try { return JSON.stringify(x); } catch { return String(x); }
}

// ---------- snapshot ----------

function section(fn, name) {
  try { return fn(); } catch (e) { return { error: `${name}: ${e && e.message ? e.message : e}` }; }
}

function makeId(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  const rand = Math.random().toString(36).slice(2, 6);
  return `${game().names.reportIdPrefix}-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}-${rand}`;
}

/** The seat the diagnostics speak for: the one human on show, else the first human, else whoever acts. */
function diagnosticSeat(ctl) {
  const shown = ctl.shownSeat();
  if (shown !== null) return shown;
  const h = ctl.seats.findIndex((s) => s.type === 'human');
  if (h >= 0) return h;
  const t = ctl.toAct();
  return t === null ? 0 : t;
}

/** True when two or more humans share one screen (GF1). */
const isSharedScreen = (ctl) => !!ctl && ctl.humanSeats.length >= 2;

/** The state as the seat on show may see it: the engine's view, with the hand blanked if no seat is on show. */
function seatView(state, ctl) {
  const shown = ctl.shownSeat();
  const view = game().engine.viewFor(state, shown === null ? 0 : shown);
  if (shown === null) view.hand = [];
  return view;
}

/** Why each card is (not) playable, for the diagnostic seat (its own hand only). */
function diagnostics(state, ctl) {
  const { engine } = game();
  const seat = diagnosticSeat(ctl);
  const view = engine.viewFor(state, seat);
  const actions = state.phase === 'over' ? [] : engine.legalActionsFromView(view);
  return {
    seat,
    seatType: ctl.seats[seat].type,
    toAct: ctl.toAct(),
    phase: state.phase,
    legalCards: actions.filter((a) => a.type === 'play').map((a) => a.card),
    legalActions: actions,
    cards: view.hand.map((card) => ({
      card,
      // null means the engine said this card WAS legal: a UI problem, not a rules one.
      blockReason: engine.getPlayBlockReason(state, seat, card),
    })),
  };
}

/**
 * Builds a report. `ctx` = { ctl, screen }; ctl may be null (landing page). `words` =
 * { title, happened, expected }. Pure apart from reading the clock and the page.
 */
export function buildReport(ctx, words = {}, now = new Date()) {
  const { identity } = game();
  const ctl = ctx && ctx.ctl;
  const shared = isSharedScreen(ctl);
  // kit 2.2: bugReport.seatView keeps a one-person report to what that person may see, as a shared screen does
  const seatOnly = !!ctl && (shared || !!game().bugReport.seatView);
  const full = ctl ? section(() => clone(ctl.state), 'state') : null;
  const state = !ctl ? null : (seatOnly ? section(() => seatView(clone(ctl.state), ctl), 'state') : full);
  const report = {
    schemaVersion: SCHEMA_VERSION,
    id: makeId(now),
    timestamp: now.toISOString(),
    build: { game: identity.slug, version: identity.footer },
    gameMode: ctl ? (seatOnly ? 'seat-view' : 'full') : null,
    environment: section(() => ({
      url: seatOnly ? `${location.origin}${location.pathname}` : location.href, // the address may carry a seed
      userAgent: navigator.userAgent,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      devicePixelRatio: window.devicePixelRatio,
      screen: ctx && ctx.screen ? ctx.screen : null,
    }), 'environment'),
    player: {
      title: clip((words.title || '').trim()),
      whatHappened: clip((words.happened || '').trim()),
      whatIExpected: clip((words.expected || '').trim()),
    },
    game: state,
    controller: ctl ? section(() => ({
      seed: seatOnly ? null : ctl.seed, // the seed fixes every hand and the order of every hidden pile
      rules: clone(ctl.state.rules),
      rulesCode: ctl.state.rulesCode,
      seats: clone(ctl.seats),
      names: [...ctl.names],
      shownSeat: ctl.shownSeat(),
      toAct: ctl.toAct(),
      botRefusals: ctl.botRefusals,
    }), 'controller') : null,
    diagnostics: ctl && state && !state.error && !(seatOnly && ctl.shownSeat() === null) ? section(() => diagnostics(clone(ctl.state), ctl), 'diagnostics') : null,
    actionLog: clone(actionLog),
    eventTail: clone(actionLog.slice(-TAIL_MAX)), // the last few plays and results, for a quick read
    eventLog: clone(eventLog),
  };
  try { return JSON.parse(JSON.stringify(report)); } catch (e) {
    return { schemaVersion: SCHEMA_VERSION, id: report.id, timestamp: report.timestamp, error: `report was not JSON-safe: ${e.message}` };
  }
}

// ---------- archive ----------

function storage() {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}

export function loadArchive() {
  try {
    const s = storage();
    const raw = s && s.getItem(archiveKey());
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}

export function archiveReport(report) {
  const list = loadArchive();
  list.push(report);
  let keep = list.slice(-ARCHIVE_MAX);
  for (let i = 0; i < 6; i++) {
    try {
      const s = storage();
      if (!s) return false;
      s.setItem(archiveKey(), JSON.stringify(keep));
      return true;
    } catch { keep = keep.slice(Math.ceil(keep.length / 2)); } // quota: evict the oldest half
  }
  return false;
}

// ---------- download and UI ----------

function saveFile(name, text) {
  try {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return true;
  } catch { return false; }
}

const slugOf = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30);
export const reportFilename = (r) => `${r.id}${r.player && r.player.title ? `-${slugOf(r.player.title)}` : ''}.json`;

let frozen = null; // the snapshot taken when the modal opened
let getContext = () => ({ ctl: null });
let modal = null;
let lastFocus = null;

function mailtoHref(r) {
  if (!BUG_REPORT_EMAIL) return '';
  const subject = `${game().identity.name} bug report ${r.id}`;
  const body = `Report id: ${r.id}\nPlease attach the downloaded file ${reportFilename(r)}.\n`;
  return `mailto:${BUG_REPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

function pastHtml() {
  const list = loadArchive().slice().reverse();
  if (!list.length) return '';
  return `<details class="bug__past"><summary>Past reports (${list.length})</summary><ul>${list.map((r) => `<li><span>${esc(new Date(r.timestamp).toLocaleString('en-GB'))} ${esc((r.player && r.player.title) || r.id)}</span> <button type="button" class="linkbtn" data-bug="redownload" data-id="${esc(r.id)}">Download</button></li>`).join('')}</ul></details>`;
}

/** What the form tells the player is saved: the seat's own view on a shared screen, else the whole game. */
export function leadText(mode) {
  if (mode === 'seat-view' && game().identity.maxSeats === 1) { // kit 2.2: there is no other player to speak of
    return 'This saves a file with the game as you see it on screen: never a card that is still face down. Nothing is sent automatically.';
  }
  return mode === 'seat-view'
    ? 'This saves a file with the game as the player on screen sees it: their own hand and what is on the table, never another player\'s cards. Nothing is sent automatically.'
    : 'This saves a file with the game as it is now, including every hand dealt. Nothing is sent automatically.';
}

function formHtml() {
  return `<h2 id="bug-title">Report a problem</h2>
    <p class="bug__lead">${leadText(frozen && frozen.gameMode)}</p>
    <form id="bug-form" novalidate>
      <label class="field"><span>Title</span><input name="title" type="text" maxlength="120" autocomplete="off"></label>
      <label class="field"><span>What happened</span><textarea name="happened" rows="3" maxlength="2000"></textarea></label>
      <label class="field"><span>What you expected</span><textarea name="expected" rows="2" maxlength="2000"></textarea></label>
      <div class="dialog__buttons"><button type="submit" class="btn btn--primary">Download report</button><button type="button" class="btn" data-bug="close">Cancel</button></div>
    </form>${pastHtml()}`;
}

function doneHtml(r, saved) {
  const mail = mailtoHref(r);
  return `<h2 id="bug-title">${saved ? 'Report saved' : 'Could not save the file'}</h2>
    <p>${saved ? `Saved as <b>${esc(reportFilename(r))}</b>.` : 'Your browser blocked the download. The report was copied to the clipboard if allowed, and kept in past reports.'} Report id: <code>${esc(r.id)}</code></p>
    ${mail ? `<p><a href="${esc(mail)}">Email it</a> (attach the file; the id is in the subject).</p>` : ''}
    <div class="dialog__buttons"><button type="button" class="btn btn--primary" data-bug="close">Close</button></div>${pastHtml()}`;
}

function setBody(html) {
  const box = modal && modal.querySelector('.dialog');
  if (!box) return;
  box.innerHTML = `<button type="button" class="dialog__close" data-bug="close" aria-label="Close">&times;</button>${html}`;
}

export function closeBugModal() {
  try {
    if (modal) modal.remove();
    modal = null;
    frozen = null;
    if (lastFocus && lastFocus.isConnected) lastFocus.focus();
  } catch { /* silent */ }
}

export function openBugModal() {
  try {
    if (modal) return;
    // a report holds hands, so it is unavailable while the pass-and-play cover is up
    if (document.body.dataset.covered === '1') return;
    lastFocus = document.activeElement;
    frozen = buildReport(getContext(), {}); // frozen now; the player's words are added on submit
    modal = document.createElement('div');
    modal.className = 'overlay overlay--dialog bug';
    modal.setAttribute('data-bug-root', '1');
    modal.innerHTML = '<div class="dialog" role="dialog" aria-modal="true" aria-labelledby="bug-title"></div>';
    document.body.appendChild(modal);
    setBody(formHtml());
    modal.addEventListener('click', (e) => {
      const t = e.target;
      if (t === modal) return closeBugModal();
      const b = t.closest && t.closest('[data-bug]');
      if (!b) return;
      if (b.dataset.bug === 'close') closeBugModal();
      if (b.dataset.bug === 'redownload') {
        const r = loadArchive().find((x) => x.id === b.dataset.id);
        if (r) saveFile(reportFilename(r), JSON.stringify(r, null, 2));
      }
    });
    modal.addEventListener('submit', (e) => {
      e.preventDefault();
      submit(e.target);
    });
    modal.addEventListener('keydown', (e) => {
      // Handled here and stopped, so the game's own Escape/Tab handlers stay out of it.
      if (e.key === 'Escape') { e.stopPropagation(); closeBugModal(); return; }
      if (e.key !== 'Tab') return;
      e.stopPropagation();
      const f = [...modal.querySelectorAll('button, input, textarea, summary, a[href]')].filter((x) => !x.disabled);
      if (!f.length) return;
      const first = f[0];
      const last = f[f.length - 1];
      if (!modal.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
    const first = modal.querySelector('input[name=title]');
    if (first) first.focus();
  } catch { /* silent */ }
}

function submit(form) {
  try {
    const snap = frozen || buildReport(getContext(), {});
    const report = {
      ...snap,
      player: {
        title: clip(form.elements.title.value.trim()),
        whatHappened: clip(form.elements.happened.value.trim()),
        whatIExpected: clip(form.elements.expected.value.trim()),
      },
    };
    const text = JSON.stringify(report, null, 2);
    archiveReport(report);
    const saved = saveFile(reportFilename(report), text);
    if (!saved) { try { navigator.clipboard.writeText(text); } catch { /* silent */ } }
    setBody(doneHtml(report, saved));
    const c = modal && modal.querySelector('.btn--primary');
    if (c) c.focus();
  } catch (e) {
    logEvent('error', `bug reporter submit failed: ${e && e.message}`);
  }
}

/**
 * Installs the loggers, the button and the shortcut. `getCtx` is called when the modal opens:
 * () => ({ ctl, screen }). Safe to call once; a second call only replaces getCtx.
 */
export function installBugReporter(getCtx) {
  try {
    if (getCtx) getContext = getCtx;
    installLoggers();
    if (typeof document === 'undefined' || document.getElementById('bug-button')) return;
    const btn = document.createElement('button');
    btn.id = 'bug-button';
    btn.type = 'button';
    btn.className = 'bug-button';
    btn.title = 'Report a problem (Ctrl+Shift+B)';
    btn.setAttribute('aria-label', 'Report a problem');
    btn.textContent = '\u{1F41E}';
    btn.addEventListener('click', openBugModal);
    document.body.appendChild(btn);
    document.addEventListener('keydown', (e) => {
      if (e.ctrlKey && e.shiftKey && (e.key === 'B' || e.key === 'b')) { e.preventDefault(); openBugModal(); }
    });
  } catch { /* silent */ }
}
