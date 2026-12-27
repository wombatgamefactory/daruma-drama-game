// free-port.mjs - a TEST-ONLY port that gives a game's bots two free actions in a row before every decision of theirs, so the
// kit can prove the page asks again when the next decision looks like the last one (kit 2.2). Kit file; the game's own port.js
// is never touched. It imports nothing: the scratch site's port.js (fixtures/free-site-port.js) imports it in the browser and
// in the bot Worker.
//
// A free action ({ type: 'kit-free' }) changes nothing a bot task's stamp is made of (deal, phase, trick, cards down, seat) and
// makes no event, the way a game's "turn this card up" or a choice of cards taken one by one may. A page that still held the
// first question for the same stamp would never ask the second, and a watched game would stand still.
//
// withFreeActions(real) returns the game's groups with:
//   engine.viewFor            adds view.kitFree, the free actions taken since the last real one (2 outside a card phase: the
//                             state's phase decides, as for CARD_PHASES; a view may name its phases differently)
//   engine.getActionBlockReason, applyAction   accept { type: 'kit-free' } twice before each real action in a card phase
//   bots.getBot               each bot takes both before it chooses
//   ui.buildFrames            the game's own (a free action gives it no events)
// How many were taken is kept in globalThis.__kitFree (freeProbe()).

export const FREE = 'kit-free';

export function freeProbe() {
  if (!globalThis.__kitFree) globalThis.__kitFree = { free: 0, pairs: 0 };
  return globalThis.__kitFree;
}

export function withFreeActions(real) {
  const E = real.engine;
  const phases = Array.isArray(E.CARD_PHASES) ? E.CARD_PHASES : ['play'];
  const engine = {
    ...E,
    viewFor(state, seat) { return { ...E.viewFor(state, seat), kitFree: phases.includes(state.phase) ? state.kitFree || 0 : 2 }; },
    getActionBlockReason(state, action) {
      if (action && action.type === FREE) return phases.includes(state.phase) && (state.kitFree || 0) < 2 ? null : 'No free action is left.';
      return E.getActionBlockReason(state, action);
    },
    applyAction(state, action, opts) {
      if (action && action.type === FREE) {
        state.kitFree = (state.kitFree || 0) + 1;
        freeProbe().free++;
        if (state.kitFree === 2) freeProbe().pairs++;
        return [];
      }
      state.kitFree = 0;
      return opts === undefined ? E.applyAction(state, action) : E.applyAction(state, action, opts);
    },
  };
  const wrapped = new Map();
  const bots = {
    ...real.bots,
    getBot(level) {
      const bot = real.bots.getBot(level);
      if (!wrapped.has(level)) {
        wrapped.set(level, { ...bot, chooseAction: (view, rng, ctx) => (view.kitFree < 2 ? { type: FREE } : bot.chooseAction(view, rng, ctx)) });
      }
      return wrapped.get(level);
    },
  };
  return { ...real, engine, bots };
}
