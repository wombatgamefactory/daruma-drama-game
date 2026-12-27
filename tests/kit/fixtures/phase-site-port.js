// port.js (SCRATCH COPY ONLY) - the game's real port (port-real.js) behind the kit's test-only phase-mode wrapper
// (tests/kit/phase-port.mjs), so the page runs with the deal end as a resting engine phase and a Continue action.
import * as real from './port-real.js';
import { phaseEngine, phaseUi, END_PHASE, CONTINUE } from '../../tests/kit/phase-port.mjs';

export const identity = real.identity;
export const names = real.names;
export const engine = phaseEngine(real.engine, real.deal.events);
export const deal = { ...real.deal, endPhase: END_PHASE, continueAction: { ...CONTINUE } };
const wrapped = new Map();
export const bots = {
  ...real.bots,
  getBot(level) {
    const bot = real.bots.getBot(level);
    if (!wrapped.has(level)) wrapped.set(level, { ...bot, chooseAction: (view, rng, ctx) => (view.phase === END_PHASE ? { ...CONTINUE } : bot.chooseAction(view, rng, ctx)) });
    return wrapped.get(level);
  },
};
export const art = real.art;
export const stats = real.stats;
export const analytics = real.analytics;
export const bugReport = real.bugReport;
export const ui = phaseUi(real.ui);
export const setup = real.setup;
