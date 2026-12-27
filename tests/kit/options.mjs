// options.mjs - kit 2.1's optional port fields, each with and without it, in Node. Kit test: never edited in a game.
// Semantics: PERMANENTLY GREEN. Exit 1 on any failure. Run: node tests/kit/options.mjs
//
//   deals        support.dealsRange (a game of variable length): this game's deal counts are well formed, and the range the
//                kit's tests use is [dealsPerGame, dealsPerGame] without it and the game's range with it
//   setup        setup.seatFieldsHtml / extraFieldsHtml / readExtras / syncExtras: without them the page and the setup are
//                exactly as before (no extras key, startGame gets no extras key); with them (tests/kit/options-port.mjs) the
//                fields sit in each seat and after the seats, the setup carries `extras`, the engine gets them, they are no
//                part of the rules or the rules code, and a throwing readExtras or syncExtras never breaks the form
//   cardAction   engine.cardAction: without it a hint gets exactly two arguments; with it the hint gets the action the click
//                would send under the page's options, and that action plays through the controller
//   contract     port-contract accepts the four fields (and still rejects a reserved one) on a scratch copy of src/ whose port
//                is the wrapper, and names what is wrong when a field is broken; the same for kit 2.2's end-of-game fields
// The page's own wiring (the option button, the card click, ui.onFrame after each render) is proved in a browser by
// tests/kit/ui-browser.mjs, part 'options', on a scratch copy of the whole repo.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { game, useGame, GROUP_NAMES } from '../../src/kit/adapter.js';
import { createController } from '../../src/kit/controller.js';
import * as L from '../../src/kit/landing.js';
import { makeVm } from '../../src/kit/viewmodel.js';
import * as support from '../game-support.mjs';
import { suite } from './lib.mjs';
import { rangeOf, dealsProblem, dealsRange, dealsOk } from './deals.mjs';
import { withOptions, probe, resetProbe, OPTION } from './options-port.mjs';

const { check, done } = suite('options');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const J = (x) => JSON.stringify(x);

useGame(null);
const realPort = await import('../../src/game/port.js');
const REAL = game();
const COUNTS = REAL.identity.playerCounts;
const MIN_N = Math.min(...COUNTS);
const SOLO = REAL.identity.maxSeats === 1; // kit 2.2: one seat, so there is no second seat's field and no pass-and-play hint
const SECOND = SOLO ? 0 : 1; // the seat whose probe field the checks below turn
const levels = REAL.bots.botLevels();
const botLevel = levels.some((l) => l.id === 'easy') ? 'easy' : levels.find((l) => l.offered).id;

/** The real port's groups as a plain object, with `patch` laid over group by group (a field set to undefined is left out). */
function portWith(patch = {}) {
  const out = {};
  for (const g of GROUP_NAMES) if (realPort[g] !== undefined) out[g] = { ...realPort[g] };
  for (const [g, fields] of Object.entries(patch)) out[g] = { ...(out[g] || {}), ...fields };
  return out;
}
const NONE = {
  setup: { seatFieldsHtml: undefined, extraFieldsHtml: undefined, readExtras: undefined, syncExtras: undefined },
  engine: { cardAction: undefined },
  ui: { onFrame: undefined },
};
const WITHOUT = () => portWith(NONE); // the game as a 2.0.2 port: none of the four fields, whatever the game itself sets
const WITH = () => withOptions(portWith());
const under = (portLike, fn) => { useGame(portLike); try { return fn(game()); } finally { useGame(null); } };

/** A stand-in for the setup form: elements by name, the checked player radio, and the summary and note elements. */
function fakeForm(values = {}, players = MIN_N) {
  const elements = {};
  for (const [k, v] of Object.entries(values)) elements[k] = { value: v };
  const summary = { textContent: '' };
  const note = { textContent: '', hidden: true };
  return {
    elements, summary, note,
    querySelector: (sel) => (sel === 'input[name="players"]:checked' ? { value: String(players) } : sel === '#rules-summary' ? summary : sel === '#rules-note' ? note : null),
    querySelectorAll: () => [],
    closest: () => null,
  };
}
/** An engine whose startGame records the object it was called with. */
function spyStart(portLike, calls) {
  const inner = portLike.engine.startGame;
  return { ...portLike, engine: { ...portLike.engine, startGame: (args) => { calls.push(args); return inner(args); } } };
}

// ---------- deals ----------
{
  check(`deals: this game's tests/game-support.mjs gives well-formed deal counts at ${COUNTS.join(', ')} players`, dealsProblem(support, COUNTS) === null, dealsProblem(support, COUNTS) || '');
  const fixed = { dealsPerGame: (n) => n + 1 };
  const ranged = { dealsPerGame: () => 4, dealsRange: () => [3, 5] };
  const onlyRange = { dealsRange: () => [1, 1] };
  check('deals: without dealsRange the range is [dealsPerGame, dealsPerGame] (every check is the old equality)', J(rangeOf(fixed, 3)) === '[4,4]');
  check('deals: with dealsRange the range is the game\'s', J(rangeOf(ranged, 2)) === '[3,5]' && J(rangeOf(onlyRange, 2)) === '[1,1]');
  check('deals: dealsRange alone is enough; dealsPerGame inside the range is accepted', dealsProblem(onlyRange, [2]) === null && dealsProblem(ranged, [2, 3]) === null);
  const byRules = { dealsPerGame: (n, r) => (r && r.LENGTH === 'short' ? 1 : n), dealsRange: (n, r) => (r && r.LENGTH === 'open' ? [1, 9] : [byRules.dealsPerGame(n, r), byRules.dealsPerGame(n, r)]) };
  check('deals: the rules reach dealsPerGame and dealsRange, and none means the standard ones (kit 2.2.1)',
    J(rangeOf(byRules, 4)) === '[4,4]' && J(rangeOf(byRules, 4, { LENGTH: 'short' })) === '[1,1]' && J(rangeOf(byRules, 4, { LENGTH: 'open' })) === '[1,9]'
    && J(rangeOf({ dealsPerGame: byRules.dealsPerGame }, 4, { LENGTH: 'short' })) === '[1,1]' && dealsProblem(byRules, [2, 3]) === null);
  check('deals: a malformed range, a dealsPerGame outside it, or neither function, is reported',
    dealsProblem({ dealsRange: () => [0, 2] }, [2]) !== null && dealsProblem({ dealsRange: () => [3, 2] }, [2]) !== null && dealsProblem({ dealsRange: () => 3 }, [2]) !== null
    && dealsProblem({ dealsPerGame: () => 6, dealsRange: () => [3, 5] }, [2]) !== null && dealsProblem({}, [2]) !== null);
  const [lo, hi] = dealsRange(MIN_N);
  check(`deals: dealsOk at ${MIN_N} players accepts exactly ${lo === hi ? lo : `${lo} to ${hi}`}`, dealsOk(MIN_N, lo) && dealsOk(MIN_N, hi) && !dealsOk(MIN_N, lo - 1) && !dealsOk(MIN_N, hi + 1) && !dealsOk(MIN_N, lo + 0.5));
}

// ---------- setup extras ----------
{
  // without: the setup page and the setup object are those of a 2.0.2 port
  under(WITHOUT(), () => {
    const html = L.landingHtml(levels, L.defaultSetup(), '');
    check('setup, without: no extra field on the page', !/kit-probe/.test(html) && (html.match(/<select name=/g) || []).length === REAL.identity.maxSeats + REAL.engine.VARIANTS.length);
    const s = L.readSetup(fakeForm({ type0: 'human', 'kit-probe-mode': 'down' }));
    check('setup, without: readSetup gives exactly players, seats, rules and autoPlayForced (no extras key)', J(Object.keys(s)) === J(['players', 'seats', 'rules', 'autoPlayForced']), J(Object.keys(s)));
    const calls = [];
    useGame(spyStart(WITHOUT(), calls));
    const ctl = createController({ seats: [{ type: 'human' }, ...Array.from({ length: MIN_N - 1 }, () => ({ type: botLevel }))], seed: 'opt-0', rules: { ...s.rules }, autoPlayForced: s.autoPlayForced });
    check('setup, without: engine.startGame gets no extras key, and the controller reports none', calls.length === 1 && !('extras' in calls[0]) && ctl.extras === undefined, J(Object.keys(calls[0] || {})));
  });

  // with: the wrapper's probe fields
  resetProbe();
  under(WITH(), (G) => {
    const setup0 = L.defaultSetup();
    const html = L.landingHtml(levels, setup0, '');
    const seatForms = html.match(/<fieldset class="seatform"[\s\S]*?<\/fieldset>/g) || [];
    check('setup, with: setup.seatFieldsHtml sits in every seat\'s fieldset, after Player and before the name',
      seatForms.length === REAL.identity.maxSeats && seatForms.every((f, i) => /name="type\d+"[\s\S]*name="kit-probe-seat\d+"[\s\S]*name="name\d+"/.test(f) && f.includes(`name="kit-probe-seat${i}"`)));
    check('setup, with: setup.extraFieldsHtml comes after the seats and before the hint and the forced-card box',
      html.indexOf('id="kit-probe-fields"') > html.indexOf('class="setup__seats"') && html.indexOf('id="kit-probe-fields"') < html.indexOf('id="autoPlayForced"') && (SOLO || html.indexOf('id="kit-probe-fields"') < html.indexOf('<p class="hint">')));
    const form = fakeForm({ type0: 'human', type1: botLevel, 'kit-probe-mode': 'down', [`kit-probe-seat${SECOND}`]: 'down' });
    const s = L.readSetup(form);
    check('setup, with: readSetup carries extras from setup.readExtras, and nothing of them in the rules',
      s.extras && s.extras.probe && s.extras.probe.mode === 'down' && s.extras.probe.seats[SECOND] === 'down' && (SOLO || s.extras.probe.seats[0] === 'up')
      && J(s.rules) === J(Object.fromEntries(G.engine.VARIANTS.map((v) => [v.name, v.default]))), J(s));
    check('setup, with: the extras do not change the rules code (no "non-standard rules" flag)', L.safeCode(s) === 'std');
    const syncs = probe().syncs;
    L.syncSetupForm(form);
    check('setup, with: syncSetupForm calls setup.syncExtras, and the summary still says standard', probe().syncs === syncs + 1 && form.summary.textContent === 'standard' && form.note.hidden === true);
    check('setup, with: Watch the bots keeps the extras', J(L.watchBots(s, levels).extras) === J(s.extras));
    const html2 = L.landingHtml(levels, s, '');
    check('setup, with: the page redrawn from a setup shows its extras (Change setup, Play again)', /name="kit-probe-mode"><option value="up">Up<\/option><option value="down" selected>/.test(html2));
  });
  under(withOptions(portWith({ setup: { readExtras: () => { throw new Error('broken'); }, syncExtras: () => { throw new Error('broken'); } } })), () => {
    // the wrapper's own readExtras calls the game's, so a throwing game readExtras throws inside it
    const form = fakeForm({});
    let s = null; let threw = false;
    try { s = L.readSetup(form); L.syncSetupForm(form); } catch { threw = true; }
    check('setup, with: a readExtras or syncExtras that throws never breaks the form (extras {} and the kit\'s own fields still sync)', !threw && s && J(s.extras) === '{}' && form.summary.textContent === 'standard');
  });
  const calls = [];
  under(spyStart(WITH(), calls), () => {
    const extras = { probe: { mode: 'down', seats: ['up', 'down'] } };
    const ctl = createController({ seats: Array.from({ length: MIN_N }, () => ({ type: botLevel })), seed: 'opt-1', extras });
    ctl.runBots();
    check('setup, with: the controller hands the extras to engine.startGame and reports them', calls.length === 1 && J(calls[0].extras) === J(extras) && J(ctl.extras) === J(extras) && ctl.isFinished());
    check('setup, with: the engine (the wrapper) saw them', J(probe().starts[probe().starts.length - 1]) === J(extras));
  });
}

// ---------- engine.cardAction and the hints ----------
{
  /** The first position at which one human holds a legal card in a card phase, with the controller. */
  function firstHumanTurn(seed) {
    const ctl = createController({ seats: [{ type: 'human' }, ...Array.from({ length: MIN_N - 1 }, () => ({ type: botLevel }))], seed });
    for (let k = 0; k < 400 && !ctl.isFinished(); k++) {
      ctl.runBots();
      if (ctl.isHumanTurn() && !ctl.isDealEnd() && game().engine.CARD_PHASES.includes(ctl.state.phase) && ctl.legalActions().some((a) => typeof a.card === 'string')) return ctl;
      if (ctl.isHumanTurn()) ctl.play(ctl.legalActions()[0]);
    }
    return null;
  }
  const UI = (options) => ({ selected: null, preview: null, note: '', panels: {}, frame: null, modal: null, endClosed: false, options });

  // without: the hint gets exactly (simState, card), as on 2.0.2
  resetProbe();
  const recorder = withOptions(WITHOUT()); // the wrapper records the hints; its cardAction is taken off again to see the call a 2.0.2 port gets
  under({ ...recorder, engine: { ...recorder.engine, cardAction: undefined } }, () => {
    const ctl = firstHumanTurn('opt-hint-0');
    if (ctl) {
      makeVm({ ctl, ui: UI({}), board: game().ui.boardFromState(ctl.state, ctl.humanSeats), log: [] });
      const seen = probe().previews;
      check('cardAction, without: every hint is ui.previewCard(simState, card), two arguments', seen.length > 0 && seen.every((p) => p.args === 2), J(seen.slice(0, 3)));
    } else check('cardAction, without: a human card decision was reached', false);
  });

  // with: the hint gets the action, and the action plays
  resetProbe();
  under(WITH(), (G) => {
    const ctl = firstHumanTurn('opt-hint-1');
    if (!ctl) { check('cardAction, with: a human card decision was reached', false); return; }
    makeVm({ ctl, ui: UI({}), board: G.ui.boardFromState(ctl.state, ctl.humanSeats), log: [] });
    const off = probe().previews.splice(0);
    makeVm({ ctl, ui: UI({ [OPTION]: true }), board: G.ui.boardFromState(ctl.state, ctl.humanSeats), log: [] });
    const on = probe().previews.splice(0);
    check('cardAction, with: each hint gets the action the click would send as a third argument', off.length > 0 && off.every((p) => p.args === 3 && !p.probe), J(off.slice(0, 3)));
    check('cardAction, with: an option on reaches the hint\'s action', on.length > 0 && on.every((p) => p.args === 3 && p.probe), J(on.slice(0, 3)));
    const card = ctl.legalActions().find((a) => typeof a.card === 'string').card;
    const action = G.engine.cardAction(ctl.state, ctl.toAct(), card, { [OPTION]: true });
    const before = probe().optionPlays;
    const res = ctl.play(action);
    check('cardAction, with: the action (with its option) is accepted by the controller and reaches the engine', res.ok && action.probe === true && probe().optionPlays === before + 1, J(res.error || ''));
  });
  const w = WITH();
  let threw = false;
  let reached = false;
  under({ ...w, engine: { ...w.engine, cardAction: () => { throw new Error('broken'); } } }, (G) => {
    const c2 = firstHumanTurn('opt-hint-2');
    reached = !!c2;
    try { if (c2) makeVm({ ctl: c2, ui: UI({}), board: G.ui.boardFromState(c2.state, c2.humanSeats), log: [] }); } catch { threw = true; }
  });
  check('cardAction, with: a cardAction that throws costs the hint its action, never the view-model', reached && !threw);
}

// ---------- port-contract on the wrapper ----------
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-options-contract-'));
  try {
    fs.cpSync(path.join(ROOT, 'src'), path.join(tmp, 'src'), { recursive: true });
    fs.renameSync(path.join(tmp, 'src/game/port.js'), path.join(tmp, 'src/game/port-real.js'));
    fs.cpSync(path.join(ROOT, 'tests/kit'), path.join(tmp, 'tests/kit'), { recursive: true }); // a port may import a test wrapper (solo.mjs's copy does)
    /** Runs port-contract against the wrapper port, with `expr` building the exported groups from `p` (the wrapper's port). */
    const contract = (expr = 'p') => {
      const lines = [
        "import * as real from './port-real.js';",
        "import { withOptions } from '../../tests/kit/options-port.mjs';",
        'const p = withOptions(real);',
        `const P = ${expr};`,
        ...GROUP_NAMES.map((g) => `export const ${g} = P.${g};`),
      ];
      fs.writeFileSync(path.join(tmp, 'src/game/port.js'), `${lines.join('\n')}\n`);
      const r = spawnSync(process.execPath, [path.join(tmp, 'tests/kit/port-contract.mjs')], { encoding: 'utf8' });
      return { ok: r.status === 0, out: `${r.stdout || ''}${r.stderr || ''}` };
    };
    const good = contract();
    check('contract: the four optional fields pass port-contract (setup extras, cardAction, onFrame)', good.ok, good.out.split('\n').filter((l) => /problem|port-contract:/.test(l)).slice(0, 4).join(' | '));
    const say = (r, re) => !r.ok && re.test(r.out);
    check('contract: a reserved field is still rejected by name (ui.onKey)', say(contract('{ ...p, ui: { ...p.ui, onKey: () => {} } }'), /ui\.onKey is reserved/));
    check('contract: a cardAction the engine refuses is named', say(contract("{ ...p, engine: { ...p.engine, cardAction: () => ({ type: 'no-such-action-xyz' }) } }"), /engine\.cardAction\(state/));
    check('contract: fields without readExtras are named', say(contract('{ ...p, setup: { ...p.setup, readExtras: undefined, syncExtras: undefined } }'), /setup\.readExtras is not/));
    check('contract: a field named like one of the kit\'s own (players) is named', say(contract('{ ...p, setup: { ...p.setup, extraFieldsHtml: () => \'<input name="players">\' } }'), /name="players"/));
    const fragile = contract('{ ...p, setup: { ...p.setup, readExtras: (f) => ({ mode: f.elements.mode.value }) } }');
    check('contract: a readExtras that cannot cope with an empty form is named', say(fragile, /setup\.readExtras\(form\) on a form without/), fragile.out.split('\n').filter((l) => /port-contract:/.test(l)).slice(0, 4).join(' | '));
    check('contract: ui.onFrame that is not a function is named', say(contract("{ ...p, ui: { ...p.ui, onFrame: 'x' } }"), /ui\.onFrame is .* but must be a function/));
    // kit 2.1.2: analytics.startParams and ui.typeLabel
    const okStart = contract("{ ...p, analytics: { ...p.analytics, params: [...p.analytics.params, 'kit_mode'], startParams: () => ({ kit_mode: 'full' }) } }");
    check('contract: analytics.startParams with a whitelisted name passes', okStart.ok, okStart.out.split('\n').filter((l) => /problem|port-contract:/.test(l)).slice(0, 3).join(' | '));
    check('contract: a startParams name that is not on the whitelist is named', say(contract("{ ...p, analytics: { ...p.analytics, startParams: () => ({ kit_mode: 'full' }) } }"), /analytics\.startParams\(\) returned 'kit_mode'/));
    check('contract: a startParams that returns a non-object is named', say(contract("{ ...p, analytics: { ...p.analytics, startParams: () => 'full' } }"), /analytics\.startParams\(\) returned/));
    check('contract: a startParams that throws is named', say(contract("{ ...p, analytics: { ...p.analytics, startParams: () => { throw new Error('boom'); } } }"), /analytics\.startParams\(\) threw/));
    const okLabel = contract("{ ...p, ui: { ...p.ui, typeLabel: (t) => (t === 'human' ? 'Human' : `${t} bot`) } }");
    check('contract: ui.typeLabel passes', okLabel.ok, okLabel.out.split('\n').filter((l) => /problem|port-contract:/.test(l)).slice(0, 3).join(' | '));
    check('contract: a ui.typeLabel that gives an empty string is named', say(contract("{ ...p, ui: { ...p.ui, typeLabel: () => '' } }"), /ui\.typeLabel\('/));
    check('contract: a ui.typeLabel that is not a function is named', say(contract("{ ...p, ui: { ...p.ui, typeLabel: 'x' } }"), /ui\.typeLabel is .* but must be a function/));
    // kit 2.2: ui.gameEndText, nextGame, onGameEnd, setup.onAction and bugReport.seatView
    const okEnd = contract("{ ...p, ui: { ...p.ui, gameEndText: () => ({ kicker: 'k', headline: 'h', line: 'l', won: false }), nextGame: (s, setup) => ({ label: 'Again', extras: { ...(setup.extras || {}) } }), onGameEnd: () => {} }, setup: { ...p.setup, onAction: () => false }, bugReport: { ...p.bugReport, seatView: true } }");
    check('contract: the kit 2.2 fields pass', okEnd.ok, okEnd.out.split('\n').filter((l) => /problem|port-contract:/.test(l)).slice(0, 3).join(' | '));
    check('contract: a gameEndText that gives no object is named', say(contract("{ ...p, ui: { ...p.ui, gameEndText: () => 'x' } }"), /ui\.gameEndText\(vm\) gave/));
    check('contract: a gameEndText whose won is not true or false is named', say(contract("{ ...p, ui: { ...p.ui, gameEndText: () => ({ won: 'no' }) } }"), /ui\.gameEndText\(vm\)/));
    check('contract: a nextGame that gives no object is named', say(contract("{ ...p, ui: { ...p.ui, nextGame: () => 'x' } }"), /ui\.nextGame\(state, setup\) gave/));
    check('contract: an onGameEnd that throws with no storage is named', say(contract("{ ...p, ui: { ...p.ui, onGameEnd: () => { throw new Error('storage blocked'); } } }"), /ui\.onGameEnd\(state, info\) threw/));
    check('contract: a setup.onAction that is not a function is named', say(contract("{ ...p, setup: { ...p.setup, onAction: 'x' } }"), /setup\.onAction is .* but must be a function/));
    check('contract: a bugReport.seatView that is not true or false is named', say(contract("{ ...p, bugReport: { ...p.bugReport, seatView: 'yes' } }"), /bugReport\.seatView is .* but must be true or false/));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

done();
