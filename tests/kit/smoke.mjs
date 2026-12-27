// smoke.mjs - the Easy-bot game harness. Kit test: never edited in a game. It reaches the game through the port (the
// adapter's game()) and through the game-owned tests/game-support.mjs, and nothing else.
//
// Many games with Easy bots at every player count the port lists, many games under every non-default
// value of every Playtest switch, 1000 games with every switch off-default at once, and any named
// combinations the game lists. Every game must:
//   * terminate (no livelock: at most SMOKE.maxActions decisions), with the result written and the
//     right number of deals in the log;
//   * never have a bot proposal refused;
//   * have `toAct` an integer seat in range at every step (item 7), so a null or NaN seat cannot spin;
//   * give legalActionsFromView(view) = getValidActions(state) at every decision;
//   * keep every card in exactly one place after every action (support.conservation);
//   * deal every seat support.handSize(n, rules, state) cards at the first card decision of each deal (rules: the whole rules
//     object of that game, state: the state at that decision; a game whose switches never change the deal ignores both);
//   * hold a card for the player to act, in the engine's CARD_PHASES;
//   * show no seat a card it must not see (support.hiddenCards) in the first 30 games, at every step
//     (item 8); the deal log is left out of that scan, because earlier deals' public tricks name cards
//     that were dealt again since;
//   * satisfy the game's own support.invariants(state, events, previous) after every action (optional); `previous` is a
//     copy of the state before the action, null for the first call of a game;
//   * round-trip through JSON (play carries on from the parsed copy).
// The same seed must give an identical game (state and events); a different seed a different one.
//
// support.SMOKE = { games, maxActions, combos }. `combos` lists named combinations of switches beyond
// "all non-default" (which always runs when the game has switches): each entry { label, rules }; the
// string 'all-non-default' is accepted and ignored.
// Semantics: PERMANENTLY GREEN. Exit 1 on any failure.

import { game } from '../../src/kit/adapter.js';
import { makeRng, deriveSeed } from '../../src/kit/rng.js';
import * as support from '../game-support.mjs';
import { suite } from './lib.mjs';
import { dealsOk } from './deals.mjs';

const { check, done } = suite('smoke');

const G = game();
const { engine, deal, bots, identity } = G;
const COUNTS = identity.playerCounts;
const VARIANTS = engine.VARIANTS;
const CARD_PHASES = engine.CARD_PHASES;
const GAMES = support.SMOKE.games;
const MAX_ACTIONS_PER_GAME = support.SMOKE.maxActions;
const ALL_NON_DEFAULT_GAMES = Math.max(1000, GAMES);
const ROUND_TRIP_EVERY_STEP_GAMES = 30; // per run: the first N games round-trip after every action; the rest after every deal
const VIEW_LEAK_EVERY_STEP_GAMES = 30; // per run: the first N games check every view for hidden cards
const hasInvariants = typeof support.invariants === 'function';
const easy = bots.getBot('easy');

/** Plays a game with Easy bots through the engine; returns counters. */
function playOut(players, rules, seed, { everyStep = false, keepEvents = false } = {}) {
  const r = { refusals: 0, actions: 0, roundTripBad: 0, viewBad: 0, consBad: 0, consProblem: '', emptyToAct: 0, toActBad: 0, leakBad: 0, leakProblem: '', dealBad: 0, dealProblem: '', invBad: 0, invProblem: '', over: false, events: [] };
  const started = engine.startGame({ seed, players, rules });
  let state = started.state;
  if (keepEvents) r.events.push(...started.events);
  const fullRules = engine.resolveVariants(rules || {}); // what the support file's counts may depend on (kit 2.2.1)
  const rngs = Array.from({ length: players }, (_, s) => makeRng(deriveSeed(seed, 'bot', s)));
  const checkCons = () => {
    const c = support.conservation(state);
    if (!c.ok) { r.consBad++; r.consProblem = r.consProblem || c.problem; }
  };
  // The game's invariants get the state as it was before the action (null for the start of a game), so a rule such as
  // "the stock never grows within a round" needs no memory in the support file. It is a deep copy: the engine mutates in place.
  const checkInv = (evs, previous) => {
    if (!hasInvariants) return;
    const msg = support.invariants(state, evs, previous);
    if (msg) { r.invBad++; r.invProblem = r.invProblem || msg; }
  };
  const dealsChecked = new Set();
  checkCons();
  checkInv(started.events, null);
  while (state.toAct !== null && r.actions < MAX_ACTIONS_PER_GAME) {
    const seat = state.toAct;
    if (!Number.isInteger(seat) || seat < 0 || seat >= players) { r.toActBad++; break; }
    const cardPhase = CARD_PHASES.includes(state.phase);
    const view = engine.viewFor(state, seat);
    if (cardPhase && view.hand.length === 0) r.emptyToAct++;
    if (cardPhase && !dealsChecked.has(state[deal.counter])) {
      dealsChecked.add(state[deal.counter]);
      const want = support.handSize(players, fullRules, state);
      for (let s = 0; s < players; s++) {
        const k = engine.viewFor(state, s).hand.length;
        if (k !== want) { r.dealBad++; r.dealProblem = r.dealProblem || `seat ${s} holds ${k} cards at the start of deal ${state[deal.counter]}, expected ${want}`; }
      }
    }
    if (JSON.stringify(engine.legalActionsFromView(view)) !== JSON.stringify(engine.getValidActions(state))) r.viewBad++;
    if (everyStep) {
      const text = JSON.stringify({ ...view, [deal.log]: null });
      for (const c of support.hiddenCards(state, seat)) {
        if (text.includes(`"${c}"`)) { r.leakBad++; r.leakProblem = r.leakProblem || `card ${c} is in the view of seat ${seat}`; }
      }
    }
    const action = easy.chooseAction(view, rngs[seat], { expired: () => false });
    if (engine.getActionBlockReason(state, action) !== null) { r.refusals++; break; }
    const dealBefore = state[deal.counter];
    const before = hasInvariants ? JSON.parse(JSON.stringify(state)) : null;
    const evs = engine.applyAction(state, action);
    if (keepEvents) r.events.push(...evs);
    r.actions++;
    checkCons();
    checkInv(evs, before);
    if (everyStep || state[deal.counter] !== dealBefore || state.toAct === null) {
      const text = JSON.stringify(state);
      const copy = JSON.parse(text);
      if (JSON.stringify(copy) !== text) r.roundTripBad++;
      state = copy; // continue on the round-tripped copy
    }
  }
  r.over = state.phase === 'over' && state.result !== null && dealsOk(players, state[deal.log].length, fullRules);
  r.state = state;
  return r;
}

/** `games` games under `rules`; `playersFor(i)` gives game i's player count. */
function run(label, playersFor, rules, games = GAMES) {
  const t = { refusals: 0, unfinished: 0, rt: 0, view: 0, cons: 0, consProblem: '', actions: 0, empty: 0, toAct: 0, leak: 0, leakProblem: '', deal: 0, dealProblem: '', inv: 0, invProblem: '' };
  for (let i = 0; i < games; i++) {
    const r = playOut(playersFor(i), rules, deriveSeed('smoke', label, i), { everyStep: i < Math.max(ROUND_TRIP_EVERY_STEP_GAMES, VIEW_LEAK_EVERY_STEP_GAMES) });
    t.refusals += r.refusals; t.rt += r.roundTripBad; t.view += r.viewBad; t.cons += r.consBad; t.actions += r.actions; t.empty += r.emptyToAct;
    t.toAct += r.toActBad; t.leak += r.leakBad; t.deal += r.dealBad; t.inv += r.invBad;
    t.consProblem = t.consProblem || r.consProblem; t.leakProblem = t.leakProblem || r.leakProblem;
    t.dealProblem = t.dealProblem || r.dealProblem; t.invProblem = t.invProblem || r.invProblem;
    if (!r.over) t.unfinished++;
  }
  check(`${label}: ${games} games terminate with the result and every deal logged`, t.unfinished === 0, `${t.unfinished} unfinished`);
  check(`${label}: zero refused bot actions`, t.refusals === 0, `${t.refusals}`);
  check(`${label}: toAct is a seat in range at every step`, t.toAct === 0, `${t.toAct}`);
  check(`${label}: legalActionsFromView = getValidActions at every decision`, t.view === 0, `${t.view}`);
  check(`${label}: card conservation after every action`, t.cons === 0, `${t.cons}: ${t.consProblem}`);
  check(`${label}: every seat is dealt handSize(n) cards`, t.deal === 0, `${t.deal}: ${t.dealProblem}`);
  check(`${label}: the player to act always holds a card`, t.empty === 0, `${t.empty}`);
  check(`${label}: no view shows a hidden card (first ${VIEW_LEAK_EVERY_STEP_GAMES} games, every step)`, t.leak === 0, `${t.leak}: ${t.leakProblem}`);
  if (hasInvariants) check(`${label}: the game's own invariants hold after every action`, t.inv === 0, `${t.inv}: ${t.invProblem}`);
  check(`${label}: state JSON round-trips`, t.rt === 0, `${t.rt}`);
  console.log(`  ${label}: ${games} games, ${(t.actions / games).toFixed(0)} decisions/game`);
}

const t0 = process.hrtime.bigint();
const countFor = (i) => COUNTS[i % COUNTS.length];
const rotateOver = (def) => {
  const only = def.onlyFor ? def.onlyFor.filter((n) => COUNTS.includes(n)) : COUNTS;
  const list = only.length ? only : COUNTS;
  return (i) => list[i % list.length];
};

for (const n of COUNTS) run(`std ${n}p`, () => n, {});
for (const def of VARIANTS) {
  for (const value of def.values) {
    if (value === def.default) continue;
    run(`${def.name}=${value}`, rotateOver(def), { [def.name]: value });
  }
}
// Every switch off-default at once (the Playtest panel allows it), and the game's own named combinations.
if (VARIANTS.length) {
  run('all non-default', countFor, Object.fromEntries(VARIANTS.map((v) => [v.name, v.values.find((x) => x !== v.default) ?? v.default])), ALL_NON_DEFAULT_GAMES);
}
for (const combo of support.SMOKE.combos) {
  if (combo && typeof combo === 'object' && combo.rules) run(`combo ${combo.label || JSON.stringify(combo.rules)}`, countFor, combo.rules);
}

// Every listed player count starts a game.
check('every player count in identity.playerCounts starts a game', COUNTS.every((n) => engine.startGame({ seed: 1, players: n, rules: {} }).state.n === n));

// Determinism: same seed, same game (state and events).
{
  const n = COUNTS[COUNTS.length - 1];
  const once = (seed) => { const r = playOut(n, {}, seed, { keepEvents: true }); return JSON.stringify([r.state, r.events]); };
  check('same seed -> identical game (state and events)', once('det-1') === once('det-1'));
  check('different seed -> different game', once('det-1') !== once('det-2'));
}
console.log(`  smoke time ${(Number(process.hrtime.bigint() - t0) / 1e9).toFixed(1)} s`);
done();
