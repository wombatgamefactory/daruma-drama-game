// game-support.mjs - what the shared tests (tests/kit/*.mjs) need to know about this game and the browser must never
// load. Game-owned; imported only by tests.

import { conservation as gameConservation } from './lib.mjs';

/** Node suites of this game's own, run after the shared ones (names under tests/). */
export const NODE_SUITES = ['rules.mjs', 'conformance.mjs', 'controller-game.mjs', 'bots.mjs', 'sim-check.mjs', 'ui-game.mjs', 'stats-game.mjs'];
/** The subset that needs only the engine and bots (run-all --engine). */
export const ENGINE_SUITES = ['rules.mjs', 'conformance.mjs', 'bots.mjs', 'sim-check.mjs'];

/** The game's own browser suites, run by the shared browser suites when they have finished. */
export const GAME_BROWSER_SUITES = { ui: ['ui-game-browser.mjs'], stats: ['stats-game-browser.mjs'], qa: ['qa/qa-game.mjs'] };

/** Every card must be in exactly one place: returns { ok, problem }. */
export const conservation = gameConservation;

/** A fall line never holds more than the line limit. */
export function invariants(state) {
  const over = state.lines.findIndex((l) => l.length > state.params.lineLimit);
  return over >= 0 ? `seat ${over} has ${state.lines[over].length} cards on a line of ${state.params.lineLimit}` : null;
}

/** Cards that the viewer at `seat` must never see: other hands, the set-aside cards and other seats' hidden first falls. */
export function hiddenCards(state, seat) {
  return [
    ...state.hands.flatMap((h, s) => (s === seat ? [] : h)),
    ...state.setAside,
    ...(state.pending ? state.pending.filter((c, s) => c !== null && s !== seat) : []),
  ];
}

/** The table model's equality, ignoring the fields that exist only while a frame is on screen. */
export { sameBoard } from '../src/ui/board.js';

/** The view-model holds the live state, so it is not scanned for hidden cards (the markup is). */
export const VM_IS_PUBLIC = false;

// The counts of the rules, written out here (never read from the engine or from the state being checked). `rules` is the
// whole rules object; without it the game is the standard one. Three switches change them:
//   HAND_SIZE ten     ten cards each at every player count
//   FIRST_FALL top    the first card dealt to each seat is laid down before anyone plays, so a hand starts one card short
//   FORMAT shrinking  banked cards stay out of the deck: each hand deals as many as the rest allows, up to 11 (10 with
//                     ten-card hands), and the game ends when 4 each cannot be dealt
const deckOf = (n, rules) => (n === 3 && rules.DECK_3P === 'drop_purple' ? 44 : 55);
const capOf = (rules) => (rules.HAND_SIZE === 'ten' ? 10 : 11);
const takenFirst = (rules) => (rules.FIRST_FALL === 'top' ? 1 : 0);

/**
 * Cards each seat holds at the first decision of a hand. Only the shrinking deck needs `state`: the cards banked so far
 * (the score piles) are what is no longer in the deck. Without a state it is the game's first hand.
 */
export function handSize(n, rules = {}, state = null) {
  if (rules.FORMAT === 'shrinking') {
    const banked = state ? state.piles.reduce((a, pile) => a + pile.length, 0) : 0;
    return Math.min(capOf(rules), Math.floor((deckOf(n, rules) - banked) / n)) - takenFirst(rules);
  }
  const standard = n === 5 ? 9 : 11;
  return (rules.HAND_SIZE === 'ten' ? 10 : standard) - takenFirst(rules);
}

/** Hands in a whole game: everyone deals once, twice each with two players. */
export const dealsPerGame = (n) => (n === 2 ? 4 : n);

/**
 * The fewest and most hands of a whole game. Fixed on the score pad. With the shrinking deck: fewest when every hand
 * banks all it can (all the cards dealt but one winning card a trick), most when each banks only one (the winner of the
 * first trick has the first fall on their line, so a hand always banks at least one).
 */
export function dealsRange(n, rules = {}) {
  if (rules.FORMAT !== 'shrinking') return [dealsPerGame(n), dealsPerGame(n)];
  let left = deckOf(n, rules);
  let fewest = 0;
  while (Math.floor(left / n) >= 4) {
    const h = Math.min(capOf(rules), Math.floor(left / n));
    left -= n * h - (h - 1);
    fewest++;
  }
  return [fewest, deckOf(n, rules) - 4 * n + 1];
}

/** The smoke harness: games per run and a livelock cap (a 5-player game is under 300 decisions, a 2-player game about 100). */
export const SMOKE = { games: 1000, maxActions: 600, combos: [] };

/** One Playtest switch the controller, stats and QA tests flip to prove the rules code. */
export const SWITCH = { name: 'LINE_LIMIT', value: '2' };

/** What the log says when the lone human acts. */
export const YOU_PATTERN = /^You (win|lead|play)/;

/** A card id that is outside the deck (the shared tests play it and expect a refusal). */
export const NEVER_LEGAL = 'red-0';

/** A human decision other than "play a card": none. The first fall is a card click. */
export const humanStepNode = null;
export const humanStep = null;

/**
 * The stored names, as LITERALS (never read from the port: a test that reads the port cannot catch a moved key). They are
 * what the live game has written since it went up; they never change, or its players lose their saved results.
 */
export const STORED_NAMES = {
  storeKey: 'daruma-stats-v1',
  archiveKey: 'daruma-bugreports-v1',
  exportPrefix: 'daruma-drama',
  reportIdPrefix: 'daruma',
  analyticsName: 'daruma-drama',
};

const w = (...parts) => parts.join('');
const append = (file, text) => ({ file, apply: (t) => `${t}\n${text}\n` });

/** This game's side of the publication sweep (tests/kit/qa/sweep.mjs). */
export const SWEEP = {
  internalDocs: [w('daruma-drama-web-', 'game')],
  // The recorded games of the original simulator name the scripts that made them.
  // The font licence must carry each family's copyright line as its authors wrote it, and one of them holds an address.
  skipPaths: [{ rule: 'internal-doc', path: '^tests/fixtures/python-' }, { rule: 'email', path: '^assets/fonts/licence\\.txt$' }],
  oldTitles: [w('seven', '-falls'), w('Seven', ' Falls')],
  taskLabels: ['\\bQ[0-9]{1,2}\\b'],
  plants: [
    { name: 'the old working title', rule: 'old-title', ...append('README.md', w('Once called Seven', ' Falls.')) },
    { name: 'a question number', rule: 'task-label', ...append('src/ui/text.js', w('// see Q', '7')) },
  ],
};
