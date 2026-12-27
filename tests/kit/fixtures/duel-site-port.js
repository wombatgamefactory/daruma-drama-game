// port.js (SCRATCH COPY ONLY) - the game's real port (port-duel-base.js) narrowed to a two-seat game: identity.playerCounts is [2] and
// identity.maxSeats is 2, so the kit's tests meet a duel (one bot, no third seat) whatever the game offers. Written by
// tests/kit/page-kit.mjs makeDuelSiteCopy and read by tests/kit/duel.mjs. Nothing else of the port changes.
import * as real from './port-duel-base.js';

export const identity = { ...real.identity, playerCounts: [2], maxSeats: 2 };
export const names = real.names;
export const engine = real.engine;
export const deal = real.deal;
export const bots = real.bots;
export const art = real.art;
export const stats = real.stats;
export const analytics = real.analytics;
export const bugReport = real.bugReport;
export const ui = real.ui;
export const setup = real.setup;
