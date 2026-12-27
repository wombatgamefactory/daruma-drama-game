// controller.js - game flow and the bot driver, with no DOM. Game-agnostic kit file: never edited in
// a game. Every access to the game goes through game() from adapter.js (the port), read when a
// controller is created and never at module load.
//
// The UI layer owns rendering and timing; this module owns everything else: creating the game from
// the setup choices, applying human and bot actions, the bot failure cap, the event log, the
// pass-and-play rule (with two or more humans, a hand is shown only after its owner has taken the
// device) and the pairing of bot tasks with their answers. It runs unchanged in Node.
//
// The words for a "deal" (hand, round, voyage ...) come from port.deal: state[deal.counter] is the
// deal number and deal.events names the engine events the kit watches.
//
// Two ways to end a deal:
//   modal mode  (no deal.endPhase)  the engine goes straight on to the next deal. The UI shows the deal end
//                                   as a playback modal and, with two or more humans, calls forgetReveal()
//                                   when it is dismissed (GF14).
//   phase mode  (deal.endPhase)     the engine rests in that phase until deal.continueAction is applied. With
//                                   any human at the table a human sends it; with none, the bot step plays
//                                   it. No hand-off cover is needed (the reckoning is public), and applying
//                                   the continue action forgets whose hand was on show (GF14).
//
// Bot contract: chooseAction(view, rng, ctx). On the main thread ctx.expired() is always false.

import { game } from './adapter.js';
import { makeRng, deriveSeed } from './rng.js';

/** Bot proposals refused in a row before the driver plays the first legal action instead. */
export const MAX_BOT_FAILURES = 3;

/** The ctx a bot gets when it thinks on the main thread: there is no wall-clock budget. */
const MAIN_THREAD_CTX = Object.freeze({ expired: () => false });

/**
 * @param {object} cfg
 * @param {{type: string, name?: string}[]} cfg.seats  seats: type 'human' or a bot level ('easy', ...)
 * @param {number|string} cfg.seed                    the UI picks it (e.g. from the clock); required
 * @param {object} [cfg.rules]                        variant overrides (the Playtest rules panel)
 * @param {number|null} [cfg.firstDealer]             default: drawn from the seed
 * @param {boolean} [cfg.autoPlayForced]              default true: a human's only legal card plays itself;
 *                                                     false: humans click it (the setup screen's learner option)
 * @param {object} [cfg.extras]                       kit 2.1: the game's own setup choices (setup.readExtras), handed to
 *                                                     engine.startGame as `extras`; left out of the call when not given
 */
export function createController(cfg) {
  const { engine, deal, bots, dealEndMode } = game();
  const phaseMode = dealEndMode === 'phase';
  const endPhase = phaseMode ? deal.endPhase : null;
  const isContinue = (action) => !!action && phaseMode && action.type === deal.continueAction.type;

  const seats = cfg.seats.map((s) => ({ type: s.type, name: s.name || '' }));
  for (const s of seats) if (s.type !== 'human') bots.getBot(s.type); // throws on an unknown level
  if (cfg.seed === undefined || cfg.seed === null) throw new Error('createController needs a seed');
  const seed = cfg.seed;
  const n = seats.length;
  const humanSeats = seats.map((s, i) => (s.type === 'human' ? i : -1)).filter((i) => i >= 0);
  const names = seats.map((s, i) => s.name || (s.type === 'human' ? (humanSeats.length === 1 ? 'You' : `Player ${i + 1}`) : `${bots.getBot(s.type).label} bot ${i + 1}`));
  const autoPlayForced = cfg.autoPlayForced !== false;
  const { extras } = cfg;
  const startArgs = { seed, players: n, rules: cfg.rules || {}, firstDealer: cfg.firstDealer ?? null, manualSeats: autoPlayForced ? [] : humanSeats };
  if (extras !== undefined) startArgs.extras = extras; // a game without setup extras gets exactly the call it always had
  const started = engine.startGame(startArgs);
  const state = started.state;
  const botRngs = seats.map((_, seat) => makeRng(deriveSeed(seed, 'bot', seat)));
  const log = []; // { text, event }
  const listeners = new Set();
  let revealedSeat = null; // pass-and-play: whose hand is on show
  let lastEvents = [];
  let botRefusals = 0; // total refused bot proposals (should stay 0)
  let workerFailures = 0; // consecutive refused answers through applyBotResult()

  function record(events) {
    for (const ev of events) {
      const text = engine.describeEvent(ev, names);
      if (text) log.push({ text, event: ev });
    }
  }
  function emit(events) {
    lastEvents = events;
    record(events);
    for (const fn of listeners) fn(api);
  }
  function apply(action) {
    // Phase mode: the deal end is public and any human may press Continue, so nobody is known to hold the
    // device when the next deal is made. Forget whose hand was on show, so the first leader (if human) gets a
    // cover (GF14).
    if (isContinue(action)) revealedSeat = null;
    const events = engine.applyAction(state, action);
    emit(events);
    return events;
  }
  /** The seat a bot decision is made for: the seat to act, or (a resting deal end with no acting seat) seat 0. */
  const actingSeat = () => (state.toAct !== null && state.toAct !== undefined ? state.toAct : 0);
  const atDealEnd = () => phaseMode && state.phase === endPhase;

  record(started.events);
  lastEvents = started.events;

  const api = {
    seed,
    seats,
    names,
    humanSeats,
    autoPlayForced,
    extras, // the setup extras this game was started with (undefined without them)
    startEvents: started.events,
    get state() { return state; },
    get log() { return log; },
    get lastEvents() { return lastEvents; },
    get botRefusals() { return botRefusals; },
    toAct() { return state.toAct; },
    isBotTurn() {
      if (atDealEnd()) return humanSeats.length === 0;
      return state.toAct !== null && seats[state.toAct].type !== 'human';
    },
    isHumanTurn() {
      if (atDealEnd()) return humanSeats.length > 0;
      return state.toAct !== null && seats[state.toAct].type === 'human';
    },
    /** True while the engine rests at a deal end waiting for the continue action (phase mode only). */
    isDealEnd() { return atDealEnd(); },
    isFinished() { return state.phase === 'over'; },
    /** Legal actions for the seat to act (whoever it is). */
    legalActions() { return engine.getValidActions(state); },
    /** Why `seat` (default: the seat to act) may not play `card` now, or null. */
    blockReason(card, seat = state.toAct) { return engine.getPlayBlockReason(state, seat === null ? -1 : seat, card); },
    view(seat) { return engine.viewFor(state, seat); },

    /** A human action by the seat to act. Returns { ok: true, events } or { ok: false, error } (never throws for a refusal). */
    play(action) {
      if (!api.isHumanTurn()) return { ok: false, error: 'It is not a human player\'s turn.' };
      const reason = engine.getActionBlockReason(state, action);
      if (reason) return { ok: false, error: reason };
      return { ok: true, events: apply(action) };
    },

    /** Plays one bot action if a bot is to act. Returns the events, or null if no bot was to act. */
    stepBot() {
      if (!api.isBotTurn()) return null;
      const seat = actingSeat();
      const bot = bots.getBot(seats[seat].type);
      for (let attempt = 0; attempt < MAX_BOT_FAILURES; attempt++) {
        let action = null;
        try { action = bot.chooseAction(engine.viewFor(state, seat), botRngs[seat], MAIN_THREAD_CTX); } catch { action = null; }
        if (action && engine.getActionBlockReason(state, action) === null) return apply(action);
        botRefusals += 1;
      }
      // Failure cap tripped: play the first legal action so the game can never hang.
      return apply(engine.legalActionsFromView(engine.viewFor(state, seat))[0]);
    },

    /**
     * For a bot that thinks elsewhere (a Web Worker): everything it needs, as plain JSON.
     * `stamp` names the decision, so a late answer for an old position can be recognised.
     * Returns null if no bot is to act. Pair it with applyBotResult().
     */
    botTask() {
      if (!api.isBotTurn()) return null;
      const seat = actingSeat();
      const inTrick = state.trick ? state.trick.plays.length : 0;
      return {
        seat,
        level: seats[seat].type,
        view: engine.viewFor(state, seat),
        rng: { s: botRngs[seat].s },
        stamp: `${state[deal.counter]}:${state.phase}:${state.trickNo}:${inTrick}:${seat}`,
      };
    },

    /**
     * Applies an answer to a botTask(): result = { action, rng } or null if the bot failed.
     * Same failure cap as stepBot(). Returns the events, 'stale' if the position has moved on,
     * or null if the answer was refused (the caller asks again; the cap guarantees that ends).
     */
    applyBotResult(task, result) {
      const now = api.botTask();
      if (!now || now.stamp !== task.stamp) return 'stale';
      const seat = task.seat;
      if (result && result.rng && Number.isInteger(result.rng.s)) botRngs[seat].s = result.rng.s;
      const action = result && result.action;
      if (action && engine.getActionBlockReason(state, action) === null) { workerFailures = 0; return apply(action); }
      botRefusals += 1;
      workerFailures += 1;
      if (workerFailures >= MAX_BOT_FAILURES) {
        workerFailures = 0;
        return apply(engine.legalActionsFromView(engine.viewFor(state, seat))[0]);
      }
      return null;
    },

    /** Plays bot turns until a human must act or the game ends (for tests and instant play). */
    runBots(limit = 10000) {
      let k = 0;
      while (api.isBotTurn() && k < limit) { api.stepBot(); k++; }
      return k;
    },

    /** Pass-and-play (2+ humans): true when the screen must hide hands until the next human confirms. */
    needsHandoff() {
      if (humanSeats.length < 2) return false;
      if (atDealEnd()) return false;
      return api.isHumanTurn() && state.toAct !== revealedSeat;
    },
    /** The human at `seat` has the device: their hand may be shown. */
    reveal(seat) {
      revealedSeat = seat;
      for (const fn of listeners) fn(api);
    },
    /**
     * Forget whose hand was on show (GF14), so the next human to act gets a cover. Phase mode does this
     * by itself when the continue action is applied; in modal mode the UI calls it when the deal-end
     * modal is dismissed with two or more humans. It does not notify subscribers: the caller renders.
     */
    forgetReveal() { revealedSeat = null; },
    /** The seat whose hand the screen may show now (null = none). */
    shownSeat() {
      if (humanSeats.length === 0) return null;
      if (humanSeats.length === 1) return humanSeats[0];
      return revealedSeat;
    },

    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  return api;
}
