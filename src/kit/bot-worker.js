// bot-worker.js - runs bot decisions off the main thread (module worker). Game-agnostic kit file:
// never edited in a game.
//
// In:  { id, level, view, rng }   (plain JSON, from controller.botTask())
// Out: { id, action, rng }        the chosen action and the bot's advanced RNG state
//   or { id, error }              the bot threw; the driver treats that as a failed answer
//
// The bots come from the game's port through game() (adapter.js), never from src/bots directly: a
// game may wrap its bots in the port (a test port does), and the Worker must answer as the page would.
// The adapter imports the port as a namespace, so a port that lacks a field never breaks the Worker's
// link step.
//
// Every bot gets ctx = { expired } as its third argument (GF11). With a wall-clock budget in the port
// (bots.hardTimeBudgetMs, in milliseconds) expired() turns true once that long has passed since the
// request arrived, so Hard can stop sampling and answer; with no budget it is always false. A bot that
// ignores ctx is unaffected. The game is read inside the handler, never at module load.

import { game } from './adapter.js';

self.onmessage = (e) => {
  const { id, level, view, rng } = e.data;
  try {
    const { getBot, hardTimeBudgetMs } = game().bots;
    const r = { s: rng.s };
    const t0 = performance.now();
    const expired = hardTimeBudgetMs ? () => performance.now() - t0 > hardTimeBudgetMs : () => false;
    const action = getBot(level).chooseAction(view, r, { expired });
    self.postMessage({ id, action, rng: r });
  } catch (err) {
    self.postMessage({ id, error: String((err && err.message) || err) });
  }
};
