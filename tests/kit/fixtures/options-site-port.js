// port.js (SCRATCH COPY ONLY) - the game's real port (port-real.js) with kit 2.1's optional fields added by the kit's
// test-only wrapper (tests/kit/options-port.mjs): setup extras, a per-turn option and engine.cardAction, ui.onFrame.
import * as real from './port-real.js';
import { withOptions } from '../../tests/kit/options-port.mjs';

const p = withOptions(real);
export const identity = p.identity;
export const names = p.names;
export const engine = p.engine;
export const deal = p.deal;
export const bots = p.bots;
export const art = p.art;
export const stats = p.stats;
export const analytics = p.analytics;
export const bugReport = p.bugReport;
export const ui = p.ui;
export const setup = p.setup;
