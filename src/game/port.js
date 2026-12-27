// port.js - everything the browser game kit (src/kit/) needs from this game. It is the ONLY game file the kit imports
// (through src/kit/adapter.js), and it holds eleven plain objects. tests/kit/port-contract.mjs checks it and says what
// is wrong in words.
//
// Rules for this file:
//   * It loads with NO DOM: in Node, and in the bot Worker.
//   * Anything taken from a src/ui/ module must be a function or sit inside one (art.builtIn is `() => table`, never the
//     table). The kit imports this file while src/ui/ modules import the kit, so a value read at module load can hit the
//     temporal dead zone. Constants may come straight from src/engine/, src/bots/ and src/game/words.js.

import * as E from '../engine/index.js';
import { getBot, botLevels } from '../bots/index.js';
import * as W from './words.js';
import { stats } from './stats.js';
import { builtInTable } from '../ui/assets.js';
import { boardFromState, buildFrames, chosenFall } from '../ui/board.js';
import { tableHtml, handBoxHtml, sideHtml, dealEndPanel, rankTotalHtml, scorePadHtml, avatar } from '../ui/components.js';
import { trickSentence, previewText, tiebreakText, handEndText } from '../ui/text.js';
import { previewCard } from '../ui/preview.js';
import { heroHtml, howToPlayHtml, STRIP } from '../ui/landing.js';

export const identity = {
  name: W.GAME_NAME,
  slug: W.GAME_SLUG,
  tagline: W.TAGLINE, // the kit's hero hook
  publishUrl: W.PUBLISH_URL,
  rulebookUrl: W.RULEBOOK_URL,
  footer: W.FOOTER,
  playerCounts: [2, 3, 4, 5],
  maxSeats: 5,
};

// Literal strings, never derived from the slug: a stored key must never move when the slug or the display name is
// edited. They are what the live game has stored and sent since it went up; they never change, or its players lose
// their saved results.
export const names = {
  storeKey: 'daruma-stats-v1',
  archiveKey: 'daruma-bugreports-v1',
  exportPrefix: 'daruma-drama',
  reportIdPrefix: 'daruma',
  analyticsName: 'daruma-drama',
};

export const engine = {
  startGame: E.startGame,
  applyAction: E.applyAction,
  getValidActions: E.getValidActions,
  getPlayBlockReason: E.getPlayBlockReason,
  getActionBlockReason: E.getActionBlockReason,
  viewFor: E.viewFor,
  legalActionsFromView: E.legalActionsFromView,
  describeEvent: E.describeEvent,
  VARIANTS: E.VARIANTS, // the Playtest rules panel
  DEFAULT_RULES: E.DEFAULT_RULES,
  rulesCode: E.rulesCode,
  resolveVariants: E.resolveVariants,
  CARD_PHASES: ['fall', 'play'], // a card click chooses the first fall, or plays to the trick
  cardAction: (state, seat, card) => ({ type: state.phase === 'fall' ? 'fall' : 'play', card }),
};

// Modal mode: the engine goes straight from the last trick of a hand to the next deal, and the page pauses on a frame.
export const deal = {
  word: 'hand',
  counter: 'handNo',
  log: 'handLog',
  logKind: 'hand',
  events: { start: 'hand-started', trick: 'trick-won', end: 'hand-ended', gameEnd: 'game-over' },
};

export const bots = { getBot, botLevels };

export const art = {
  builtIn: () => builtInTable(),
};

export { stats };

export const analytics = {
  params: [], // trump_trick_pct is one of the kit's shared names
  gameEnd: ({ state: st }) => (st && st.measures.tricks ? { trump_trick_pct: Math.round((100 * st.measures.trumpTricks) / st.measures.tricks) } : {}),
};

export const bugReport = {
  /** One engine event -> one action-log entry, or null. `seatType(seat)` gives 'human' or the bot level. */
  actionEntry(ev, seatType) {
    switch (ev.type) {
      case 'card-played':
        return { kind: 'play', handNo: ev.handNo, trickNo: ev.trickNo, seat: ev.seat, seatType: seatType(ev.seat), card: ev.card, auto: !!ev.auto };
      case 'fall-chosen':
        return { kind: 'fall-chosen', handNo: ev.handNo, seat: ev.seat, seatType: seatType(ev.seat), auto: !!ev.auto };
      case 'trick-won':
        return { kind: 'trick-won', handNo: ev.handNo, trickNo: ev.trickNo, seat: ev.winner, seatType: seatType(ev.winner), card: ev.card, bankSize: ev.bankSize };
      case 'hand-ended':
        return { kind: 'hand-ended', handNo: ev.handNo, scores: ev.scores, totals: ev.totals };
      default:
        return null;
    }
  },
};

export const ui = {
  boardFromState: (state, humanSeats) => boardFromState(state, humanSeats),
  buildFrames: (board, events, ctl) => buildFrames(board, events, {
    names: ctl.names,
    describe: E.describeEvent,
    trickText: trickSentence,
    liveHands: (s) => ctl.state.hands[s],
    fall: chosenFall(events, ctl.state),
  }),
  tableHtml: (vm) => tableHtml(vm), // holds the .area-centre a click skips a pause on
  handBoxHtml: (vm) => handBoxHtml(vm), // the hand, with #preview and #note (the markup contract)
  sideHtml: (vm) => sideHtml(vm), // the score pad, the log and the discard pile
  previewCard: (simState, card) => previewCard(simState, card), // called on an all-manual copy
  previewText: (hint, names2) => previewText(hint, names2),
  dealEndPanel: (vm, modal) => (modal ? dealEndPanel(vm, modal) : null),
  dealEndLog: (event, names2) => handEndText(event, names2),
  rankTotalHtml: (vm, entry) => rankTotalHtml(vm, entry),
  scorePadHtml: (vm) => scorePadHtml(vm),
  avatarHtml: (seat, cls) => avatar(seat, cls),
  tiebreakText: (result, names2) => tiebreakText(result, names2),
  // The tag line heads the final result. The bar under "Look at the table" keeps the shell's "Game over."
  gameEndText: (vm) => (vm.ui && vm.ui.endClosed ? {} : { kicker: W.TAGLINE }),
};

export const setup = {
  heroHtml: () => heroHtml(),
  subLine: W.SUB_LINE,
  strip: () => STRIP,
  howToPlayHtml: () => howToPlayHtml(),
};
