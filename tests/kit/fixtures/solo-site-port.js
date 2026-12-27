// port.js (SCRATCH COPY ONLY) - the demo's real port (port-solo-base.js) narrowed to one seat by the kit's test-only wrapper
// (tests/kit/solo-port.mjs), with the demo's engine told that one player, and no more, may sit down and is dealt 8 cards. Written by
// tests/kit/page-kit.mjs makeSoloSiteCopy and read by tests/kit/solo.mjs.
import * as real from './port-solo-base.js';
import { CONSTANTS } from '../engine/rules.js';
import { soloPort } from '../../tests/kit/solo-port.mjs';

CONSTANTS.MIN_PLAYERS = 1;
CONSTANTS.MAX_PLAYERS = 1;
CONSTANTS.HAND_SIZE_BY_COUNT[1] = 8;

const p = soloPort(real);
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
