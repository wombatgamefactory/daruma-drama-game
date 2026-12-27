// preview.js - "what would this card do?", always worked out on a copy. Kit file: never edited in a game.
//
// GF3: the hint is computed on a clone of the live state in which EVERY seat is manual. An engine plays a seat's
// only legal card by itself unless that seat is manual, so a hint applied to the live state (or to a copy with
// the live manual seats) could run on into another player's forced reply and show it: that would tell the viewer
// that the player holds exactly one card of the suit. On the all-manual copy the trick stops after this card.
// The game's ui.previewCard(simState, card) then reads the copy as it likes; the live state is never touched.
// kit 2.1: with engine.cardAction the hint is for the action the click would send, given as a third argument.
//
// No DOM; reads the game only inside its function, through adapter.js.

import { game } from './adapter.js';

/** The copy a hint is worked out on: engine.cloneState(state) with every seat made manual. */
export function previewState(state) {
  const { engine } = game();
  const sim = engine.cloneState(state);
  const n = Number.isInteger(sim.n) ? sim.n : (Array.isArray(sim.hands) ? sim.hands.length : 0);
  sim.manualSeats = Array.from({ length: n }, (_, s) => s);
  return sim;
}

/**
 * The game's hint for `card`, from ui.previewCard on the all-manual copy (null when the card has none). `action` (kit 2.1)
 * is what engine.cardAction says a click would send; without it previewCard gets exactly its two arguments.
 */
export function previewOnClone(state, card, action) {
  const { ui } = game();
  return action === undefined ? ui.previewCard(previewState(state), card) : ui.previewCard(previewState(state), card, action);
}
