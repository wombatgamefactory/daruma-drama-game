// phase-port.mjs - a TEST-ONLY port that turns a game's modal deal end into an engine PHASE, so the kit's
// phase mode (the way a game rests in an engine phase at the end of a deal and waits for a Continue
// action) can be tested without a second game. Kit file; the game's own port.js is never touched.
//
// A modal game's engine goes straight from the last trick of a deal to the next deal inside one
// applyAction call. This wrapper cuts that call in two:
//
//   1. applyAction returns the events up to and including the deal-end event (port.deal.events.end), and
//      leaves the state RESTING in the phase END_PHASE (state.toAct is the next deal's leader, as a game
//      that rests in its own phase has it). The next deal has already been made by the real engine; the
//      wrapper only hides it behind the phase and keeps the events after the deal end (the deal-start
//      event, port.deal.events.start, first) for later.
//   2. The one legal action is { type: 'continue' }. Applying it puts the real phase back and returns the
//      kept events. After the last deal there is no rest: the game goes straight to 'over'.
//
// The words come from the port (deal.events.start, deal.events.end), so a game with any vocabulary gets
// the phase-mode checks; a game that already ends deals in a phase is tested as it is.
//
// How it is used:
//   import { useGame } from '../../src/kit/adapter.js';
//   import { makePhasePort } from './phase-port.mjs';
//   await useGame(await makePhasePort());      // before createController(); useGame(null) restores the real port
//
// Everything else in the port (identity, names, stats, analytics ...) is the game's own, unchanged.
// Bots are wrapped so that in END_PHASE they answer { type: 'continue' } and in every other phase they
// are the real bots, untouched.

export const END_PHASE = 'dealEndRest'; // a phase name no game uses
export const CONTINUE = Object.freeze({ type: 'continue' });

/** The game's engine with the deal end as a resting phase. `dealEvents` is the port's deal.events. */
export function phaseEngine(inner, dealEvents) {
  const text = 'The deal is over: continue to the next deal.';
  return {
    ...inner,
    applyAction(state, action, opts) {
      if (state.phase === END_PHASE) {
        if (!action || action.type !== CONTINUE.type) throw new Error(text);
        const kept = state.keptEvents;
        state.phase = state.resumePhase;
        delete state.resumePhase;
        delete state.keptEvents;
        return kept;
      }
      const events = inner.applyAction(state, action, opts);
      const i = events.findIndex((e) => e.type === dealEvents.end);
      if (i < 0 || state.phase === 'over') return events; // no deal end, or the game ended: nothing to rest on
      const after = events.slice(i + 1);
      if (after.length < 1 || after[0].type !== dealEvents.start) {
        throw new Error(`phase-port: expected '${dealEvents.start}' right after '${dealEvents.end}', got ${after.map((e) => e.type).join(',') || 'nothing'}`);
      }
      state.resumePhase = state.phase;
      state.keptEvents = after;
      state.phase = END_PHASE;
      return events.slice(0, i + 1);
    },
    getValidActions(state) {
      if (state.phase === END_PHASE) return [{ ...CONTINUE }];
      return inner.getValidActions(state);
    },
    getPlayBlockReason(state, seat, card) {
      if (state.phase === END_PHASE) return text;
      return inner.getPlayBlockReason(state, seat, card);
    },
    getActionBlockReason(state, action) {
      if (state.phase === END_PHASE) return action && action.type === CONTINUE.type ? null : text;
      return inner.getActionBlockReason(state, action);
    },
    legalActionsFromView(view) {
      if (view.phase === END_PHASE) return [{ ...CONTINUE }];
      return inner.legalActionsFromView(view);
    },
  };
}

/**
 * The game's page-shell fields for the phase-mode engine. A modal game's frames carry the deal end as a `modal`
 * (hold Infinity); in phase mode the deal end is the resting phase, so the wrapper keeps the last modal it saw,
 * takes `modal` off the frame (held 0 with a human at the table, 3500 ms at an all-bot table, as a phase game
 * does) and draws the resting deal end from that modal: dealEndPanel(vm, null) answers only while the board rests
 * in END_PHASE.
 */
export function phaseUi(inner) {
  if (!inner) return inner;
  let lastModal = null;
  return {
    ...inner,
    buildFrames(board, events, ctl) {
      const frames = inner.buildFrames(board, events, ctl) || [];
      return frames.map((f) => {
        if (!f.modal) return f;
        lastModal = f.modal;
        const { modal, ...rest } = f; // eslint-disable-line no-unused-vars
        return { ...rest, hold: ctl && ctl.humanSeats && ctl.humanSeats.length ? 0 : 3500 };
      });
    },
    dealEndPanel(vm, modal) {
      if (modal) return inner.dealEndPanel(vm, modal);
      if (!vm.board || vm.board.phase !== END_PHASE || !lastModal) return null;
      return inner.dealEndPanel(vm, lastModal);
    },
  };
}

/** The game's port with a phase-mode engine, deal group and bots (and, from kit 2.0, its ui and setup groups). */
export async function makePhasePort() {
  const real = await import('../../src/game/port.js');
  const wrapped = new Map();
  const getBot = (level) => {
    const bot = real.bots.getBot(level);
    if (!wrapped.has(level)) {
      wrapped.set(level, { ...bot, chooseAction: (view, rng, ctx) => (view.phase === END_PHASE ? { ...CONTINUE } : bot.chooseAction(view, rng, ctx)) });
    }
    return wrapped.get(level);
  };
  return {
    identity: real.identity,
    names: real.names,
    engine: phaseEngine(real.engine, real.deal.events),
    deal: { ...real.deal, endPhase: END_PHASE, continueAction: { ...CONTINUE } },
    bots: { ...real.bots, getBot },
    art: real.art,
    stats: real.stats,
    analytics: real.analytics,
    bugReport: real.bugReport,
    ui: phaseUi(real.ui),
    setup: real.setup,
  };
}
