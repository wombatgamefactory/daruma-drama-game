// port.js (SCRATCH COPY ONLY) - the game's real port (port-startparams-base.js) with one setup parameter added by analytics.startParams, as a game
// such as Ahab and the Whale has it (kit 2.1.2): a name in analytics.params that rides on every event of a game. Written by tests/kit/page-kit.mjs
// makeStartParamsSiteCopy and read by tests/kit/startparams.mjs. Nothing else of the port changes.
import * as real from './port-startparams-base.js';

const MODE = 'kit_setup_mode';
const own = real.analytics.startParams;
export const identity = real.identity;
export const names = real.names;
export const engine = real.engine;
export const deal = real.deal;
export const bots = real.bots;
export const art = real.art;
export const stats = real.stats;
export const analytics = {
  ...real.analytics,
  params: [...real.analytics.params, MODE],
  startParams: (info) => ({ ...(typeof own === 'function' ? own(info) : {}), [MODE]: 'single' }),
};
export const bugReport = real.bugReport;
export const ui = real.ui;
export const setup = real.setup;
