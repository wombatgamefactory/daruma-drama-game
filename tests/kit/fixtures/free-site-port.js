// port.js (SCRATCH COPY ONLY) - the game's real port (port-real.js) with two free bot actions before each decision, added by
// the kit's test-only wrapper (tests/kit/free-port.mjs). Written by tests/kit/page-kit.mjs makeFreeSiteCopy and read by
// tests/kit/ui-browser.mjs, part 'free'.
import * as real from './port-real.js';
import { withFreeActions } from '../../tests/kit/free-port.mjs';

const p = withFreeActions(real);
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
