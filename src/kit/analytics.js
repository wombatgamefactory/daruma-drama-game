/**
 * Google Analytics events. Everything sent is anonymous: no names, no free text, no seed. Kit file:
 * never edited in a game.
 *
 * game_end carries one anonymous result summary per finished game: which kind of seat won (human /
 * easy / medium / hard / shared), the winning score and margin, whether the tiebreak decided it
 * (tiebreak_used), the best human rank and the number of tricks, plus whatever the game adds through
 * game().analytics.gameEnd(info) (its own counts, and trump_trick_pct where the game sends it: the kit
 * never computes that one). Kit 2.2: a game with one seat has nobody to beat, so its game_end has no
 * winner_seat_type, winning_margin, tiebreak_used or human_rank; winning_score is the score.
 *
 * Since kit 2.1.2 a game may also add parameters that describe how the game was set up (a mode, a match length)
 * through game().analytics.startParams(info): they are read once when the game starts and travel on every event
 * of that game (game_start, hand_end, game_end, game_abandoned), after the shared names and never over them.
 *
 * track() drops any parameter that is not on the whitelist (the 16 SHARED_PARAMS, then the game's own
 * analytics.params) and any value that is not a finite number or a short token (letters, digits and
 * _ , . + -), so a future edit cannot leak a name or a sentence by accident. The output is built in
 * whitelist order, so the key order of every event is fixed by that list.
 *
 *   game_start, hand_end, game_end, game_abandoned     one game
 *   stats_viewed, stats_exported                       the local stats screen
 *   rules_opened                                       How to play dialog or rule book link
 *   variant_changed                                    a Playtest rules switch on the setup page
 *
 * "hand" in a parameter name is the shared name for one deal, whatever the game calls it: hand_end
 * fires at each deal end, hand_number is the deal just finished, hands is the number of deals.
 *
 * Every call is a no-op when gtag is missing (ad blocker, banner refusal, tests), and a failure here
 * never reaches the game. The page loads GA only off localhost (index.html).
 *
 * Nothing in this file reads game() at module load.
 */

import { game } from './adapter.js';

/** The 16 parameter names every game shares, in the order they are sent. A game's own come after them. */
export const SHARED_PARAMS = [
  'game_name', 'player_count', 'human_players', 'bot_players', 'bot_levels', 'rules_code',
  'hand_number', 'hands', 'tricks', 'duration_seconds',
  'winner_seat_type', 'winning_score', 'winning_margin', 'tiebreak_used', 'human_rank', 'trump_trick_pct',
];

export const EVENT_NAMES = [
  'game_start', 'hand_end', 'game_end', 'game_abandoned',
  'stats_viewed', 'stats_exported', 'rules_opened', 'variant_changed',
];

/** The whole whitelist: the shared names, then the game's own. */
export const allowedParams = () => [...SHARED_PARAMS, ...game().analytics.params];

/** The GA game_name (the port's names.analyticsName). */
export const gameName = () => game().names.analyticsName;

const TOKEN = /^[A-Za-z0-9_,.+-]{1,60}$/;

let current = null; // { startedAt, ended, base, tricks, hands }
let clock = () => Date.now();

/** Tests only. */
export function _setClock(fn) { clock = fn; }
export function _reset() { current = null; }

/** Keeps whitelisted keys with a finite number or a short token as value. */
export function clean(params) {
  const out = {};
  if (!params) return out;
  for (const k of allowedParams()) {
    const v = params[k];
    if (v === undefined || v === null) continue;
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    else if (typeof v === 'string' && TOKEN.test(v)) out[k] = v;
  }
  return out;
}

function send(name, params, extra) {
  try {
    if (typeof window === 'undefined' || typeof window.gtag !== 'function') return;
    window.gtag('event', name, { ...clean(params), ...(extra || {}) });
  } catch {
    // Deliberately silent: analytics is allowed to fail.
  }
}

const kindOf = (s) => (s.type === 'human' ? 'human' : s.type);

function seatCounts(seats) {
  const humans = seats.filter((s) => s.type === 'human').length;
  const levels = seats.filter((s) => s.type !== 'human').map((s) => s.type).sort();
  return { human_players: humans, bot_players: levels.length, bot_levels: levels.length ? levels.join(',') : 'none' };
}

/** The game's own setup parameters (analytics.startParams(info), kit 2.1.2). A failure here must not cost the event. */
function startExtras(info) {
  try {
    const { analytics } = game();
    if (typeof analytics.startParams !== 'function') return {};
    const out = analytics.startParams(info);
    return out && typeof out === 'object' && !Array.isArray(out) ? out : {};
  } catch { return {}; }
}

// The game's setup parameters come first and the kit's own after them, so a game can never overwrite a shared name;
// send() still keeps only whitelisted keys with a number or a short token.
const baseOf = (info) => ({
  ...startExtras(info),
  game_name: gameName(),
  player_count: info.players,
  ...seatCounts(info.seats || []),
  rules_code: info.rulesCode || 'std',
});
const secondsSince = (t) => Math.max(0, Math.round((clock() - t) / 1000));

export function trackGameStart(info) {
  try {
    current = { startedAt: clock(), ended: false, base: baseOf(info), tricks: 0, hands: 0 };
    send('game_start', current.base);
  } catch { /* silent */ }
}

/** Counts completed tricks, so an abandoned game can say how far it got. */
export function trackTrickEnd() {
  try { if (current) current.tricks += 1; } catch { /* silent */ }
}

/** `info.event` is the engine's deal-end event and `info.record` the deal's entry in the state's deal log. */
export function trackHandEnd(info) {
  try {
    if (!current) return;
    current.hands += 1;
    const rec = info.record;
    send('hand_end', {
      ...current.base,
      hand_number: info.event[game().deal.counter] + 1,
      tricks: rec && Array.isArray(rec.tricks) ? rec.tricks.length : undefined,
      duration_seconds: secondsSince(current.startedAt),
    });
  } catch { /* silent */ }
}

/** The anonymous result summary (see the header). Pure; exported for the tests. */
export function resultSummary(info) {
  const res = info.result;
  const st = info.state;
  const tricks = st && st.measures ? st.measures.tricks : 0;
  if (game().identity.maxSeats === 1) return { winning_score: res.winningScore, tricks }; // kit 2.2
  const kinds = info.seats.map(kindOf);
  const winnerKinds = new Set(res.winners.map((s) => kinds[s]));
  const humanRanks = res.ranking.filter((r) => kinds[r.seat] === 'human').map((r) => r.rank);
  return {
    winner_seat_type: res.shared || winnerKinds.size !== 1 ? 'shared' : [...winnerKinds][0],
    winning_score: res.winningScore,
    winning_margin: res.margin,
    tiebreak_used: res.tiebreakUsed ? 'yes' : 'no',
    human_rank: humanRanks.length ? Math.min(...humanRanks) : undefined,
    tricks,
  };
}

/** The game's own game_end parameters. A failure here must not cost the event, so it is caught on its own. */
function gameEndExtras(info) {
  try { return game().analytics.gameEnd(info) || {}; } catch { return {}; }
}

export function trackGameEnd(info) {
  try {
    if (!current || current.ended) return;
    current.ended = true;
    send('game_end', {
      ...current.base,
      ...resultSummary(info),
      ...gameEndExtras(info),
      hands: info.state ? info.state[game().deal.log].length : current.hands,
      duration_seconds: secondsSince(current.startedAt),
    });
  } catch { /* silent */ }
}

export function trackStatsViewed() { send('stats_viewed', { game_name: gameName() }); }
export function trackStatsExported() { send('stats_exported', { game_name: gameName() }); }
export function trackRulesOpened() { send('rules_opened', { game_name: gameName() }); }
export function trackVariantChanged(info) {
  send('variant_changed', { game_name: gameName(), player_count: info && info.players, rules_code: info && info.rulesCode });
}

/**
 * A game that is still running when the player leaves it: either by going back to the setup screen
 * (the page calls onGameAbandoned) or because the page goes away (pagehide). Fires at most once per
 * game, with the usage parameters only (no result).
 */
export function trackGameAbandoned({ beacon = false } = {}) {
  try {
    if (!current || current.ended) return;
    current.ended = true;
    send('game_abandoned', {
      ...current.base,
      hands: current.hands,
      tricks: current.tricks,
      duration_seconds: secondsSince(current.startedAt),
    }, beacon ? { transport_type: 'beacon' } : null); // lets the hit survive a closing page
  } catch { /* silent */ }
}

/** pagehide (not beforeunload) because it also fires on mobile and in the back/forward cache. */
export function installAbandonTracking() {
  try {
    window.addEventListener('pagehide', () => trackGameAbandoned({ beacon: true }));
  } catch { /* silent */ }
}
