// hooks.js - where game events leave the page: local stats, analytics and the bug report's action log. Kit file:
// never edited in a game. No DOM; reads the game only inside its functions, through adapter.js.
//
//   const hooks = createHooks();
//   hooks.start(ctl);          a game has been dealt (new game or Play again): records the start, fires onGameStart
//   hooks.events(events);      every batch of engine events: action log, then trick / deal end / game end (once)
//   hooks.leave();             the page leaves a game (Quit, Change setup, a new game): abandoned if it had started
//   hooks.onVariantChange(info), hooks.onRulesOpened(source), hooks.onStatsOpened(), hooks.onStatsExported()
//
// Kit 2.2: a game that keeps its own progress has ui.onGameEnd(state, { human, extras }), called once per finished game, before
// the stats record and the analytics event (so both may read what it saved). `human` says whether seat 1 was a person; `extras`
// is the setup extras of that game (undefined without them).
//
// Each hook is guarded, so a failure can never reach the game, and a failed hook is written to the bug report's
// event log ('hook-failed'). GF6: the local stats record is written in a try/finally, so a stats failure can never
// stop the analytics event that follows it.
//
// The info object (sessionInfo) every hook gets:
//   { seed, players, seats: [{ type, name }], names, humanSeats, rules, rulesCode, <deal.counter>, startedAt, state, extras? }
// where <deal.counter> is the port's deal counter ('handNo', 'roundNo'), `state` the live engine state (read-only) and `extras` (kit 2.1.2)
// the game's setup extras, present only when the game has them.

import { game } from './adapter.js';
import { statsStore, createRecorder } from './stats-store.js';
import * as analytics from './analytics.js';
import { logActionEvent, logEvent } from './bug-report.js';

/** True when a game is under way: started (a trick played or a deal past the first) and not finished. */
export function hasStarted(ctl) {
  if (!ctl || ctl.isFinished()) return false;
  const counter = game().deal.counter;
  return (ctl.state.trickNo || 0) + (ctl.state[counter] || 0) > 0;
}

/** The info object for a controller (see the header). */
export function sessionInfo(ctl, startedAt = 0) {
  const counter = game().deal.counter;
  return {
    seed: ctl.seed,
    players: ctl.seats.length,
    seats: ctl.seats.map((s) => ({ type: s.type, name: s.name })),
    names: [...ctl.names],
    humanSeats: [...ctl.humanSeats],
    rules: { ...ctl.state.rules },
    rulesCode: ctl.state.rulesCode,
    [counter]: ctl.state[counter],
    startedAt,
    state: ctl.state,
    ...(ctl.extras !== undefined ? { extras: ctl.extras } : {}), // kit 2.1.2: the setup extras (kit 2.1.0), only when the game has them
  };
}

export function createHooks({ recorder = createRecorder(statsStore), now = () => Date.now() } = {}) {
  let ctl = null;
  let startedAt = 0;
  let gameOverFired = false;
  const failures = [];

  /** A hook that can never throw; a failure is logged to the bug report and kept for tests. */
  const guard = (name, fn) => (arg) => {
    try { fn(arg); } catch (err) {
      const text = `${name}: ${err && err.message ? err.message : err}`;
      failures.push(text);
      try { logEvent('hook-failed', text); } catch { /* the bug report must not break the game either */ }
    }
  };

  const onGameStart = guard('onGameStart', (info) => { try { recorder.gameStart(info); } finally { analytics.trackGameStart(info); } });
  const onTrickEnd = guard('onTrickEnd', (info) => analytics.trackTrickEnd(info));
  const onHandEnd = guard('onHandEnd', (info) => analytics.trackHandEnd(info));
  const onProgress = guard('ui.onGameEnd', (info) => { // kit 2.2: the game's own record of a finished game
    const { ui } = game();
    if (typeof ui.onGameEnd === 'function') ui.onGameEnd(info.state, { human: info.humanSeats.includes(0), extras: info.extras });
  });
  const onGameEnd = guard('onGameEnd', (info) => { try { recorder.gameEnd(info); } finally { analytics.trackGameEnd(info); } });
  const onVariantChange = guard('onVariantChange', (info) => analytics.trackVariantChanged(info));
  const onRulesOpened = guard('onRulesOpened', () => analytics.trackRulesOpened());
  const onGameAbandoned = guard('onGameAbandoned', () => analytics.trackGameAbandoned());
  const onStatsOpened = guard('onStatsOpened', () => analytics.trackStatsViewed());
  const onStatsExported = guard('onStatsExported', () => analytics.trackStatsExported());

  /** 'human' or the bot level of a seat (null when no game is running): the bug report's action log records it. */
  const seatType = (seat) => (ctl && ctl.seats[seat] ? ctl.seats[seat].type : null);

  return {
    onGameStart, onTrickEnd, onHandEnd, onGameEnd, onVariantChange, onRulesOpened, onGameAbandoned, onStatsOpened, onStatsExported,
    seatType,
    /** The failed hooks so far, as 'name: message' lines (tests). */
    failures: () => [...failures],
    sessionInfo: () => sessionInfo(ctl, startedAt),
    /** A new game has been dealt on `controller`. */
    start(controller) {
      ctl = controller;
      startedAt = now();
      gameOverFired = false;
      onGameStart(sessionInfo(ctl, startedAt));
    },
    /** One batch of engine events (ctl.lastEvents). */
    events(events) {
      if (!ctl) return;
      const { deal } = game();
      const info = sessionInfo(ctl, startedAt);
      for (const ev of events) {
        try { logActionEvent(ev, seatType); } catch { /* the action log is best effort */ }
        if (ev.type === deal.events.trick) onTrickEnd({ ...info, event: ev });
        else if (ev.type === deal.events.end) onHandEnd({ ...info, event: ev, record: ctl.state[deal.log][ev[deal.counter]] });
        else if (ev.type === deal.events.gameEnd && !gameOverFired) {
          gameOverFired = true;
          onProgress(info);
          onGameEnd({ ...info, result: ev, durationMs: now() - startedAt });
        }
      }
    },
    /** The page is leaving the current game: an abandonment if it had started and was not finished. */
    leave() {
      if (ctl && hasStarted(ctl)) onGameAbandoned(sessionInfo(ctl, startedAt));
      ctl = null;
    },
  };
}
