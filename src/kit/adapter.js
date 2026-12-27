// adapter.js - the ONLY kit file that imports the game. Every other kit module reaches the game
// through game(). Kit file: never edited in a game.
//
// game() returns the port's groups with every built optional field defaulted, frozen, plus one
// derived value, dealEndMode ('phase' when deal.endPhase is set, else 'modal').
//
// Rules that keep this safe:
//   * The port is imported as a namespace, so a missing export is just `undefined` here and never a
//     link error (a link error would kill the bot Worker).
//   * game() is built on its first call, never at module load, and no kit module calls it at module
//     top level. Reading `port.x` while port.js is still loading (an import cycle) is a temporal
//     dead zone error; that is why port.js may only hold functions that reach into src/ui/.
//   * The adapter rejects nothing. tests/kit/port-contract.mjs does that.
//   * Reserved fields (designed, not built yet) have no default and are never read.

import * as port from '../game/port.js';

/** Every group a port may export (part A reads the first nine; ui and setup are read from kit 2.0). */
export const GROUP_NAMES = ['identity', 'names', 'engine', 'deal', 'bots', 'art', 'stats', 'analytics', 'bugReport', 'ui', 'setup'];

/** Defaults of the built optional fields. A field that is required has no entry. */
const DEFAULTS = {
  identity: { defaultNames: [] },
  names: {},
  engine: {
    VARIANTS: [],
    DEFAULT_RULES: {},
    rulesCode: () => 'std',
    resolveVariants: () => ({}),
    CARD_PHASES: ['play'],
    cloneState: (state) => JSON.parse(JSON.stringify(state)),
    cardAction: null, // kit 2.1: null = a card click sends { type: 'play', card }
  },
  deal: { logKind: 'hand', endPhase: null, continueAction: null },
  bots: { hardTimeBudgetMs: null },
  art: {},
  stats: { sums: () => ({}), columns: {}, lead: null, section: null, rulesNote: '', isRecord: () => true },
  analytics: { gameEnd: () => ({}) },
  bugReport: { seatView: false }, // kit 2.2
  ui: { gameEndText: null, nextGame: null, onGameEnd: null, dealEndLog: null, scorePadHtml: null, avatarHtml: null, rulesText: null, vmExtra: null, onPreview: null, onFrame: null },
  setup: { extraSectionsHtml: null, seatFieldsHtml: null, extraFieldsHtml: null, readExtras: null, syncExtras: null, onAction: null },
};

let source = null; // a port-like object that replaces the real port (tests only)
let built = null;

function merge(group, given) {
  const out = { ...DEFAULTS[group] };
  if (given && typeof given === 'object') {
    for (const [k, v] of Object.entries(given)) if (v !== undefined) out[k] = v;
  }
  return Object.freeze(out);
}

/** The port with every default filled in. Built on first call; the same frozen object after that. */
export function game() {
  if (built) return built;
  const p = source || port;
  const out = {};
  for (const g of GROUP_NAMES) out[g] = merge(g, p[g]);
  out.dealEndMode = out.deal.endPhase ? 'phase' : 'modal';
  built = Object.freeze(out);
  return built;
}

/**
 * TESTS ONLY. Replaces the port that game() reads with a port-like object (for example the
 * phase-mode wrapper in tests/kit/phase-port.mjs); useGame(null) goes back to src/game/port.js.
 * It clears the cache, so call it before creating a controller. Nothing in the browser calls it.
 */
export function useGame(portLike) {
  source = portLike || null;
  built = null;
}
