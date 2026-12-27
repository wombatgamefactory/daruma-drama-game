// port-contract.mjs - checks src/game/port.js against the kit's contract. Kit test: never edited in a
// game. It runs in a bare Node process (no document, window or Worker), which also proves the port loads
// with no DOM.
//
// What it does, in order:
//   1. imports src/game/port.js (a failure here is usually a DOM access at load time, or a read of an
//      import-cycle member at module load: the temporal dead zone);
//   2. checks the group names, every key inside each group (a typo cannot pass), every required field,
//      field types, and rejects the RESERVED fields (designed, not built yet: a game that needs one asks
//      for a minor kit version);
//   3. checks values (stored names, player counts, deal events, switches, analytics parameters, CSV
//      column names, the Hard bot's fallback, and that a renamed game no longer carries the starter
//      copy's stored names);
//   4. plays one all-Easy game at the smallest player count through the kit controller and checks
//      what the port promised about it (events seen, deal counter and log, stats record fields, CSV
//      cells, analytics parameters, bug-report entries);
//   5. when src/kit/app.js exists (kit 2.x), requires the ui and setup groups too;
//   6. kit 2.1's optional fields, when set: the setup extras come as a set (fields and readExtras), their field names do not
//      clash with the kit's own form, readExtras copes with an empty form and engine.startGame takes what it gives; and
//      engine.cardAction gives an action the engine accepts for a legal card;
//   7. kit 2.2's optional fields, when set, on the finished game of step 4: ui.gameEndText, ui.nextGame (whose extras the
//      engine must take) and ui.onGameEnd (which must cope with no page and no storage); and for a game with one seat, that
//      stats.recordFields gives the totals and winners lists the kit needs to read a record back.
//
// Every problem is printed on its own line, all of them, then the process exits 1.
//   port-contract: <what is wrong>. Fix src/game/port.js (kit <version>).

import { existsSync } from 'node:fs';
import { KIT_VERSION } from '../../src/kit/version.js';
import { csvHeadColumns, CSV_TAIL_COLUMNS, RECORD_HEAD_KEYS, RECORD_TAIL_KEYS } from '../../src/kit/stats-fields.js';

const ROOT = new URL('../../', import.meta.url);
const problems = [];
let checks = 0;

/** Records a problem. `section` is kept for the reader of this file: where the contract is described in the kit's design notes. */
function problem(section, text) {
  const t = /[.?]$/.test(text) ? text : `${text}.`;
  problems.push(`port-contract: ${t} Fix src/game/port.js (kit ${KIT_VERSION}).`);
}
function check(ok, section, text) {
  checks++;
  if (!ok) problem(section, text);
  return ok;
}

// ---------- the contract, as data ----------

const GROUPS = ['identity', 'names', 'engine', 'deal', 'bots', 'art', 'stats', 'analytics', 'bugReport', 'ui', 'setup'];
const PART_A_GROUPS = GROUPS.slice(0, 9);
const SECTION = { identity: '2.2', names: '4', engine: '2.3', deal: '2.4', bots: '2.5', art: '2.6', stats: '5', analytics: '2.9', bugReport: '2.10', ui: '2.6', setup: '2.7' };

const show = (v) => {
  if (v === undefined) return 'undefined';
  if (v === null) return 'null';
  if (typeof v === 'function') return 'a function';
  if (Array.isArray(v)) return 'an array';
  if (typeof v === 'object') return 'an object';
  if (typeof v === 'string') return `'${v.length > 30 ? `${v.slice(0, 30)}...` : v}'`;
  return String(v);
};
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string' && v.length > 0;
const isInt = (v) => Number.isInteger(v);
const isFn = (v) => typeof v === 'function';
const KEBAB = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const STARTER_SLUG = 'demo-tricks'; // the slug the starter copy ships with; init rewrites the port's stored names from it

/** The edit distance between two short names (to suggest the field the author meant). */
function distance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  return d[a.length][b.length];
}
function suggest(name, known) {
  let best = null;
  let bestD = Infinity;
  for (const k of known) {
    const dist = distance(name.toLowerCase(), k.toLowerCase());
    if (dist < bestD) { bestD = dist; best = k; }
  }
  return best !== null && bestD <= Math.max(2, Math.floor(best.length / 3)) ? ` Did you mean '${best}'?` : '';
}

/** A type: `expect` is the sentence the problem line uses, `ok` the test. */
const T = {
  str: { expect: 'a non-empty string', ok: isStr },
  strMayBeEmpty: { expect: 'a string (it may be empty)', ok: (v) => typeof v === 'string' },
  strs: { expect: 'an array of strings', ok: (v) => Array.isArray(v) && v.every((s) => typeof s === 'string') },
  ints: { expect: 'an array of integers', ok: (v) => Array.isArray(v) && v.every(isInt) },
  int: { expect: 'an integer', ok: isInt },
  posNum: { expect: 'a positive number of milliseconds', ok: (v) => typeof v === 'number' && Number.isFinite(v) && v > 0 },
  fn: { expect: 'a function', ok: isFn },
  bool: { expect: 'true or false', ok: (v) => typeof v === 'boolean' },
  obj: { expect: 'a plain object', ok: isObj },
  rows: { expect: 'an array', ok: Array.isArray },
  action: { expect: "an action object such as { type: 'continue' }", ok: (v) => isObj(v) && isStr(v.type) },
  wordEnum: { expect: "'hand', 'round' or 'voyage'", ok: (v) => ['hand', 'round', 'voyage'].includes(v) },
  counterEnum: { expect: "'handNo' or 'roundNo'", ok: (v) => ['handNo', 'roundNo'].includes(v) },
  logEnum: { expect: "'handLog' or 'roundLog'", ok: (v) => ['handLog', 'roundLog'].includes(v) },
  events: { expect: 'an object { start, trick, end, gameEnd } of four engine event names', ok: isObj },
  keys: { expect: "an object { scores, deals } of two record field names such as 'hand_scores' and 'hands'", ok: isObj },
  csvColumns: { expect: 'an array of [name, (record) => cell] pairs', ok: (v) => Array.isArray(v) && v.every((c) => Array.isArray(c) && c.length === 2 && isStr(c[0]) && isFn(c[1])) },
  tiebreak: { expect: 'an object { rule, decided? } with rule a string', ok: (v) => isObj(v) && isStr(v.rule) && (v.decided === undefined || isStr(v.decided)) },
  columns: { expect: 'an object whose keys are kind, seat, players or rules, each an array of [label, (row, h) => html] pairs', ok: (v) => isObj(v) && Object.entries(v).every(([k, list]) => ['kind', 'seat', 'players', 'rules'].includes(k) && Array.isArray(list) && list.every((c) => Array.isArray(c) && c.length === 2 && isStr(c[0]) && isFn(c[1]))) },
  section: { expect: 'an object { title, html(s, h) }', ok: (v) => isObj(v) && isStr(v.title) && isFn(v.html) },
  strip: { expect: 'an array of { icon, value, label } (or a function that returns one)', ok: (v) => isFn(v) || (Array.isArray(v) && v.every((x) => isObj(x))) },
  strOrFn: { expect: 'a non-empty string (or a function that returns one: a value from src/ui/ must sit inside a function)', ok: (v) => isFn(v) || isStr(v) },
};

// [name, type, required]. Fields only the page shell reads (ui, setup) are checked from kit 2.0.
const SPEC = {
  identity: [['name', T.str, true], ['slug', T.str, true], ['tagline', T.str, true], ['publishUrl', T.str, true], ['rulebookUrl', T.strMayBeEmpty, true],
    ['footer', T.str, true], ['playerCounts', T.ints, true], ['maxSeats', T.int, true], ['defaultNames', T.strs, false]],
  names: [['storeKey', T.str, true], ['archiveKey', T.str, true], ['exportPrefix', T.str, true], ['reportIdPrefix', T.str, true], ['analyticsName', T.str, true]],
  engine: [['startGame', T.fn, true], ['applyAction', T.fn, true], ['getValidActions', T.fn, true], ['getPlayBlockReason', T.fn, true], ['getActionBlockReason', T.fn, true],
    ['viewFor', T.fn, true], ['legalActionsFromView', T.fn, true], ['describeEvent', T.fn, true],
    ['VARIANTS', T.rows, false], ['DEFAULT_RULES', T.obj, false], ['rulesCode', T.fn, false], ['resolveVariants', T.fn, false], ['CARD_PHASES', T.strs, false], ['cloneState', T.fn, false], ['cardAction', T.fn, false]],
  deal: [['word', T.wordEnum, true], ['counter', T.counterEnum, true], ['log', T.logEnum, true], ['events', T.events, true],
    ['logKind', T.str, false], ['endPhase', T.str, false], ['continueAction', T.action, false]],
  bots: [['getBot', T.fn, true], ['botLevels', T.fn, true], ['hardTimeBudgetMs', T.posNum, false]],
  art: [['builtIn', T.fn, true]],
  stats: [['keys', T.keys, true], ['recordFields', T.fn, true], ['csvColumns', T.csvColumns, true], ['tiebreak', T.tiebreak, true],
    ['sums', T.fn, false], ['columns', T.columns, false], ['lead', T.fn, false], ['section', T.section, false], ['rulesNote', T.str, false], ['isRecord', T.fn, false]],
  analytics: [['params', T.strs, true], ['gameEnd', T.fn, false], ['startParams', T.fn, false]],
  bugReport: [['actionEntry', T.fn, true], ['seatView', T.bool, false]],
  ui: [['boardFromState', T.fn, true], ['buildFrames', T.fn, true], ['tableHtml', T.fn, true], ['handBoxHtml', T.fn, true], ['sideHtml', T.fn, true], ['dealEndPanel', T.fn, true],
    ['rankTotalHtml', T.fn, true], ['tiebreakText', T.fn, true], ['previewCard', T.fn, true], ['previewText', T.fn, true],
    ['dealEndLog', T.fn, false], ['scorePadHtml', T.fn, false], ['avatarHtml', T.fn, false], ['rulesText', T.fn, false], ['typeLabel', T.fn, false], ['vmExtra', T.fn, false], ['onPreview', T.fn, false], ['onFrame', T.fn, false],
    ['gameEndText', T.fn, false], ['nextGame', T.fn, false], ['onGameEnd', T.fn, false]],
  setup: [['heroHtml', T.fn, true], ['subLine', T.strOrFn, true], ['strip', T.strip, true], ['howToPlayHtml', T.fn, true], ['extraSectionsHtml', T.fn, false],
    ['seatFieldsHtml', T.fn, false], ['extraFieldsHtml', T.fn, false], ['readExtras', T.fn, false], ['syncExtras', T.fn, false], ['onAction', T.fn, false]],
};

// Designed but NOT built yet: no default, never read, rejected by name.
const RESERVED = {
  identity: ['credit'],
  bots: ['stamp'],
  stats: ['migrate', 'codeLabel', 'defaultFilter'],
  analytics: ['handEnd', 'rulesCode'],
  bugReport: ['diagnostics'],
  ui: ['onKey', 'dialogs', 'coverMessage', 'skipTarget', 'focus'],
};
const RESERVED_TEXT = 'reserved: designed but not built yet; add it to the kit as a minor version when a game needs it';

/** A value must survive JSON unchanged: no undefined, no function, no NaN or Infinity, anywhere. */
function jsonProblem(v, path = '') {
  if (v === undefined) return `${path || 'value'} is undefined`;
  if (typeof v === 'function' || typeof v === 'symbol' || typeof v === 'bigint') return `${path || 'value'} is ${typeof v}`;
  if (typeof v === 'number' && !Number.isFinite(v)) return `${path || 'value'} is ${v}`;
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) { const p = jsonProblem(v[i], `${path}[${i}]`); if (p) return p; }
  } else if (v && typeof v === 'object') {
    for (const k of Object.keys(v)) { const p = jsonProblem(v[k], path ? `${path}.${k}` : k); if (p) return p; }
  }
  return null;
}

// ---------- kit 2.1: the optional setup extras and card action ----------

/** Field names and ids the kit's own setup form uses: a game's extra fields must not reuse them. */
const KIT_FORM_NAME = /^(players|type\d+|name\d+|autoPlayForced|rule-.*)$/;
const KIT_FORM_ID = /^(setup-form|start|watch|autoPlayForced|rules-panel|rules-summary|rules-note|how|how-body|how-title|setup-title|topnav-links|rule-.*)$/;
/** A stand-in for a setup form with none of the game's fields in it (readExtras must cope and give its defaults). */
const EMPTY_FORM = Object.freeze({ elements: {}, querySelector: () => null, querySelectorAll: () => [], closest: () => null, dataset: {} });

function setupExtrasChecks(sp, identity, engine) {
  const hasFields = isFn(sp.seatFieldsHtml) || isFn(sp.extraFieldsHtml);
  if (hasFields) check(isFn(sp.readExtras), '2.7', 'setup.seatFieldsHtml or setup.extraFieldsHtml is set but setup.readExtras is not, so the fields are never read. Add readExtras(form) => { ... }');
  if (isFn(sp.readExtras)) check(hasFields, '2.7', 'setup.readExtras is set but neither setup.seatFieldsHtml nor setup.extraFieldsHtml is, so there is nothing to read');
  if (isFn(sp.syncExtras)) check(isFn(sp.readExtras), '2.7', 'setup.syncExtras is set without setup.readExtras');
  if (!hasFields || !okIdentity(identity)) return;
  const n = identity.playerCounts.includes(4) ? 4 : identity.playerCounts[identity.playerCounts.length - 1];
  const setup = { players: n, seats: Array.from({ length: identity.maxSeats }, (_, i) => ({ type: i === 0 ? 'human' : 'easy', name: '' })), rules: isObj(engine && engine.DEFAULT_RULES) ? { ...engine.DEFAULT_RULES } : {}, autoPlayForced: false };
  const parts = [];
  const take = (label, fn) => {
    let html; try { html = fn(); } catch (e) { html = new Error(e.message); }
    if (check(typeof html === 'string', '2.7', `${label} ${html instanceof Error ? `threw (${html.message})` : `gave ${show(html)}`} on the default setup (whose extras are undefined) but must give an HTML string`)) parts.push(html);
  };
  if (isFn(sp.seatFieldsHtml)) for (let i = 0; i < identity.maxSeats; i++) take(`setup.seatFieldsHtml(${i}, setup)`, () => sp.seatFieldsHtml(i, setup));
  if (isFn(sp.extraFieldsHtml)) take('setup.extraFieldsHtml(setup)', () => sp.extraFieldsHtml(setup));
  const html = parts.join('\n');
  const names = [...html.matchAll(/\sname="([^"]*)"/g)].map((m) => m[1]);
  const ids = [...html.matchAll(/\sid="([^"]*)"/g)].map((m) => m[1]);
  check(names.length > 0, '2.7', 'the setup extra fields hold no named form field (name="..."), so readExtras(form) has nothing to read');
  for (const nm of new Set(names)) check(!KIT_FORM_NAME.test(nm), '2.7', `the setup extra fields use name="${nm}", which the kit's own setup form uses (players, type<i>, name<i>, autoPlayForced, rule-<NAME>). Give it a name of the game's own`);
  for (const id of new Set(ids)) check(!KIT_FORM_ID.test(id), '2.7', `the setup extra fields use id="${id}", which the kit's own page uses. Give it an id of the game's own`);
  if (!isFn(sp.readExtras)) return;
  let extras; try { extras = sp.readExtras(EMPTY_FORM); } catch (e) { extras = new Error(e.message); }
  if (!check(isPlain(extras) && !jsonProblem(extras), '2.7', `setup.readExtras(form) on a form without the game's fields ${extras instanceof Error ? `threw (${extras.message})` : `gave ${show(extras)}${isPlain(extras) ? ` (${jsonProblem(extras)})` : ''}`} but must give a plain JSON object of its defaults`)) return;
  if (isFn(sp.syncExtras)) { try { sp.syncExtras(EMPTY_FORM); } catch (e) { problem('2.7', `setup.syncExtras(form) threw on a form without the game's fields (${e.message}); it must leave a missing field alone`); } }
  if (isObj(engine) && isFn(engine.startGame)) {
    try {
      const out = engine.startGame({ seed: 'port-contract-extras', players: Math.min(...identity.playerCounts), rules: {}, firstDealer: null, manualSeats: [], extras });
      check(isObj(out) && isObj(out.state) && Array.isArray(out.events), '2.3', 'engine.startGame({ ..., extras }) must return { state, events }');
    } catch (e) { problem('2.3', `engine.startGame({ ..., extras }) threw with the extras setup.readExtras gives on an empty form (${e.message}). The engine must take them`); }
  }
}
const isPlain = (v) => isObj(v) && Object.getPrototypeOf(v) === Object.prototype;
const okIdentity = (identity) => isObj(identity) && Array.isArray(identity.playerCounts) && identity.playerCounts.length > 0 && identity.playerCounts.every(isInt) && isInt(identity.maxSeats);

/** engine.cardAction at the first card decision of a game: an action the engine accepts for a legal card, with no options and with an unknown one. */
function cardActionChecks(engine, identity) {
  if (!okIdentity(identity) || !isFn(engine.startGame)) return;
  const phases = Array.isArray(engine.CARD_PHASES) ? engine.CARD_PHASES : ['play'];
  let st;
  try { st = engine.startGame({ seed: 'port-contract-card', players: Math.min(...identity.playerCounts), rules: {}, firstDealer: null, manualSeats: [] }).state; } catch { return; } // section 4 reports a broken engine
  for (let k = 0; k < 500 && st && st.toAct !== null && st.toAct !== undefined && st.phase !== 'over'; k++) {
    let legal; try { legal = engine.getValidActions(st); } catch { return; }
    const play = phases.includes(st.phase) ? legal.find((a) => isObj(a) && typeof a.card === 'string') : null;
    if (play) {
      for (const options of [{}, { 'no-such-option': true }]) {
        let act; try { act = engine.cardAction(engine.cloneState ? engine.cloneState(st) : JSON.parse(JSON.stringify(st)), st.toAct, play.card, options); } catch (e) { act = new Error(e.message); }
        let reason = null;
        if (isObj(act) && isStr(act.type)) { try { reason = engine.getActionBlockReason(st, act); } catch (e) { reason = `threw ${e.message}`; } }
        check(isPlain(act) && isStr(act.type) && !jsonProblem(act) && reason === null, '2.3',
          `engine.cardAction(state, ${st.toAct}, '${play.card}', ${JSON.stringify(options)}) ${act instanceof Error ? `threw (${act.message})` : `gave ${show(act)}`}${reason ? ` and the engine refused it (${reason})` : ''}, but for a legal card it must give a plain JSON action the engine accepts`);
      }
      return;
    }
    try { engine.applyAction(st, legal[0]); } catch { return; }
  }
  problem('2.3', 'engine.cardAction is set but the first 500 decisions of a game held no card decision in engine.CARD_PHASES to try it on');
}

// ---------- kit 2.2: what happens at the end of a game ----------

/** ui.gameEndText, ui.nextGame and ui.onGameEnd on the finished game `ctl`, each only when set. */
async function gameEndChecks(port, ctl, info) {
  const ui = port.ui || {};
  const st = ctl.state;
  if (isFn(ui.gameEndText)) {
    let out;
    try {
      const { makeVm } = await import(new URL('src/kit/viewmodel.js', ROOT).href);
      const flags = { selected: null, preview: null, note: '', panels: {}, frame: null, modal: null, endClosed: false, options: {} };
      out = ui.gameEndText(makeVm({ ctl, ui: flags, board: ui.boardFromState(st, ctl.humanSeats), log: [] }));
    } catch (e) { out = new Error(e.message); }
    const words = (k) => out[k] === undefined || typeof out[k] === 'string';
    check(isObj(out) && !(out instanceof Error) && words('kicker') && words('headline') && words('line') && (out.won === undefined || typeof out.won === 'boolean'), '2.6',
      `ui.gameEndText(vm) ${out instanceof Error ? `threw (${out.message})` : `gave ${show(out)}`} on a finished game but must give { kicker?, headline?, line?, won? } (strings, and won true or false)`);
  }
  if (isFn(ui.nextGame)) {
    const setup = { players: info.players, seats: info.seats, rules: { ...st.rules }, autoPlayForced: false, ...(ctl.extras !== undefined ? { extras: ctl.extras } : {}) };
    let next;
    try { next = ui.nextGame(st, setup); } catch (e) { next = new Error(e.message); }
    const ok = next === null || next === undefined || (isPlain(next) && (next.label === undefined || typeof next.label === 'string') && (next.extras === undefined || (isPlain(next.extras) && !jsonProblem(next.extras))));
    if (check(ok, '2.6', `ui.nextGame(state, setup) ${next instanceof Error ? `threw (${next.message})` : `gave ${show(next)}`} on a finished game but must give { label?, extras? } (a string and plain JSON) or null`) && next && next.extras !== undefined) {
      try {
        const out = port.engine.startGame({ seed: 'port-contract-next', players: info.players, rules: {}, firstDealer: null, manualSeats: [], extras: next.extras });
        check(isObj(out) && isObj(out.state), '2.3', 'engine.startGame({ ..., extras }) with the extras of ui.nextGame must return { state, events }');
      } catch (e) { problem('2.3', `engine.startGame({ ..., extras }) threw with the extras ui.nextGame gave (${e.message})`); }
    }
  }
  if (isFn(ui.onGameEnd)) {
    let error = null;
    try { ui.onGameEnd(st, { human: false, extras: ctl.extras }); } catch (e) { error = e; }
    check(!error, '2.6', `ui.onGameEnd(state, info) threw with no page and no storage (${error && error.message}); it must cope with blocked storage`);
  }
}

// ---------- 0. a bare Node process ----------

if (typeof document !== 'undefined' || typeof window !== 'undefined' || typeof Worker !== 'undefined') {
  console.log('port-contract: this test must run in a bare Node process (no document, window or Worker), so that it can prove port.js loads without a DOM.');
  process.exit(1);
}

// ---------- 1. the port loads ----------

let port = null;
try {
  port = await import(new URL('src/game/port.js', ROOT).href);
} catch (err) {
  const msg = String((err && err.message) || err);
  const hint = /before initialization|not defined/.test(msg)
    ? 'That is a temporal dead zone or an undefined name: something read a value at module load while port.js (or a module it imports) was still loading, usually in an import cycle through src/ui/ and src/kit/. Keep every value taken from a src/ui/ module inside a function.'
    : 'Usually a DOM access at load time, or a bad import.';
  problem('2.1', `src/game/port.js failed to load: ${msg}. ${hint}`);
}

if (port) {
  // ---------- 2. groups and fields ----------
  const groupsPresent = Object.keys(port);
  for (const name of groupsPresent) {
    if (!GROUPS.includes(name)) problem('2.1', `port.js exports '${name}', which is not one of the eleven groups (${GROUPS.join(', ')}).${suggest(name, GROUPS)}`);
  }
  const shell = existsSync(new URL('src/kit/app.js', ROOT));
  const required = shell ? GROUPS : PART_A_GROUPS;
  for (const g of required) {
    const need = SPEC[g].filter((s) => s[2]).map((s) => s[0]);
    const modalNote = g === 'ui' && port.deal && port.deal.endPhase === undefined ? ' (and dealEndLog, because the game has no deal.endPhase)' : '';
    check(groupsPresent.includes(g), '2.1', `port.js has no group '${g}'. Expected an exported plain object named '${g}' with the required fields ${need.join(', ')}${modalNote}`);
  }

  for (const g of GROUPS) {
    if (!groupsPresent.includes(g)) continue;
    const grp = port[g];
    const sec = SECTION[g];
    if (!check(isObj(grp) && Object.getPrototypeOf(grp) === Object.prototype, sec, `${g} is ${show(grp)} but must be a plain object (no class, no array)`)) continue;
    const spec = SPEC[g];
    const reserved = RESERVED[g] || [];
    const known = [...spec.map((s) => s[0]), ...reserved];
    for (const key of Object.keys(grp)) {
      const desc = Object.getOwnPropertyDescriptor(grp, key);
      if (desc && (desc.get || desc.set)) problem(sec, `${g}.${key} is a getter; fields must be plain data or plain functions`);
      if (reserved.includes(key)) problem(sec, `${g}.${key} is ${RESERVED_TEXT}`);
      else if (!spec.some((s) => s[0] === key)) problem(sec, `${g}.${key} is not a port field.${suggest(key, known)}`);
    }
    for (const [key, type, req] of spec) {
      if ((g === 'ui' || g === 'setup') && !shell && !(key in grp)) continue; // fields only the page shell reads
      const has = grp[key] !== undefined;
      if (!has) { if (req) check(false, sec, `${g}.${key} is required but missing. Expected ${type.expect}`); continue; }
      check(type.ok(grp[key]), sec, `${g}.${key} is ${show(grp[key])} but must be ${type.expect}`);
    }
  }

  // ---------- 3. values ----------
  const { identity, names, engine, deal, bots, art, stats, analytics, bugReport } = port;
  // The shared analytics whitelist is the kit's: import it now that the port has loaded (analytics.js loads the port).
  const SHARED_PARAMS = (await import(new URL('src/kit/analytics.js', ROOT).href)).SHARED_PARAMS;
  const okObj = (g) => isObj(g);

  if (okObj(identity)) {
    if (isStr(identity.slug)) check(KEBAB.test(identity.slug), '2.2', `identity.slug is '${identity.slug}' but must be lower-case kebab (a-z, 0-9, single hyphens)`);
    if (Array.isArray(identity.playerCounts) && isInt(identity.maxSeats)) {
      const pc = identity.playerCounts;
      check(pc.length > 0 && pc.every((n) => isInt(n) && n >= 1 && n <= identity.maxSeats) && new Set(pc).size === pc.length, '2.2',
        `identity.playerCounts is [${pc.join(', ')}] but must be distinct integers within 1..identity.maxSeats (${identity.maxSeats})`);
    }
  }
  if (okObj(names)) {
    for (const k of ['storeKey', 'archiveKey', 'exportPrefix', 'reportIdPrefix', 'analyticsName']) {
      if (isStr(names[k])) check(KEBAB.test(names[k]), '4', `names.${k} is '${names[k]}' but must be lower-case kebab (a-z, 0-9, single hyphens)`);
    }
    // A starter copy renamed with `npm run init` must not keep the starter's stored names (the demo's slug).
    if (okObj(identity) && isStr(identity.slug) && identity.slug !== STARTER_SLUG) {
      for (const k of ['storeKey', 'archiveKey', 'exportPrefix', 'reportIdPrefix', 'analyticsName']) {
        if (isStr(names[k])) check(!names[k].includes(STARTER_SLUG), '4', `names.${k} is '${names[k]}' but this game's slug is '${identity.slug}': it still carries the starter copy's name '${STARTER_SLUG}'. Set all five names by hand (or run init once); never change them once the game is live`);
      }
    }
    if (isStr(names.storeKey)) check(names.storeKey.endsWith('-stats-v1'), '4', `names.storeKey is '${names.storeKey}' but must end '-stats-v1'`);
    if (isStr(names.archiveKey)) check(names.archiveKey.endsWith('-bugreports-v1'), '4', `names.archiveKey is '${names.archiveKey}' but must end '-bugreports-v1'`);
  }
  if (okObj(deal)) {
    if (isObj(deal.events)) {
      const want = ['start', 'trick', 'end', 'gameEnd'];
      for (const k of Object.keys(deal.events)) {
        if (!want.includes(k)) problem('2.4', `deal.events.${k} is not an event key (${want.join(', ')}).${suggest(k, want)}`);
      }
      for (const k of want) {
        if (deal.events[k] === undefined) problem('2.4', `deal.events.${k} is required but missing. Expected the name of an engine event`);
        else check(isStr(deal.events[k]), '2.4', `deal.events.${k} is ${show(deal.events[k])} but must be a non-empty string`);
      }
      const names4 = want.map((k) => deal.events[k]).filter(isStr);
      check(new Set(names4).size === names4.length, '2.4', `deal.events must hold four distinct event names, got ${names4.join(', ')}`);
    }
    if (deal.endPhase !== undefined || deal.continueAction !== undefined) {
      check(deal.endPhase !== undefined && deal.continueAction !== undefined, '2.4',
        `deal.${deal.endPhase !== undefined ? 'continueAction' : 'endPhase'} is missing: endPhase and continueAction go together (phase mode)`);
    }
  }
  if (shell && okObj(port.ui) && okObj(deal) && deal.endPhase === undefined) {
    check(isFn(port.ui.dealEndLog), '2.6', 'ui.dealEndLog is required in modal mode (the game has no deal.endPhase). Expected (event, names) => string');
  }
  if (shell && okObj(port.setup)) {
    // setup.subLine and setup.strip may be functions (their values usually live in src/ui/); what they give must be right.
    const sp = port.setup;
    if (isFn(sp.subLine)) {
      let v; try { v = sp.subLine(); } catch (e) { v = new Error(e.message); }
      check(isStr(v), '2.7', `setup.subLine() gave ${v instanceof Error ? `an error (${v.message})` : show(v)} but must give a non-empty string`);
    }
    let items; try { items = isFn(sp.strip) ? sp.strip() : sp.strip; } catch (e) { items = new Error(e.message); }
    if (sp.strip !== undefined) {
      check(Array.isArray(items) && items.every((x) => isObj(x) && typeof x.icon === 'string' && (isStr(x.value) || Number.isFinite(x.value)) && isStr(x.label)), '2.7',
        `setup.strip ${items instanceof Error ? `threw (${items.message})` : `gave ${show(items)}`} but must be an array of { icon (an inline SVG string), value, label }`);
    }
    setupExtrasChecks(sp, port.identity, port.engine);
  }
  if (okObj(engine) && Array.isArray(engine.VARIANTS)) {
    engine.VARIANTS.forEach((row, i) => {
      const label = `engine.VARIANTS[${i}]${isObj(row) && isStr(row.name) ? ` (${row.name})` : ''}`;
      const ok = isObj(row) && isStr(row.name) && isStr(row.code) && Array.isArray(row.values) && row.values.length > 0 && row.values.every((v) => typeof v === 'string')
        && typeof row.default === 'string' && row.values.includes(row.default) && isObj(row.valueLabels) && row.values.every((v) => isStr(row.valueLabels[v]));
      check(ok, '2.3', `${label} must have name, code, values (strings), default (one of values) and valueLabels (a label for every value)`);
    });
  }
  if (okObj(analytics) && Array.isArray(analytics.params)) {
    const ps = analytics.params;
    check(new Set(ps).size === ps.length, '2.9', `analytics.params has a repeated name (${ps.join(', ')})`);
    for (const p of ps) {
      if (typeof p !== 'string') continue;
      check(/^[a-z_]{1,40}$/.test(p), '2.9', `analytics.params '${p}' must match ^[a-z_]{1,40}$`);
      check(!SHARED_PARAMS.includes(p), '2.9', `analytics.params '${p}' is already on the shared whitelist`);
    }
  }
  if (okObj(stats) && Array.isArray(stats.csvColumns) && okObj(identity) && isInt(identity.maxSeats)) {
    const variants = okObj(engine) && Array.isArray(engine.VARIANTS) ? engine.VARIANTS.filter((r) => isObj(r) && isStr(r.name)) : [];
    const kitCols = [...csvHeadColumns(variants, identity.maxSeats), ...CSV_TAIL_COLUMNS];
    const mine = stats.csvColumns.filter((c) => Array.isArray(c) && typeof c[0] === 'string').map((c) => c[0]);
    check(new Set(mine).size === mine.length, '5', `stats.csvColumns has a repeated column name (${mine.filter((m, i) => mine.indexOf(m) !== i).join(', ')})`);
    for (const m of mine) check(!kitCols.includes(m), '5', `stats.csvColumns '${m}' clashes with a column the kit writes itself (kit columns: ${kitCols.join(', ')})`);
  }

  // The bots.
  let levels = null;
  if (okObj(bots) && isFn(bots.botLevels) && isFn(bots.getBot)) {
    try {
      levels = bots.botLevels();
      check(Array.isArray(levels) && levels.length > 0 && levels.every((l) => isObj(l) && isStr(l.id) && isStr(l.label) && typeof l.offered === 'boolean'), '2.5',
        'bots.botLevels() must return a non-empty array of { id, label, offered }');
    } catch (e) { problem('2.5', `bots.botLevels() threw: ${e.message}`); }
    if (Array.isArray(levels)) {
      for (const l of levels) {
        if (!isObj(l) || !isStr(l.id)) continue;
        try {
          const b = bots.getBot(l.id);
          check(isObj(b) && b.id === l.id && isFn(b.chooseAction), '2.5', `bots.getBot('${l.id}') must return a bot { id: '${l.id}', label, chooseAction(view, rng, ctx) }`);
        } catch (e) { problem('2.5', `bots.getBot('${l.id}') threw: ${e.message}`); }
      }
      let threw = false;
      try { bots.getBot('no-such-level-xyz'); } catch { threw = true; }
      check(threw, '2.5', "bots.getBot('no-such-level-xyz') must throw for an unknown level (the controller relies on it)");
      if (levels.some((l) => isObj(l) && l.id === 'hard')) {
        let fb;
        try { fb = bots.getBot('hard').fallback; } catch { fb = undefined; }
        check(isStr(fb), '2.5', "the 'hard' bot has no fallback. Add fallback: 'medium' (a registered level) to the bot object, so the main thread can answer when the Worker is blocked");
        if (isStr(fb)) check(levels.some((l) => isObj(l) && l.id === fb), '2.5', `the 'hard' bot's fallback is '${fb}', which is not a registered level`);
      }
    }
  }
  if (okObj(art) && isFn(art.builtIn)) {
    try {
      const t = art.builtIn();
      check(isObj(t) && Object.values(t).every((f) => isStr(f)), '2.6', 'art.builtIn() must return an object { id: file } of strings');
    } catch (e) { problem('2.6', `art.builtIn() threw: ${e.message}`); }
  }

  if (okObj(engine) && isFn(engine.cardAction)) cardActionChecks(engine, identity);

  // ---------- 4. behaviour: one all-Easy game through the kit controller ----------
  const allThere = okObj(identity) && okObj(engine) && okObj(deal) && okObj(bots) && okObj(stats) && okObj(analytics) && okObj(bugReport)
    && Array.isArray(identity.playerCounts) && identity.playerCounts.length > 0 && Array.isArray(levels) && isObj(deal.events) && isFn(engine.startGame);
  if (!allThere) {
    problem('12.5', 'the behaviour checks (one all-Easy game through the kit controller) were skipped because the checks above failed');
  } else {
    let ctl = null;
    let made = true;
    const n = Math.min(...identity.playerCounts.filter(isInt));
    const level = levels.some((l) => l.id === 'easy') ? 'easy' : (levels.find((l) => l.offered) || levels[0]).id;
    const seen = [];
    try {
      const { createController } = await import(new URL('src/kit/controller.js', ROOT).href);
      ctl = createController({ seats: Array.from({ length: n }, () => ({ type: level })), seed: 'port-contract', rules: {} });
      seen.push(...ctl.startEvents);
      ctl.subscribe(() => seen.push(...ctl.lastEvents));
      ctl.runBots(100000);
    } catch (e) {
      made = false;
      problem('12.5', `an all-${level} game through the kit controller threw: ${e && e.stack ? e.stack.split('\n').slice(0, 2).join(' | ') : e}`);
    }
    if (made) {
      check(ctl.isFinished(), '12.5', `an all-${level} game at ${n} players did not finish (phase '${ctl.state.phase}', to act ${ctl.state.toAct})`);
      const types = new Set(seen.map((e) => e.type));
      for (const k of ['start', 'trick', 'end', 'gameEnd']) {
        const ev = deal.events[k];
        if (isStr(ev)) check(types.has(ev), '3.2', `deal.events.${k} is '${ev}' but the engine never produced an event of that type in a whole game. Event types seen: ${[...types].join(', ')}`);
      }
      const st = ctl.state;
      if (isStr(deal.counter)) check(isInt(st[deal.counter]), '3.2', `state.${deal.counter} is ${show(st[deal.counter])} but must be an integer (deal.counter)`);
      if (isStr(deal.log)) check(Array.isArray(st[deal.log]) && st[deal.log].every(isObj), '3.2', `state.${deal.log} is ${show(st[deal.log])} but must be an array of deal records (deal.log)`);
      if (isFn(engine.rulesCode) && isObj(engine.DEFAULT_RULES)) {
        let code;
        try { code = engine.rulesCode(engine.DEFAULT_RULES, n); } catch (e) { code = `threw ${e.message}`; }
        check(code === 'std', '2.3', `engine.rulesCode(DEFAULT_RULES, ${n}) is ${show(code)} but the standard rules must give 'std'`);
      }
      for (const ev of seen) {
        let text;
        try { text = engine.describeEvent(ev, ctl.names); } catch (e) { text = `threw ${e.message}`; }
        if (!check(text === null || typeof text === 'string', '2.3', `engine.describeEvent() must return a string or null, got ${show(text)} for '${ev.type}'`)) break;
      }

      // Stats: the record the kit would store, and the CSV cells.
      const info = { seed: ctl.seed, players: n, seats: ctl.seats.map((s) => ({ type: s.type, name: s.name })), names: [...ctl.names], humanSeats: [], rules: { ...st.rules }, rulesCode: st.rulesCode, state: st };
      let fields = null;
      try { fields = stats.recordFields(st, st.result, info); } catch (e) { problem('5', `stats.recordFields() threw on a finished game: ${e.message}`); }
      if (fields !== null) {
        if (check(isObj(fields), '5', `stats.recordFields() returned ${show(fields)} but must return a plain object`)) {
          const jp = jsonProblem(fields);
          check(!jp, '5', `stats.recordFields() returned a value that is not JSON-safe: ${jp}`);
          for (const k of Object.keys(fields)) {
            check(!RECORD_HEAD_KEYS.includes(k) && !RECORD_TAIL_KEYS.includes(k), '5', `stats.recordFields() returned '${k}', which the kit writes itself (${[...RECORD_HEAD_KEYS, ...RECORD_TAIL_KEYS].join(', ')})`);
          }
          if (isObj(stats.keys)) {
            const sk = stats.keys.scores;
            const dk = stats.keys.deals;
            if (isStr(dk)) check(isInt(fields[dk]), '5', `stats.keys.deals is '${dk}' but stats.recordFields() returned no '${dk}' field. Expected an integer count of deals`);
            if (isStr(sk)) check(Array.isArray(fields[sk]) && fields[sk].every(Array.isArray), '5', `stats.keys.scores is '${sk}' but stats.recordFields() returned no '${sk}' field. Expected an array with one score list per deal`);
          }
          if (Array.isArray(stats.csvColumns)) {
            const record = { v: 1, id: 'g-port-contract', date: new Date(0).toISOString(), players: n, seed: String(ctl.seed), rules: { ...st.rules }, rules_code: st.rulesCode,
              seats: info.seats.map((s, i) => ({ seat: i, type: s.type === 'human' ? 'human' : 'bot', level: s.type === 'human' ? null : s.type })), ...fields, seconds: 1 };
            for (const col of stats.csvColumns) {
              if (!Array.isArray(col) || typeof col[0] !== 'string' || !isFn(col[1])) continue;
              let cell;
              try { cell = col[1](record); } catch (e) { cell = new Error(e.message); }
              const ok = cell === null || cell === undefined || typeof cell === 'string' || (typeof cell === 'number' && Number.isFinite(cell));
              check(ok, '5', `stats.csvColumns '${col[0]}' gave ${cell instanceof Error ? `an error (${cell.message})` : show(cell)} but a cell must be a string, a number or empty`);
            }
          }
        }
      }
      // kit 2.2: a solo record is still read back only with these two lists
      if (identity.maxSeats === 1 && isObj(fields)) check(Array.isArray(fields.totals) && Array.isArray(fields.winners), '5', 'stats.recordFields() must return a totals list and a winners list (winners [] for a lost game), or the kit drops the record when it reads it back');
      if (okObj(port.ui)) await gameEndChecks(port, ctl, info);
      // ui.typeLabel (kit 2.1.2): words for every seat type in this game.
      if (okObj(port.ui) && isFn(port.ui.typeLabel)) {
        for (const t of new Set(ctl.seats.map((x) => x.type))) {
          let words;
          try { words = port.ui.typeLabel(t); } catch (e) { words = new Error(e.message); }
          check(typeof words === 'string' && words.trim().length > 0 && words.length <= 24, '2.6', `ui.typeLabel('${t}') gave ${words instanceof Error ? `an error (${words.message})` : show(words)} but must give a short non-empty string`);
        }
      }
      // Analytics.
      if (isFn(analytics.startParams)) { // kit 2.1.2: the same rules as gameEnd, on the info a game start gets (the setup extras are the controller's)
        let extra;
        try { extra = analytics.startParams({ ...info, ...(ctl.extras !== undefined ? { extras: ctl.extras } : {}) }); } catch (e) { problem('2.9', `analytics.startParams() threw on a started game: ${e.message}`); extra = undefined; }
        if (extra !== undefined) {
          if (check(isObj(extra), '2.9', `analytics.startParams() returned ${show(extra)} but must return a plain object of parameters`)) {
            const allowed = [...SHARED_PARAMS, ...(Array.isArray(analytics.params) ? analytics.params : [])];
            for (const k of Object.keys(extra)) check(allowed.includes(k), '2.9', `analytics.startParams() returned '${k}', which is not on the whitelist (the shared names plus analytics.params)`);
          }
        }
      }
      if (isFn(analytics.gameEnd)) {
        let extra;
        try { extra = analytics.gameEnd({ ...info, result: st.result, durationMs: 1000 }); } catch (e) { problem('2.9', `analytics.gameEnd() threw on a finished game: ${e.message}`); extra = undefined; }
        if (extra !== undefined) {
          if (check(isObj(extra), '2.9', `analytics.gameEnd() returned ${show(extra)} but must return a plain object of parameters`)) {
            const allowed = [...SHARED_PARAMS, ...(Array.isArray(analytics.params) ? analytics.params : [])];
            for (const k of Object.keys(extra)) check(allowed.includes(k), '2.9', `analytics.gameEnd() returned '${k}', which is not on the whitelist (the shared names plus analytics.params)`);
          }
        }
      }
      // Bug report.
      if (isFn(bugReport.actionEntry)) {
        const seatType = (s) => (ctl.seats[s] ? ctl.seats[s].type : null);
        for (const ev of seen) {
          let entry;
          try { entry = bugReport.actionEntry(ev, seatType); } catch (e) { entry = new Error(e.message); }
          const bad = entry instanceof Error ? `threw ${entry.message}` : (entry === null ? null : (!isObj(entry) ? `returned ${show(entry)}` : jsonProblem(entry)));
          if (!check(!bad, '7', `bugReport.actionEntry() ${bad} for the '${ev.type}' event. Expected plain JSON or null`)) break;
        }
      }
    }
  }
}

// ---------- result ----------

for (const p of problems) console.log(p);
console.log(`port-contract: ${checks} checks, ${problems.length} problem${problems.length === 1 ? '' : 's'}`);
if (problems.length) process.exitCode = 1;
