// stats-store.js - local play statistics. Results stay in the browser (localStorage); nothing here is
// ever sent anywhere. No DOM. Every storage access is inside try/catch, so the game works unchanged
// when storage is blocked, full or throwing: the store then just forgets. Kit file: never edited in a
// game. Everything that belongs to one game comes from game().stats (the
// game's stats spec, src/game/stats.js) and game().names / identity / deal.
//
// One key, names.storeKey, holds { v: 1, games: [...] }, newest last, capped at MAX_GAMES (oldest
// dropped; a full store retries with the newest 800, then 200).
//
// The stored record is
//   { v: 1, id, date (ISO), players, seed (string), rules, rules_code, seats, <the spec's recordFields>, seconds }
//   seats: [{ seat, type: 'human'|'bot', level: null|<bot level>, name? }]   (a human's name only when typed:
//          non-empty after trim(), not one of identity.defaultNames, cut to 16 characters)
//
// A record read back must pass the kit's validity test (seats, totals and winners are arrays, rules_code
// is a string, players is an integer) and then the spec's isRecord, if it has one.
//
// Nothing in this file reads game() at module load.

import { game } from './adapter.js';
import { csvCell, csvHeadColumns, CSV_TAIL_COLUMNS, seatKind } from './stats-fields.js';

export { csvCell, seatKind };

export const STORE_VERSION = 1;
export const MAX_GAMES = 2000;
/** The seat kinds the stats are split by. */
export const KINDS = ['human', 'easy', 'medium', 'hard'];

const empty = () => ({ v: STORE_VERSION, games: [] });

/** The localStorage key (the port's names.storeKey). */
export const storeKey = () => game().names.storeKey;

function defaultStorage() {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}

/** A record read back from storage is trusted only as far as the summary needs, plus the spec's own test. */
export function isRecord(g) {
  try {
    if (!(!!g && typeof g === 'object' && Array.isArray(g.seats) && Array.isArray(g.totals)
      && Array.isArray(g.winners) && typeof g.rules_code === 'string' && Number.isInteger(g.players))) return false;
    return !!game().stats.isRecord(g);
  } catch { return false; }
}

/** getStorage: () => Storage-like (getItem/setItem/removeItem); may throw or return null. */
export function createStatsStore(getStorage = defaultStorage) {
  function load() {
    try {
      const s = getStorage();
      if (!s) return empty();
      const raw = s.getItem(storeKey());
      if (!raw) return empty();
      const data = JSON.parse(raw);
      if (!data || data.v !== STORE_VERSION) return empty();
      return { v: STORE_VERSION, games: Array.isArray(data.games) ? data.games.filter(isRecord) : [] };
    } catch { return empty(); }
  }

  function save(data) {
    for (const keep of [MAX_GAMES, 800, 200]) {
      try {
        const s = getStorage();
        if (!s) return false;
        s.setItem(storeKey(), JSON.stringify({ ...data, games: data.games.slice(-keep) }));
        return true;
      } catch { /* quota or blocked: retry smaller, then give up */ }
    }
    return false;
  }

  return {
    load,
    addGame(rec) {
      const data = load();
      data.games.push(rec);
      if (data.games.length > MAX_GAMES) data.games = data.games.slice(-MAX_GAMES);
      return save(data);
    },
    clear() {
      try { const s = getStorage(); if (s) s.removeItem(storeKey()); return true; } catch { return false; }
    },
  };
}

// ---------- recording ----------

/** The name a human typed, or '' when it is empty or one of the default seat names. */
function typedName(s, i, defaults) {
  const n = s && s.name ? String(s.name).trim() : '';
  if (!n || (defaults && defaults[i] === n)) return '';
  return n.slice(0, 16);
}

/**
 * Turns the session hooks into records. `now` is injectable for tests. The record is built from the
 * finished game state (info.state) and the seat setup (info.seats: [{ type: 'human'|level, name }]).
 * The fields between `seats` and `seconds` come from the game's stats.recordFields(state, result, info).
 */
export function createRecorder(store, now = () => Date.now()) {
  let gameStartedAt = null;
  return {
    gameStart() { gameStartedAt = now(); },
    gameEnd(info) {
      const st = info.state;
      const res = st && st.result;
      if (!st || !res) return null;
      const { stats, identity } = game();
      const d = new Date(now());
      const rec = {
        v: STORE_VERSION,
        id: `g${d.getTime().toString(36)}-${String(info.seed).slice(0, 12)}`,
        date: d.toISOString(),
        players: st.n,
        seed: String(info.seed),
        rules: { ...st.rules },
        rules_code: st.rulesCode,
        seats: info.seats.map((s, i) => {
          const human = s.type === 'human';
          const seat = { seat: i, type: human ? 'human' : 'bot', level: human ? null : s.type };
          const name = human ? typedName(s, i, identity.defaultNames) : '';
          if (name) seat.name = name;
          return seat;
        }),
        ...stats.recordFields(st, res, info),
        seconds: gameStartedAt === null ? 0 : Math.max(0, Math.round((now() - gameStartedAt) / 1000)),
      };
      store.addGame(rec);
      return rec;
    },
  };
}

// ---------- export ----------

/** The CSV header, in order: the kit's head, the spec's columns, the kit's tail. */
export function csvColumnNames() {
  const { engine, identity, stats } = game();
  return [...csvHeadColumns(engine.VARIANTS, identity.maxSeats), ...stats.csvColumns.map((c) => c[0]), ...CSV_TAIL_COLUMNS];
}

/** One record as CSV cells. Seats are 1-based in the CSV (Seat 1 ..., as on screen); the seat type is human or the bot level. */
export function gameToRow(r) {
  const { engine, identity, stats } = game();
  const seatCells = Array.from({ length: identity.maxSeats }, (_, i) => i).flatMap((i) => {
    const s = r.seats[i];
    return s ? [seatKind(s), s.name || ''] : ['', ''];
  });
  const rules = r.rules || {};
  return [
    r.date, r.id, r.seed, r.players, r.rules_code,
    ...engine.VARIANTS.map((v) => (rules[v.name] !== undefined ? rules[v.name] : engine.DEFAULT_RULES[v.name])),
    ...seatCells,
    ...stats.csvColumns.map((c) => c[1](r)),
    r.seconds,
  ];
}

/** One header row plus one row per game; LF only so it is safe to paste into URLs and tools. */
export function toCsv(games) {
  const lines = [csvColumnNames().join(',')];
  for (const g of games) lines.push(gameToRow(g).map(csvCell).join(','));
  return `${lines.join('\n')}\n`;
}

export function toJson(data) {
  return JSON.stringify({ exported: new Date().toISOString(), game: game().names.exportPrefix, schema: STORE_VERSION, ...data }, null, 2);
}

/** `<exportPrefix>-stats-2026-11-04.csv`, local date. */
export function exportFilename(ext, d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${game().names.exportPrefix}-stats-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.${ext}`;
}

// ---------- summary ----------

const tally = () => ({ seats: 0, wins: 0, totalSum: 0 });

/** A bucket of games: the kit's common sums plus the spec's own (bucket.sums). */
const newBucket = () => ({ games: 0, deals: 0, seatDeals: 0, seatGames: 0, scoreSum: 0, totalSum: 0, marginSum: 0, winSum: 0, tied: 0, tiebreak: 0, shared: 0, sums: {} });

/** Adds one game to a bucket. `keys` is stats.keys, `sumsOf` the spec's sums function. */
function addTo(b, g, keys, sumsOf) {
  b.games++;
  b.deals += g[keys.deals] || 0;
  for (const h of g[keys.scores] || []) for (const x of h) { b.seatDeals++; b.scoreSum += x; }
  b.seatGames += g.players;
  g.seats.forEach((s, i) => { b.totalSum += g.totals[i] || 0; });
  b.marginSum += g.margin || 0;
  b.winSum += g.winning_score || 0;
  if (g.tied_on_total) b.tied++;
  if (g.tiebreak_used) b.tiebreak++;
  if (g.shared) b.shared++;
  let extra = {};
  try { extra = sumsOf(g) || {}; } catch { extra = {}; }
  for (const [k, v] of Object.entries(extra)) b.sums[k] = (b.sums[k] || 0) + (Number(v) || 0);
}

/**
 * Pure aggregation for the stats screen. `filter` is 'all' or a rules_code; the by-rules table always
 * covers every game so the codes can be compared side by side.
 *
 * Returns { total, allTotal, filter, codes, byKind, bySeat, humanVs, byPlayers, ties, byRules, all,
 *   avgScorePerDeal, avgMargin }. `all` is the bucket of the games on show; byPlayers[n] and byRules[i]
 * are buckets too (plus `n` or `code`). A bucket is { games, deals, seatDeals, seatGames, scoreSum,
 * totalSum, marginSum, winSum, tied, tiebreak, shared, sums }. byKind[kind] and bySeat[i] are
 * { seats, wins, totalSum }.
 */
export function summarise(allGames, filter = 'all') {
  const { identity, stats } = game();
  const keys = stats.keys;
  const sumsOf = stats.sums;
  const games = (allGames || []).filter(isRecord);
  const sel = filter === 'all' ? games : games.filter((g) => g.rules_code === filter);

  const byKind = Object.fromEntries(KINDS.map((k) => [k, tally()]));
  const bySeat = Array.from({ length: identity.maxSeats }, tally);
  const humanVs = Object.fromEntries(['easy', 'medium', 'hard'].map((l) => [l, { games: 0, humanSeats: 0, humanWins: 0, botSeats: 0, botWins: 0 }]));
  const byPlayers = {};
  const all = newBucket();

  for (const g of sel) {
    const won = new Set(g.winners);
    const kinds = g.seats.map(seatKind);
    g.seats.forEach((s, i) => {
      const k = kinds[i];
      const total = g.totals[i] || 0;
      if (byKind[k]) { byKind[k].seats++; byKind[k].totalSum += total; if (won.has(i)) byKind[k].wins++; }
      if (bySeat[i]) { bySeat[i].seats++; bySeat[i].totalSum += total; if (won.has(i)) bySeat[i].wins++; }
    });
    const humans = kinds.map((k, i) => (k === 'human' ? i : -1)).filter((i) => i >= 0);
    for (const level of Object.keys(humanVs)) {
      const bots = kinds.map((k, i) => (k === level ? i : -1)).filter((i) => i >= 0);
      if (!humans.length || !bots.length) continue;
      const h = humanVs[level];
      h.games++;
      h.humanSeats += humans.length; h.humanWins += humans.filter((i) => won.has(i)).length;
      h.botSeats += bots.length; h.botWins += bots.filter((i) => won.has(i)).length;
    }
    const p = byPlayers[g.players] || (byPlayers[g.players] = { n: g.players, ...newBucket() });
    addTo(p, g, keys, sumsOf);
    addTo(all, g, keys, sumsOf);
  }

  const rows = new Map();
  for (const g of games) {
    const r = rows.get(g.rules_code) || { code: g.rules_code, ...newBucket() };
    addTo(r, g, keys, sumsOf);
    rows.set(g.rules_code, r);
  }
  const byRules = [...rows.values()].sort((a, b) => (a.code === 'std' ? -1 : b.code === 'std' ? 1 : b.games - a.games));

  return {
    total: sel.length,
    allTotal: games.length,
    filter,
    codes: byRules.map((r) => ({ code: r.code, games: r.games })),
    byKind, bySeat, humanVs, byPlayers, byRules, all,
    ties: { games: sel.length, tied: all.tied, tiebreak: all.tiebreak, shared: all.shared },
    avgScorePerDeal: all.seatDeals ? all.scoreSum / all.seatDeals : null,
    avgMargin: sel.length ? all.marginSum / sel.length : null,
  };
}

/** The store the page uses (its storage is looked up on each call, so this is safe to create at load). */
export const statsStore = createStatsStore();
