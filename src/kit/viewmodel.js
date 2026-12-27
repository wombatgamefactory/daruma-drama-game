// viewmodel.js - everything the game screen needs, worked out from the controller, the board being shown and the
// page's flags. Kit file: never edited in a game. Pure (no DOM), so the pass-and-play rules are tested in Node:
//
//   * a lone human's hand is always on show;
//   * with two or more humans a hand is on show ONLY while it is that human's own decision, after they confirmed
//     the cover, and never while a replay of what just happened, a deal-end modal or a resting deal end is on screen;
//   * in a card phase (engine.CARD_PHASES) every card of the hand to act carries a block reason or null, and every
//     legal card a hint from the game's ui.previewCard, worked out on an all-manual copy (preview.js, GF3); with
//     engine.cardAction (kit 2.1) the hint is for the action the click would send under the page's ui.options;
//   * phase mode (deal.endPhase): at a resting deal end `canContinue` is true when a human is at the table.
//
// Then the game's ui.vmExtra(vm, { ctl, ui }) is merged over the result; it may add fields or replace state,
// board, frame, ui and hand (a game may sort the hand and keep only public state).
//
//   vm = { state, board, frame, names, types, humanSeats, me, shown, hand, view, reasons, hints, myTurn,
//          canContinue, ui, log, ...vmExtra }

import { game } from './adapter.js';
import { previewOnClone } from './preview.js';

/**
 * @param {object} p
 * @param {object} p.ctl     the controller
 * @param {object} p.ui      the page's flags: { frame, modal, selected, note, panels, ... }
 * @param {object} p.board   the board to draw (a playback frame's, or the live one)
 * @param {object[]} p.log   log entries
 */
export function makeVm({ ctl, ui, board, log }) {
  const G = game();
  const st = ctl.state;
  const endPhase = G.dealEndMode === 'phase' ? G.deal.endPhase : null;
  const atDealEnd = endPhase !== null && st.phase === endPhase;
  const isLive = !ui.frame;
  const humans = ctl.humanSeats;
  const revealed = ctl.shownSeat();
  let handSeat = null;
  if (humans.length === 1) handSeat = humans[0];
  else if (humans.length > 1 && isLive && !ui.modal && !atDealEnd && ctl.isHumanTurn() && revealed === st.toAct) handSeat = st.toAct;
  const me = handSeat !== null ? handSeat : (revealed !== null ? revealed : (humans[0] !== undefined ? humans[0] : 0));
  const view = isLive && handSeat !== null ? ctl.view(handSeat) : null;
  const myTurn = !!view && st.toAct === handSeat && st.phase !== 'over' && !atDealEnd && !ui.modal;
  const canContinue = endPhase !== null && isLive && atDealEnd && humans.length > 0;
  let hand = null;
  if (handSeat !== null) hand = isLive ? view.hand : ((board.hands && board.hands[handSeat]) || []);
  const reasons = new Map();
  const hints = new Map();
  const cardAction = typeof G.engine.cardAction === 'function' ? G.engine.cardAction : null;
  /** The action a click on `c` would send, for its hint (kit 2.1); undefined without cardAction or when it throws. */
  const actionOf = (c) => {
    if (!cardAction) return undefined;
    try { return cardAction(st, handSeat, c, { ...(ui.options || {}) }); } catch { return undefined; }
  };
  if (myTurn && G.engine.CARD_PHASES.includes(st.phase)) {
    for (const c of hand) {
      const r = ctl.blockReason(c, handSeat);
      reasons.set(c, r);
      if (!r) hints.set(c, previewOnClone(st, c, actionOf(c)));
    }
  }
  const vm = {
    state: st, board, frame: ui.frame || null, names: ctl.names, types: ctl.seats.map((s) => s.type), humanSeats: humans,
    me, shown: handSeat, hand, view, reasons, hints, myTurn, canContinue, ui, log,
  };
  if (typeof G.ui.vmExtra === 'function') {
    const extra = G.ui.vmExtra(vm, { ctl, ui });
    if (extra && typeof extra === 'object') Object.assign(vm, extra);
  }
  return vm;
}
