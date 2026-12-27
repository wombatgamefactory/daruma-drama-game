// stats-node.mjs - kit test: the local stats store,
// the recorder frame, the CSV and JSON export, the summary frame, the stats screen frame, the analytics
// whitelist and events, and the bug report, all without a browser (storage is a fake, window.gtag is a
// recorder). Kit file: never edited in a game.
//
// It reaches the game only through the port (src/kit/adapter.js game(), and src/game/port.js through
// useGame() where a test swaps one field) and tests/game-support.mjs. What is game content (the record
// fields, the CSV cells, the own section, the own analytics parameters) is checked for SHAPE here and for
// its numbers in the game's own tests/stats-game.mjs.
//
// A game with one seat (kit 2.2) is checked for what its screen, events and reports leave out, and a game with
// bugReport.seatView for reports that hold the seat's view only.
// Semantics: PERMANENTLY GREEN. Exit 1 on any failure. Run: node tests/kit/stats-node.mjs

import { readFileSync } from 'node:fs';
import { suite, roundTrip, same } from './lib.mjs';
import * as support from '../game-support.mjs';
import * as port from '../../src/game/port.js';
import { game, useGame } from '../../src/kit/adapter.js';
import * as S from '../../src/kit/stats-store.js';
import * as V from '../../src/kit/stats-view.js';
import * as A from '../../src/kit/analytics.js';
import * as B from '../../src/kit/bug-report.js';
import { createController } from '../../src/kit/controller.js';
import { RECORD_HEAD_KEYS, RECORD_TAIL_KEYS, csvHeadColumns, CSV_TAIL_COLUMNS } from '../../src/kit/stats-fields.js';

const { check, done } = suite('stats-node');
const G = game();
const { identity, names, engine, deal, stats, analytics } = G;
const BAD = /undefined|NaN|\[object/;
const PUBLIC_EMAIL = 'info@wombatgamefactory.com';

// ---------- helpers ----------
function fakeStorage(opts = {}) {
  const map = new Map();
  return {
    map,
    getItem: (k) => { if (opts.throwOnGet) throw new Error('blocked'); return map.has(k) ? map.get(k) : null; },
    setItem: (k, v) => { if (opts.throwOnSet) throw new Error('quota'); if (opts.maxLength && v.length > opts.maxLength) throw new Error('quota'); map.set(k, v); },
    removeItem: (k) => { map.delete(k); },
  };
}

/** The port with some groups replaced (a test only; useGame(null) puts the real one back). */
const withPort = (groups) => useGame({ ...port, ...groups });

const counts = identity.playerCounts;
const fewest = Math.min(...counts);
const most = Math.max(...counts);
const mid = counts.includes(3) ? 3 : counts[Math.floor(counts.length / 2)];
const atLeast = (n, level) => Array.from({ length: n }, () => level);
const SOLO = identity.maxSeats === 1; // kit 2.2
// the bot levels this game offers: every game has Easy, not every game has Medium or Hard
const OFFERED = G.bots.botLevels().filter((l) => l.offered !== false).map((l) => l.id);
const MID_BOT = OFFERED.includes('medium') ? 'medium' : 'easy';
const TOP_BOT = OFFERED.includes('hard') ? 'hard' : MID_BOT;
const SEAT_ONLY = !!G.bugReport.seatView; // kit 2.2

/** A finished game played by bots (the humans stand in as Easy), with the seats as the page would describe them. */
function finishedGame(seed, seatTypes, rules = {}) {
  const ctl = createController({ seats: seatTypes.map((t) => ({ type: t === 'human' ? 'easy' : t, name: t === 'human' ? 'Harbour' : '' })), seed, rules });
  ctl.runBots();
  return { ctl, state: ctl.state, seats: seatTypes.map((t) => ({ type: t, name: t === 'human' ? 'Harbour' : '' })), seed };
}
const recordOf = (g, store, extra = {}) => S.createRecorder(store || S.createStatsStore(() => fakeStorage())).gameEnd({ state: g.state, seats: g.seats, seed: g.seed, ...extra });

/** A small CSV reader that honours quotes. */
function parseCsv(text) {
  const rows = []; let row = []; let cell = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  return rows;
}

// a second rules code: the game's own switch if it has one, else a stand-in so the by-rules machinery is still tested (HT item 18)
const SWITCH = support.SWITCH;
const OTHER_CODE = SWITCH ? null : 'alt-rules';
const withOtherCode = (rec) => (OTHER_CODE ? { ...rec, rules_code: OTHER_CODE } : rec);
const otherRules = SWITCH ? { [SWITCH.name]: SWITCH.value } : {};

// =============================================================================
// recorder and store
// =============================================================================
{
  const storage = fakeStorage();
  const store = S.createStatsStore(() => storage);
  let clock = 1_000_000;
  const rec = S.createRecorder(store, () => clock);
  const g = finishedGame(5, [...atLeast(1, 'human'), ...atLeast(mid - 1, MID_BOT)].map((t, i) => (i === 1 ? TOP_BOT : t)).slice(0, mid));
  rec.gameStart({});
  clock += 90_000;
  const r = rec.gameEnd({ state: g.state, seats: g.seats, seed: g.seed });
  const keys = Object.keys(r);
  check('recorder: a finished game is stored', store.load().games.length === 1 && r.players === mid && r.seats.length === mid);
  check('recorder: the key order is the kit head, the game\'s fields, then seconds', same(keys.slice(0, RECORD_HEAD_KEYS.length), RECORD_HEAD_KEYS) && same(keys.slice(-RECORD_TAIL_KEYS.length), RECORD_TAIL_KEYS)
    && same(keys.slice(RECORD_HEAD_KEYS.length, -RECORD_TAIL_KEYS.length), Object.keys(stats.recordFields(g.state, g.state.result, { state: g.state, seats: g.seats, seed: g.seed }))), keys.join());
  check('recorder: id, date, seed, rules code and duration are the kit\'s', /^g[0-9a-z]+-5$/.test(r.id) && r.date === new Date(clock).toISOString() && r.seed === '5' && r.v === 1 && r.rules_code === 'std' && r.seconds === 90 && same(r.rules, g.state.rules));
  check('recorder: seats record kind and level, in seat order', r.seats.every((s, i) => s.seat === i) && r.seats[0].type === 'human' && r.seats[0].level === null && (SOLO || (r.seats[1].type === 'bot' && r.seats[1].level === TOP_BOT)) && r.seats.slice(1).every((s) => !('name' in s)));
  check('recorder: the game\'s record fields are there and JSON-safe', roundTrip(r).seats.length === mid && Array.isArray(r[stats.keys.scores]) && Number.isInteger(r[stats.keys.deals]) && r[stats.keys.deals] === g.state[deal.log].length && Array.isArray(r.totals) && Array.isArray(r.winners));
  check('recorder: the record is plain JSON and equals what the store reads back', JSON.stringify(roundTrip(r)) === JSON.stringify(store.load().games[0]));
  check('recorder: the store holds { v: 1, games } under the port\'s storeKey', S.storeKey() === names.storeKey && same(Object.keys(JSON.parse(storage.map.get(names.storeKey))), ['v', 'games']) && JSON.parse(storage.map.get(names.storeKey)).v === 1);
  check('recorder: an unfinished game records nothing', S.createRecorder(S.createStatsStore(() => storage)).gameEnd({ state: createController({ seats: [{ type: 'human' }, { type: 'easy' }].slice(0, identity.maxSeats), seed: 1 }).state, seats: [], seed: 1 }) === null);
  check('recorder: no game start means a duration of 0', S.createRecorder(S.createStatsStore(() => fakeStorage())).gameEnd({ state: g.state, seats: g.seats, seed: g.seed }).seconds === 0);
  const before = JSON.stringify(g.state);
  recordOf(g);
  check('recorder: never changes the game state', JSON.stringify(g.state) === before);
}
{
  // a human's name: stored only when typed (not empty, not a default seat name), trimmed, cut to 16
  const g = finishedGame(11, atLeast(mid, 'easy').map((t, i) => (i === 0 ? 'human' : t)));
  const seatsWith = (name) => g.seats.map((s, i) => (i === 0 ? { type: 'human', name } : s));
  const nameOf = (name) => recordOf(g, null, { seats: seatsWith(name) }).seats[0].name;
  check('recorder: a typed name is kept, trimmed', nameOf('  Harbour  ') === 'Harbour');
  check('recorder: a long name is cut to 16 characters', nameOf('Bartholomew-Longname') === 'Bartholomew-Long' && nameOf('Bartholomew-Longname').length === 16);
  check('recorder: an empty or blank name is not stored', nameOf('') === undefined && nameOf('   ') === undefined);
  const d = identity.defaultNames;
  if (d.length) check('recorder: a default seat name is not stored as typed', nameOf(d[0]) === undefined && nameOf(`${d[0]}x`) === `${d[0]}x`.slice(0, 16));
  check('recorder: a bot never carries a name', recordOf(g, null, { seats: g.seats.map((s) => ({ ...s, name: 'Botty' })) }).seats.slice(1).every((s) => !('name' in s)));
}
{
  const storage = fakeStorage();
  const store = S.createStatsStore(() => storage);
  const g = finishedGame(6, atLeast(fewest, 'easy'));
  const rec = S.createRecorder(store);
  for (let i = 0; i < 5; i++) rec.gameEnd({ state: g.state, seats: g.seats, seed: i });
  check('store: appends in order', store.load().games.length === 5 && same(store.load().games.map((x) => x.seed), ['0', '1', '2', '3', '4']));
  check('store: a corrupt value reads as empty', (() => { storage.map.set(names.storeKey, '{nope'); return store.load().games.length === 0; })());
  check('store: another version reads as empty', (() => { storage.map.set(names.storeKey, JSON.stringify({ v: 99, games: [1] })); return store.load().games.length === 0; })());
  const good = recordOf(g, null, { seed: 1 });
  check('store: junk records are dropped, good ones kept', (() => {
    storage.map.set(names.storeKey, JSON.stringify({ v: 1, games: [null, 5, { seats: 1 }, { ...good, winners: 'x' }, { ...good, players: 2.5 }, { ...good, rules_code: 7 }, good] }));
    return store.load().games.length === 1;
  })());
  check('store: games that is not a list reads as empty', (() => { storage.map.set(names.storeKey, JSON.stringify({ v: 1, games: 'x' })); return store.load().games.length === 0; })());
  check('store: clear empties it', store.clear() && store.load().games.length === 0 && !storage.map.has(names.storeKey));
}
{
  // the game's own isRecord is applied after the kit's test, and a throwing one never breaks a load
  const g = finishedGame(7, atLeast(fewest, 'easy'));
  const a = recordOf(g, null, { seed: 'a' }); const b = recordOf(g, null, { seed: 'b' });
  const storage = fakeStorage();
  storage.setItem(names.storeKey, JSON.stringify({ v: 1, games: [a, b] }));
  withPort({ stats: { ...stats, isRecord: (r) => r.seed !== 'b' } });
  check('store: the game\'s isRecord drops what it rejects', S.createStatsStore(() => storage).load().games.length === 1 && S.createStatsStore(() => storage).load().games[0].seed === 'a');
  check('summary: and the summary filters the same way', S.summarise([a, b]).allTotal === 1);
  withPort({ stats: { ...stats, isRecord: () => { throw new Error('boom'); } } });
  check('store: a game isRecord that throws drops the record, never the page', S.createStatsStore(() => storage).load().games.length === 0 && S.summarise([a]).allTotal === 0);
  useGame(null);
  check('store: with the real port both records are back', S.createStatsStore(() => storage).load().games.length === 2);
}
{
  // the cap: the newest MAX_GAMES are kept
  const g = finishedGame(8, atLeast(fewest, 'easy'));
  const base = recordOf(g);
  const mk = (i) => ({ ...base, id: `r${i}` });
  check('store: the cap is at least 1000 games', S.MAX_GAMES >= 1000);
  const storage = fakeStorage();
  storage.setItem(names.storeKey, JSON.stringify({ v: 1, games: Array.from({ length: S.MAX_GAMES }, (_, i) => mk(i)) }));
  const store = S.createStatsStore(() => storage);
  check('store: a full store accepts a game', store.addGame(mk('new')) === true);
  const after = store.load().games;
  check('store: the cap drops the oldest and keeps the newest', after.length === S.MAX_GAMES && after.at(-1).id === 'rnew' && after[0].id === 'r1' && !after.some((x) => x.id === 'r0'), `${after.length}`);
  storage.setItem(names.storeKey, JSON.stringify({ v: 1, games: Array.from({ length: S.MAX_GAMES + 300 }, (_, i) => mk(i)) }));
  check('store: a store somehow over the cap is cut back on the next save', (() => { store.addGame(mk('x')); return store.load().games.length === S.MAX_GAMES; })());
  // a small quota: 2000 do not fit, 800 do not fit, 200 do
  const one = JSON.stringify(mk(0)).length;
  const small = fakeStorage({ maxLength: one * 250 });
  small.map.set(names.storeKey, JSON.stringify({ v: 1, games: Array.from({ length: 900 }, (_, i) => mk(i)) }));
  const sstore = S.createStatsStore(() => small);
  check('store: a full store retries with the newest 800, then 200', sstore.addGame(mk('last')) === true && (() => { const gs = JSON.parse(small.map.get(names.storeKey)).games; return gs.length === 200 && gs.at(-1).id === 'rlast'; })());
}
{
  const g = finishedGame(9, atLeast(fewest, 'easy'));
  const blocked = S.createStatsStore(() => { throw new Error('storage blocked'); });
  const none = S.createStatsStore(() => null);
  const quota = S.createStatsStore(() => fakeStorage({ throwOnSet: true }));
  const getFails = S.createStatsStore(() => fakeStorage({ throwOnGet: true }));
  const rec = (s) => recordOf(g, s);
  check('store: blocked, absent and full storage never throw; the store just forgets', rec(blocked) !== undefined && rec(none) !== undefined && rec(quota) !== undefined && rec(getFails) !== undefined && blocked.load().games.length === 0 && none.load().games.length === 0 && getFails.load().games.length === 0 && blocked.clear() === false);
  check('store: a store that keeps only small values retries smaller and gives up quietly', S.createStatsStore(() => fakeStorage({ maxLength: 10 })).addGame({ big: 'x'.repeat(100) }) === false && blocked.addGame({}) === false && none.addGame({}) === false);
  check('store: with no localStorage at all the default store is empty and silent', S.createStatsStore().load().games.length === 0 && S.statsStore.load().games.length === 0 && S.statsStore.addGame({}) === false);
}

// =============================================================================
// export: CSV, JSON, file names
// =============================================================================
const g1 = finishedGame(21, [...atLeast(1, 'human'), ...atLeast(fewest - 1, 'easy')]);
const g2 = finishedGame(22, atLeast(most, MID_BOT).map((t, i) => (i === most - 1 ? TOP_BOT : t)), otherRules);
const shared = S.createRecorder(S.createStatsStore(() => fakeStorage()));
const r1 = shared.gameEnd({ state: g1.state, seats: g1.seats, seed: 21 });
const r2 = withOtherCode(shared.gameEnd({ state: g2.state, seats: g2.seats, seed: 22 }));
{
  const header = S.csvColumnNames();
  const csv = S.toCsv([r1, r2]);
  const rows = parseCsv(csv);
  check('csv: the header is the kit head, the game\'s columns, then duration_seconds', same(header, [...csvHeadColumns(engine.VARIANTS, identity.maxSeats), ...stats.csvColumns.map((c) => c[0]), ...CSV_TAIL_COLUMNS]) && header.at(-1) === 'duration_seconds' && header.slice(0, 5).join() === 'date,id,seed,players,rules_code');
  check('csv: column names are unique', new Set(header).size === header.length, header.join());
  check('csv: a header and a row per game, LF only, ending in a line break', rows.length === 3 && !csv.includes('\r') && csv.endsWith('\n') && csv.split('\n').length === 4);
  check('csv: every row has as many fields as the header', rows.every((r) => r.length === header.length), rows.map((r) => r.length).join());
  check('csv: one pair of seat columns per seat, up to maxSeats and no further', Array.from({ length: identity.maxSeats }, (_, i) => i + 1).every((n) => header.includes(`seat${n}_type`) && header.includes(`seat${n}_name`)) && !header.includes(`seat${identity.maxSeats + 1}_type`));
  check('csv: one rule_<name> column per VARIANTS row, in order', same(header.filter((h) => h.startsWith('rule_')), engine.VARIANTS.map((v) => `rule_${v.name.toLowerCase()}`)));
  const col = (name) => header.indexOf(name);
  check('csv: rows carry the date, id, seed, players and rules code', rows[1][col('seed')] === '21' && rows[1][col('id')] === r1.id && rows[1][col('date')] === r1.date && rows[1][col('players')] === String(r1.players) && rows[1][col('rules_code')] === 'std' && rows[2][col('rules_code')] === r2.rules_code);
  check('csv: the seat columns carry the kind and a typed name; empty seats are empty', rows[1][col('seat1_type')] === 'human' && rows[1][col('seat1_name')] === 'Harbour' && (SOLO || rows[1][col('seat2_type')] === 'easy') && (SOLO || rows[1][col(`seat${identity.maxSeats}_type`)] === (identity.maxSeats > fewest ? '' : 'easy')) && rows[2][col(`seat${most}_type`)] === TOP_BOT);
  check('csv: the game\'s columns come from its spec', stats.csvColumns.every(([name, cell]) => rows[1][col(name)] === String(cell(r1) ?? '')));
  check('csv: the last cell is the duration', rows[1].at(-1) === String(r1.seconds));
  if (SOLO && !header.includes('winner_seats')) console.log('  info: one seat: the game has no winner_seats column (RESULT_COLUMNS is optional at one seat)');
  else check('csv: winners are 1-based', rows[1][col('winner_seats')] === r1.winners.map((s) => s + 1).join(' '));
  if (engine.VARIANTS.length && SWITCH) {
    const rule = engine.VARIANTS.find((v) => v.name === SWITCH.name);
    check('csv: a rule column holds the value the game was played under', rows[2][col(`rule_${rule.name.toLowerCase()}`)] === String(SWITCH.value) && rows[1][col(`rule_${rule.name.toLowerCase()}`)] === String(engine.DEFAULT_RULES[rule.name]));
  }
  check('csv: cells with commas, quotes and line breaks are quoted', S.csvCell('a,b') === '"a,b"' && S.csvCell('say "hi"') === '"say ""hi"""' && S.csvCell('a\nb') === '"a\nb"' && S.csvCell(null) === '' && S.csvCell(undefined) === '' && S.csvCell(3) === '3' && S.csvCell('plain') === 'plain');
  const odd = S.toCsv([{ ...r1, seats: r1.seats.map((s, i) => (i === 0 ? { ...s, name: 'A, "B"' } : s)) }]);
  check('csv: a name with a comma and quotes survives a round trip', parseCsv(odd)[1][col('seat1_name')] === 'A, "B"');
  check('csv: no games is just the header', S.toCsv([]) === `${header.join(',')}\n`);

  const json = JSON.parse(S.toJson({ v: 1, games: [r1] }));
  check('json: names the game by exportPrefix, the schema and an export time, and holds the records', json.game === names.exportPrefix && json.schema === 1 && typeof json.exported === 'string' && !Number.isNaN(Date.parse(json.exported)) && json.games.length === 1 && same(Object.keys(json).slice(0, 3), ['exported', 'game', 'schema']));
  check('json: is indented two spaces and the record survives', S.toJson({ games: [r1] }).includes('\n  "games": [') && same(json.games[0], roundTrip(r1)));
  const fixed = new Date(2026, 10, 4);
  check('export: file names are <exportPrefix>-stats-<local date>.<ext>', S.exportFilename('json', fixed) === `${names.exportPrefix}-stats-2026-11-04.json` && S.exportFilename('csv', new Date(2027, 0, 9)) === `${names.exportPrefix}-stats-2027-01-09.csv` && new RegExp(`^${names.exportPrefix}-stats-\\d{4}-\\d{2}-\\d{2}\\.csv$`).test(S.exportFilename('csv')));
  check('export: file names are kebab-case with no spaces', !/[\sA-Z_]/.test(S.exportFilename('csv')) && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(names.exportPrefix));
}

// =============================================================================
// summary, counted by hand
// =============================================================================
{
  const K = stats.keys;
  const base = recordOf(finishedGame(31, atLeast(fewest, 'easy')));
  // three records whose kit-read fields are set by hand (2 seats each; a game with a larger fewest still has its own seat list cut to 2)
  const cut = (r) => ({ ...r, players: 2, seats: r.seats.slice(0, 2) });
  const mk = (o) => ({ ...cut(base), ...o });
  const R1 = mk({ seats: [{ seat: 0, type: 'human', level: null }, { seat: 1, type: 'bot', level: 'easy' }], totals: [10, 4], winners: [0], margin: 6, winning_score: 10, tied_on_total: false, tiebreak_used: false, shared: false, rules_code: 'std', [K.scores]: [[5, 2], [5, 2]], [K.deals]: 2 });
  const R2 = mk({ seats: [{ seat: 0, type: 'human', level: null }, { seat: 1, type: 'bot', level: 'hard' }], totals: [7, 7], winners: [0, 1], margin: 0, winning_score: 7, tied_on_total: true, tiebreak_used: false, shared: true, rules_code: 'std', [K.scores]: [[3, 4], [4, 3]], [K.deals]: 2 });
  const OTHER = SWITCH ? withPortCode() : 'alt-rules';
  function withPortCode() { return finishedGame(32, atLeast(fewest, 'easy'), otherRules).state.rulesCode; }
  const R3 = mk({ seats: [{ seat: 0, type: 'bot', level: 'medium' }, { seat: 1, type: 'bot', level: 'easy' }], totals: [2, 9], winners: [1], margin: 7, winning_score: 9, tied_on_total: false, tiebreak_used: false, shared: false, rules_code: OTHER, [K.scores]: [[1, 4], [1, 5]], [K.deals]: 2 });
  const s = S.summarise([R1, R2, R3]);
  const close = (a, b) => Math.abs(a - b) < 1e-9;
  check('summary: counts the games shown and all games', s.total === 3 && s.allTotal === 3 && s.filter === 'all' && same(s.codes.map((c) => c.code), ['std', OTHER]) && s.codes[0].games === 2);
  check('summary: the bucket of the games on show has exactly the documented fields', same(Object.keys(s.all), ['games', 'deals', 'seatDeals', 'seatGames', 'scoreSum', 'totalSum', 'marginSum', 'winSum', 'tied', 'tiebreak', 'shared', 'sums']));
  const a = s.all;
  check('summary: games, deals, seat-deals, seat-games hand-counted', a.games === 3 && a.deals === 6 && a.seatDeals === 12 && a.seatGames === 6, J(a));
  check('summary: score, total, margin and winning-score sums hand-counted', a.scoreSum === 39 && a.totalSum === 39 && a.marginSum === 13 && a.winSum === 26, J(a));
  check('summary: ties hand-counted', a.tied === 1 && a.tiebreak === 0 && a.shared === 1 && same(s.ties, { games: 3, tied: 1, tiebreak: 0, shared: 1 }));
  check('summary: averages', close(s.avgMargin, 13 / 3) && close(s.avgScorePerDeal, 39 / 12));
  check('summary: sums are the spec\'s sums added up', Object.keys(stats.sums(R1)).every((k) => a.sums[k] === [R1, R2, R3].reduce((t, r) => t + (stats.sums(r)[k] || 0), 0)));
  check('summary: a seat kind tally is { seats, wins, totalSum }', same(Object.keys(s.byKind.human), ['seats', 'wins', 'totalSum']) && same(Object.keys(s.bySeat[0]), ['seats', 'wins', 'totalSum']));
  check('summary: by seat kind, hand-counted', same(s.byKind.human, { seats: 2, wins: 2, totalSum: 17 }) && same(s.byKind.easy, { seats: 2, wins: 1, totalSum: 13 }) && same(s.byKind.medium, { seats: 1, wins: 0, totalSum: 2 }) && same(s.byKind.hard, { seats: 1, wins: 1, totalSum: 7 }));
  check('summary: by seat position, hand-counted', same(s.bySeat[0], { seats: 3, wins: 2, totalSum: 19 }) && (SOLO || same(s.bySeat[1], { seats: 3, wins: 2, totalSum: 20 })) && s.bySeat.length === identity.maxSeats && s.bySeat.slice(2).every((t) => t.seats === 0));
  check('summary: human against each level counts only games with both', same(s.humanVs.easy, { games: 1, humanSeats: 1, humanWins: 1, botSeats: 1, botWins: 0 }) && same(s.humanVs.hard, { games: 1, humanSeats: 1, humanWins: 1, botSeats: 1, botWins: 1 }) && s.humanVs.medium.games === 0);
  check('summary: wins by kind never exceed seats', Object.values(s.byKind).every((t) => t.wins <= t.seats));
  check('summary: by player count is a bucket with n', same(Object.keys(s.byPlayers), ['2']) && s.byPlayers[2].n === 2 && s.byPlayers[2].games === 3 && s.byPlayers[2].seatDeals === 12 && same(Object.keys(s.byPlayers[2]), ['n', ...Object.keys(a)]));
  check('summary: by rules is a bucket with code, standard first, over every game', s.byRules.length === 2 && s.byRules[0].code === 'std' && s.byRules[0].games === 2 && s.byRules[0].scoreSum === 28 && s.byRules[1].code === OTHER && s.byRules[1].games === 1 && same(Object.keys(s.byRules[0]), ['code', ...Object.keys(a)]));
  const f = S.summarise([R1, R2, R3], OTHER);
  check('summary: a rules filter selects games but the by-rules table keeps every code', f.total === 1 && f.allTotal === 3 && f.filter === OTHER && f.all.games === 1 && f.all.scoreSum === 11 && f.byRules.length === 2 && f.avgMargin === 7 && f.ties.games === 1);
  check('summary: junk and nothing at all summarise to zero', S.summarise([null, 1, {}]).allTotal === 0 && S.summarise(undefined).allTotal === 0 && S.summarise([]).avgMargin === null && S.summarise([]).avgScorePerDeal === null);
  check('summary: seat kind helper', S.seatKind({ type: 'human' }) === 'human' && S.seatKind({ type: 'bot', level: 'hard' }) === 'hard' && S.seatKind({ type: 'bot' }) === 'bot');
  const copy = JSON.stringify([R1, R2, R3]);
  S.summarise([R1, R2, R3], OTHER);
  check('summary: never changes the records', JSON.stringify([R1, R2, R3]) === copy);
}
function J(x) { return JSON.stringify(x); }

// =============================================================================
// the stats screen
// =============================================================================
{
  const html = V.statsHtml({ games: [r1, r2] }, 'all');
  const h3 = [...html.matchAll(/<h3>(.*?)<\/h3>/g)].map((m) => m[1]);
  const common = SOLO ? ['By rules'] : ['Win rate by seat type', 'Win rate by seat position', 'Scores by player count', 'Ties and the tiebreak', 'By rules'];
  // one seat: read with the game's lead, section, notes and columns left out, so only the kit's screen is looked at
  let bare = '';
  if (SOLO) {
    withPort({ stats: { ...stats, lead: null, section: { title: 'Probe section', html: () => '' }, rulesNote: '', columns: {} } });
    bare = V.statsHtml({ games: [r1, r2] }, 'all');
    useGame(null);
  }
  const bareH3 = [...bare.matchAll(/<h3>(.*?)<\/h3>/g)].map((m) => m[1]);
  if (SOLO) check('stats screen: one seat: no win rates, player counts, margins or ties', !/Win rate|Human against|Scores by player count|Ties and the tiebreak|Level on top|Tiebreak|Shared win|winning margin|Avg margin/.test(bare), bareH3.join(' | '));
  check('stats screen: the common section titles, in order', common.every((t) => h3.includes(t)) && same(h3.filter((t) => common.includes(t)), common), h3.join(' | '));
  if (!SOLO) check('stats screen: the human against bot section appears when a game has both', h3.includes('Human against each bot level') && h3.indexOf('Human against each bot level') === 1);
  if (SOLO) check('stats screen: one seat: the game\'s own section, then By rules, and nothing else', same(bareH3, ['Probe section', 'By rules']) && (!stats.section || h3.includes(stats.section.title)), `${bareH3.join(' | ')} / ${h3.join(' | ')}`);
  else if (stats.section) {
    check('stats screen: the game\'s own section sits after "Scores by player count" and before "Ties and the tiebreak"', h3.indexOf(stats.section.title) === h3.indexOf('Scores by player count') + 1 && h3.indexOf(stats.section.title) === h3.indexOf('Ties and the tiebreak') - 1, h3.join(' | '));
  } else check('stats screen: no game section means no extra heading', h3.length === 5 + 1);
  if (!SOLO) check('stats screen: the tiebreak rule and the "decided" label come from the spec', html.includes(stats.tiebreak.rule) && html.includes(`${stats.tiebreak.decided || 'Tiebreak decided it'}: <b>`));
  if (stats.rulesNote) check('stats screen: the rules note sits under "By rules"', html.includes(`to compare variants. ${stats.rulesNote}`));
  check('stats screen: two rules codes give a filter with both', /data-action="stats-filter"/.test(html) && /Standard rules/.test(html) && html.includes(`value="${r2.rules_code}"`) && /All games \(2\)/.test(html));
  check('stats screen: small-sample warnings, no raw values', /small sample/.test(html) && !BAD.test(html), (html.match(BAD) || [''])[0]);
  check('stats screen: the lead says how many games, and the sample warning follows it', /<p class="st__lead"><b>2<\/b> games played\./.test(html) && /<p class="st__lead">.*small sample.*<\/p>/.test(html));
  check('stats screen: a filtered screen names the rules', /<b>1<\/b> game played under /.test(V.statsHtml({ games: [r1, r2] }, r2.rules_code)));
  if (!stats.lead && SOLO) check('stats screen: one seat: the default lead is the average score per deal, with no margin', new RegExp(`Average score per ${deal.word} <b>[-0-9.]+</b>\\.`).test(html));
  else if (!stats.lead) check('stats screen: the default lead is the average score per deal and the margin', new RegExp(`Average score per ${deal.word} <b>[-0-9.]+</b>, average winning margin <b>[-0-9.]+</b>\\.`).test(html));
  else check('stats screen: the game\'s own lead follows "games played."', html.includes(`played. ${stats.lead(S.summarise([r1, r2], 'all'), V.helpers())}`));
  // column lists: the game's own replace the kit's, else the kit's are worded with the deal word
  const heads = (title) => { const i = html.indexOf(`<h3>${title}</h3>`); const t = html.indexOf('<table', i); return [...html.slice(t, html.indexOf('</thead>', t)).matchAll(/<th scope="col">(.*?)<\/th>/g)].map((m) => m[1]); };
  const own = stats.columns || {};
  const dflt = { kind: ['Seat type', 'Seats played', 'Wins', 'Win rate'], seat: ['Position', 'Games', 'Wins', 'Win rate'], players: ['Players', 'Games', `Avg score per ${deal.word}`, 'Avg margin', 'Avg winning score'], rules: ['Rules', 'Games', `Avg score per ${deal.word}`, 'Avg margin', 'Level on top', 'Tiebreak decided', 'Shared win'] };
  const titleOf = { kind: 'Win rate by seat type', seat: 'Win rate by seat position', players: 'Scores by player count', rules: 'By rules' };
  if (SOLO) dflt.rules = dflt.rules.slice(0, 3); // one seat: rules, games, average score
  for (const k of SOLO ? ['rules'] : Object.keys(dflt)) {
    const want = own[k] ? own[k].map((c) => c[0]) : dflt[k];
    check(`stats screen: the ${k} table has ${own[k] ? 'the game\'s' : 'the kit\'s'} columns`, same(heads(titleOf[k]), want), heads(titleOf[k]).join('|'));
  }
  // the shape of every table: one row header and as many cells as columns, in every row
  // (at one seat, the kit's own tables: a game's section may build one with no row header, which is its own choice)
  const tables = [...(SOLO ? bare : html).matchAll(/<table class="st__table"><thead><tr>(.*?)<\/tr><\/thead><tbody>(.*?)<\/tbody>/g)];
  check('stats screen: every row has a row header and one cell per column', tables.length >= (SOLO ? 1 : 5) && tables.every(([, head, body]) => {
    const cols = (head.match(/<th scope="col">/g) || []).length;
    const rows = body.match(/<tr>.*?<\/tr>/g) || [];
    return rows.length > 0 && rows.every((r) => (r.match(/<th scope="row">/g) || []).length === 1 && (r.match(/<td>/g) || []).length === cols - 1);
  }));
  check('stats screen: with 12 games of one kind the table rows carry no sample note', (() => {
    const many = Array.from({ length: 12 }, (_, i) => ({ ...r1, id: `m${i}` }));
    const body = V.statsHtml({ games: many }, 'all');
    const rowsOnly = [...body.matchAll(/<tbody>(.*?)<\/tbody>/g)].map((m) => m[1]).join('');
    return !rowsOnly.includes('st__small');
  })());
  check('stats screen: empty state, and a missing data object', /No games recorded yet/.test(V.statsHtml({ games: [] })) && /No games recorded yet/.test(V.statsHtml(null)) && /No games recorded yet/.test(V.statsHtml({ games: [{ junk: 1 }] })));
  check('stats screen: an unknown filter falls back to all games', /<b>2<\/b> games played\./.test(V.statsHtml({ games: [r1, r2] }, 'nope')) && !/<\/b> games? played under/.test(V.statsHtml({ games: [r1, r2] }, 'nope')));
  check('stats screen: one rules code gives no filter', !/stats-filter/.test(V.statsHtml({ games: [r1] }, 'all')));
  check('stats screen: the footer names the cap and says nothing is sent', html.includes(`last ${S.MAX_GAMES} games`) && /Nothing here is sent anywhere/.test(html));
  const before = JSON.stringify([r1, r2]);
  check('stats screen: the same input gives the same markup and changes nothing', V.statsHtml({ games: [r1, r2] }, 'all') === html && JSON.stringify([r1, r2]) === before);
  check('stats screen: export buttons are disabled with no data', /disabled/.test(V.statsButtonsHtml(false)) && !/disabled/.test(V.statsButtonsHtml(true)) && ['export-csv', 'export-json', 'clear-stats'].every((a) => V.statsButtonsHtml(true).includes(`data-action="${a}"`)));
  check('stats screen: download() never throws and says no without a page', V.download('x.csv', 'a', 'text/csv') === false);
  const h = V.helpers();
  check('stats screen helpers: num never shows "-0.0" (GF9)', h.num(-0.04) === '0.0' && h.num(-0) === '0.0' && h.num(0) === '0.0' && h.num(-0.0001, 2) === '0.00' && h.num(-1.26) === '-1.3' && h.num(1.25) === '1.3' && h.num(-12) === '-12.0');
  check('stats screen helpers: num, per, pct, ratio and plural on missing values', h.num(null) === '-' && h.num(undefined) === '-' && h.num(NaN) === '-' && h.per(3, 0) === '-' && h.per(3, 2) === '1.5' && h.pct(1, 0) === '-' && h.pct(1, 3) === '33%' && h.ratio(1, 0) === null && h.ratio(3, 2) === 1.5 && h.plural(1, 'round', 'rounds') === '1 round' && h.plural(2, 'round', 'rounds') === '2 rounds');
  check('stats screen helpers: small, table, esc and codeLabel', h.small(9).includes('st__small') && h.small(10) === '' && h.codeLabel('std') === 'Standard rules' && h.codeLabel('x-1') === 'x-1' && h.esc('<a href="x">&\'') === '&lt;a href=&quot;x&quot;&gt;&amp;&#39;' && h.table(['A'], ['<tr></tr>']).includes('<th scope="col">A</th>'));
  check('stats screen helpers: an unknown filter or a code with markup is escaped', !V.statsHtml({ games: [r1, { ...r2, rules_code: '<b>x' }] }, 'all').includes('<b>x'));
}

// =============================================================================
// analytics
// =============================================================================
{
  const calls = [];
  globalThis.window = { gtag: (...a) => calls.push(a), addEventListener() {} };
  let now = 0;
  A._setClock(() => now);
  A._reset();
  const g = finishedGame(41, SOLO ? ['human'] : ['human', MID_BOT, ...atLeast(mid - 2, TOP_BOT)]);
  const n = g.seats.length;
  const seats = g.seats.map((s, i) => (i === 0 ? { type: 'human', name: 'Secret Name' } : s));
  const base = { seed: 424242, players: n, seats, rulesCode: 'std', state: g.state, names: ['Secret Name'] };
  const handEvent = { [deal.counter]: 0 };
  A.trackGameStart(base);
  A.trackTrickEnd();
  A.trackHandEnd({ ...base, event: handEvent, record: g.state[deal.log][0] });
  now = 125_400;
  A.trackGameEnd({ ...base, result: g.state.result });
  A.trackGameEnd({ ...base, result: g.state.result }); // once only
  A.trackGameAbandoned(); // already ended: nothing
  const evNames = calls.map((c) => c[1]);
  check('analytics: game_start, hand_end and game_end fired once each; nothing after the end', same(evNames, ['game_start', 'hand_end', 'game_end']));
  const ge = calls[2][2];
  const levels = seats.filter((s) => s.type !== 'human').map((s) => s.type).sort().join(',') || 'none';
  check('analytics: game_name is the port\'s analyticsName on every event', calls.every((c) => c[2].game_name === names.analyticsName) && A.gameName() === names.analyticsName);
  const summaryOk = SOLO ? !['winner_seat_type', 'winning_margin', 'tiebreak_used', 'human_rank'].some((k) => k in ge) && ge.winning_score === g.state.result.winningScore
    : typeof ge.winner_seat_type === 'string' && /^(yes|no)$/.test(ge.tiebreak_used) && ge.winning_score === g.state.result.winningScore && ge.winning_margin === g.state.result.margin && Number.isInteger(ge.human_rank);
  check(`analytics: game_end carries counts, seat kinds, the duration and the result summary${SOLO ? ' (one seat: the score, and no winner, margin, tiebreak or rank)' : ''}`, ge.player_count === n && ge.human_players === 1 && ge.bot_players === n - 1 && ge.bot_levels === levels && ge.duration_seconds === 125 && ge.hands === g.state[deal.log].length && ge.tricks === (g.state.measures ? g.state.measures.tricks : 0) && summaryOk, J(ge));
  check('analytics: game_end carries the game\'s own extras, and only those', Object.entries(analytics.gameEnd({ ...base, state: g.state, result: g.state.result })).every(([k, v]) => v === undefined || ge[k] === v));
  // kit 2.1.3: the kit's base is read on a copy of the port WITHOUT analytics.startParams (a game that has one adds its own names to every event of a game: kit 2.1.2).
  // The game's real start event is then checked against that base: the same values, the game's names added, nothing else.
  const START_BASE = ['game_name', 'player_count', 'human_players', 'bot_players', 'bot_levels', 'rules_code'];
  const saved = calls.splice(0);
  withPort({ analytics: { ...analytics, startParams: undefined } });
  A._reset(); A.trackGameStart(base);
  const plainStart = calls.splice(0)[0][2];
  useGame(null);
  A._reset(); A.trackGameStart(base);
  const realStart = calls.splice(0)[0][2];
  A._reset();
  calls.push(...saved);
  check('analytics: game_start carries the base only (read with startParams removed from the port)', same(Object.keys(plainStart), START_BASE) && plainStart.rules_code === 'std');
  const startNames = Object.keys(realStart).filter((k) => !START_BASE.includes(k));
  check(typeof analytics.startParams === 'function'
    ? 'analytics: with the port startParams the start event has the same base, plus only names from analytics.params, in whitelist order'
    : 'analytics: the game has no startParams, so its real start event is the base only',
  START_BASE.every((k) => realStart[k] === plainStart[k]) && startNames.every((k) => analytics.params.includes(k)) && (typeof analytics.startParams === 'function' || startNames.length === 0)
    && same(Object.keys(realStart), A.allowedParams().filter((k) => k in realStart)), J(realStart));
  check('analytics: hand_end is a deal end: the number and its trick count, nothing else of the game', calls[1][2].hand_number === 1 && calls[1][2].tricks === g.state[deal.log][0].tricks.length && !('hands' in calls[1][2]) && calls[1][2].duration_seconds === 0);
  check('analytics: every parameter is on the whitelist and is a number or a short token', calls.every((c) => Object.entries(c[2]).every(([k, v]) => A.allowedParams().includes(k) && (typeof v === 'number' || /^[A-Za-z0-9_,.+-]{1,60}$/.test(v)))));
  check('analytics: parameters come out in whitelist order', calls.every((c) => { const ks = Object.keys(c[2]); return same(ks, A.allowedParams().filter((k) => ks.includes(k))); }));
  check('analytics: no name, seed or sentence is ever sent', !J(calls).includes('Secret') && !J(calls).includes('424242') && !J(calls).includes('"seed"') && !J(calls).includes('player_name'));
  check('analytics: the shared whitelist is exactly the 16 shared names', A.SHARED_PARAMS.length === 16 && new Set(A.SHARED_PARAMS).size === 16 && same(A.SHARED_PARAMS, ['game_name', 'player_count', 'human_players', 'bot_players', 'bot_levels', 'rules_code', 'hand_number', 'hands', 'tricks', 'duration_seconds', 'winner_seat_type', 'winning_score', 'winning_margin', 'tiebreak_used', 'human_rank', 'trump_trick_pct']));
  const allowed = A.allowedParams();
  check('analytics: the whitelist is the shared names plus exactly the game\'s own, counted', same(allowed.slice(0, 16), A.SHARED_PARAMS) && same(allowed.slice(16), analytics.params) && allowed.length === 16 + analytics.params.length && new Set(allowed).size === allowed.length);
  check('analytics: no whitelisted name could carry a name, a seed or text', !allowed.some((k) => (/name$/.test(k) && k !== 'game_name') || /seed|player_name|text|note|comment/.test(k)));
  // a planted name or seed, through every route
  const own = analytics.params[0] || null;
  const planted = A.clean({ player_name: 'West', name: 'West', seed: 99, seed_text: 's', note: 'hello there', rules_code: 'pt off', game_name: 'demo', bot_levels: 'West Smith', ...(own ? { [own]: 4 } : {}) });
  check('analytics: clean() strips a planted name, seed, sentence and any value with a space', same(planted, { game_name: 'demo', ...(own ? { [own]: 4 } : {}) }), J(planted));
  check('analytics: clean() drops unknown keys, long strings, spaces, objects and non-finite numbers', J(A.clean({ player_name: 'x', rules_code: 'a b', game_name: 'x'.repeat(61), hands: NaN, tricks: {}, winning_score: 7, bot_levels: 'easy,hard', human_rank: Infinity, winning_margin: null })) === '{"bot_levels":"easy,hard","winning_score":7}');
  check('analytics: clean() keeps a numeric and a token value, and handles nothing', A.clean({ hands: 0, winner_seat_type: 'shared', tiebreak_used: 'no' }).hands === 0 && A.clean(null) !== undefined && same(A.clean(undefined), {}));
  check('analytics: clean() output follows the whitelist whatever the input order', same(Object.keys(A.clean({ duration_seconds: 5, game_name: 'a', hands: 2 })), ['game_name', 'hands', 'duration_seconds']));
  calls.length = 0;
  A._reset();
  A.trackGameStart({ ...base, rulesCode: 'Charles Loretta', name: 'Charles', seed: 'sneaky' });
  A.trackGameEnd({ ...base, name: 'Charles', result: g.state.result });
  check('analytics: a name smuggled into the info objects or the rules code never leaves', !J(calls).includes('Charles') && !J(calls).includes('sneaky') && !J(calls).includes('Loretta'));
  check('analytics: event names are the eight, and every event sent is one of them', same(A.EVENT_NAMES, ['game_start', 'hand_end', 'game_end', 'game_abandoned', 'stats_viewed', 'stats_exported', 'rules_opened', 'variant_changed']) && calls.every((c) => A.EVENT_NAMES.includes(c[1])));

  // what the game adds to game_end goes through the same filter
  withPort({ analytics: { ...analytics, gameEnd: () => ({ secret_note: 'x', player_name: 'Zed', seed: 5, ...(own ? { [own]: 9, [`${own}_x`]: 1 } : {}) }) } });
  calls.length = 0; A._reset(); A.trackGameStart(base); A.trackGameEnd({ ...base, result: g.state.result });
  const filtered = calls[1][2];
  check('analytics: a parameter outside the whitelist returned by the game is never sent', !('secret_note' in filtered) && !('player_name' in filtered) && !('seed' in filtered) && !J(calls).includes('Zed') && (!own || (filtered[own] === 9 && !(`${own}_x` in filtered))), J(filtered));
  withPort({ analytics: { ...analytics, gameEnd: () => { throw new Error('boom'); } } });
  calls.length = 0; A._reset(); A.trackGameStart(base); A.trackGameEnd({ ...base, result: g.state.result });
  check('analytics: a game extension that throws does not cost the game_end event', calls.length === 2 && calls[1][1] === 'game_end' && calls[1][2].winning_score === g.state.result.winningScore);

  // kit 2.1.2: analytics.startParams adds setup parameters to every event of one game, through the same filter
  const MODE = 'kit_probe_mode';
  const withStart = (fn) => withPort({ analytics: { ...analytics, params: [...analytics.params, MODE], startParams: fn } });
  let seen = null;
  withStart((info) => { seen = info; return { [MODE]: 'full', game_name: 'overwrite', player_count: 99, secret_note: 'x', player_name: 'Zed', seed: 5 }; });
  calls.length = 0; A._reset(); A.trackGameStart({ ...base, extras: { mode: 'full' } }); A.trackHandEnd({ ...base, event: handEvent, record: g.state[deal.log][0] }); A.trackGameEnd({ ...base, result: g.state.result });
  check('analytics: startParams parameters travel on game_start, hand_end and game_end of that game', calls.length === 3 && calls.every((c) => c[2][MODE] === 'full'), J(calls.map((c) => c[2])));
  check('analytics: startParams gets the start info (players, seats, rules, extras) and is called once, at the start', !!seen && seen.players === n && Array.isArray(seen.seats) && seen.extras && seen.extras.mode === 'full');
  check('analytics: startParams can never overwrite a shared name, and anything off the whitelist or with a name in it is dropped', calls.every((c) => c[2].game_name === names.analyticsName && c[2].player_count === n && !('secret_note' in c[2]) && !('player_name' in c[2]) && !('seed' in c[2])) && !J(calls).includes('Zed'));
  calls.length = 0; A._reset(); A.trackGameStart(base); A.trackGameAbandoned();
  check('analytics: startParams parameters also travel on game_abandoned', calls.length === 2 && calls[1][1] === 'game_abandoned' && calls[1][2][MODE] === 'full');
  withStart(() => { throw new Error('boom'); });
  calls.length = 0; A._reset(); A.trackGameStart(base); A.trackGameEnd({ ...base, result: g.state.result });
  check('analytics: a startParams that throws does not cost the game_start or game_end event', calls.length === 2 && calls[0][1] === 'game_start' && calls[1][1] === 'game_end' && !(MODE in calls[0][2]));
  withStart(() => 'not an object');
  calls.length = 0; A._reset(); A.trackGameStart(base);
  check('analytics: a startParams that returns a non-object adds nothing', calls.length === 1 && same(Object.keys(calls[0][2]).filter((k) => k === MODE), []));
  withStart(() => ({ [MODE]: 'two words' }));
  calls.length = 0; A._reset(); A.trackGameStart(base);
  check('analytics: a startParams value that is a sentence is dropped like any other', calls.length === 1 && !(MODE in calls[0][2]));
  withPort({ analytics: { ...analytics, startParams: undefined } }); // the game's own startParams (if any) removed: the event is the kit's alone
  calls.length = 0; A._reset(); A.trackGameStart({ ...base, extras: { mode: 'full' } });
  check('analytics: without startParams the game_start event is exactly the old one (no extras, no extra key)', calls.length === 1 && same(Object.keys(calls[0][2]), ['game_name', 'player_count', 'human_players', 'bot_players', 'bot_levels', 'rules_code']));
  useGame(null);

  calls.length = 0;
  A._reset();
  A.trackGameStart(base);
  A.trackTrickEnd(); A.trackTrickEnd();
  A.trackHandEnd({ ...base, event: handEvent, record: g.state[deal.log][0] });
  now += 40_000;
  A.trackGameAbandoned({ beacon: true });
  A.trackGameAbandoned();
  const ab = calls.filter((c) => c[1] === 'game_abandoned');
  check('analytics: a game left half way is reported once, with progress and no result', ab.length === 1 && ab[0][2].tricks === 2 && ab[0][2].hands === 1 && ab[0][2].transport_type === 'beacon' && ab[0][2].duration_seconds === 40 && !('winning_score' in ab[0][2]) && !('winner_seat_type' in ab[0][2]));
  calls.length = 0; A._reset(); A.trackGameStart(base); A.trackGameAbandoned();
  check('analytics: a game left on screen (not the page) has no beacon transport', calls.at(-1)[2].transport_type === undefined);
  calls.length = 0; A._reset(); A.trackGameStart(base); A.trackGameEnd({ ...base, result: g.state.result }); A.trackGameAbandoned({ beacon: true });
  check('analytics: a finished game is never reported as abandoned', !calls.some((c) => c[1] === 'game_abandoned'));
  calls.length = 0; A._reset(); A.trackTrickEnd(); A.trackHandEnd({ ...base, event: handEvent }); A.trackGameEnd({ ...base, result: g.state.result }); A.trackGameAbandoned();
  check('analytics: nothing is sent for a game that was never started', calls.length === 0);
  calls.length = 0;
  A.trackStatsViewed(); A.trackStatsExported(); A.trackRulesOpened(); A.trackVariantChanged({ players: n, rulesCode: 'some-code' }); A.trackVariantChanged(null);
  check('analytics: the small events carry the game name (and the player count and rules code for a switch) only', calls.length === 5 && calls.slice(0, 3).every((c) => same(Object.keys(c[2]), ['game_name'])) && calls.every((c) => c[2].game_name === names.analyticsName) && same(Object.keys(calls[3][2]), ['game_name', 'player_count', 'rules_code']) && same(Object.keys(calls[4][2]), ['game_name']));
  globalThis.window = {}; // no gtag at all
  check('analytics: with no gtag every call is a silent no-op', (() => { try { A.trackGameStart(base); A.trackGameEnd({ ...base, result: g.state.result }); A.trackStatsViewed(); A.trackGameAbandoned(); return true; } catch { return false; } })());
  globalThis.window = { gtag() { throw new Error('gtag blew up'); } };
  check('analytics: a gtag that throws never reaches the game', (() => { try { A._reset(); A.trackGameStart(base); A.trackGameEnd({ ...base, result: g.state.result }); A.trackStatsViewed(); return true; } catch { return false; } })());
  const pagehide = [];
  globalThis.window = { gtag: (...a) => calls.push(a), addEventListener: (ev, fn) => pagehide.push([ev, fn]) };
  A.installAbandonTracking();
  calls.length = 0; A._reset(); A.trackGameStart(base);
  if (pagehide[0]) pagehide[0][1]();
  check('analytics: leaving the page reports the unfinished game once, by beacon', pagehide.length === 1 && pagehide[0][0] === 'pagehide' && calls.filter((c) => c[1] === 'game_abandoned').length === 1 && calls.at(-1)[2].transport_type === 'beacon');
  delete globalThis.window;
  check('analytics: with no window at all it still does not throw', (() => { try { A.trackStatsViewed(); A.installAbandonTracking(); A.trackGameStart(base); return true; } catch { return false; } })());
  A._setClock(() => Date.now());
}

// =============================================================================
// bug report
// =============================================================================
{
  const ctl = createController({ seats: [{ type: 'human' }, ...atLeast(fewest - 1, 'easy').map((t) => ({ type: t }))], seed: 77 });
  ctl.runBots();
  const before = JSON.stringify(ctl.state);
  B._resetLogs();
  B.logAction({ kind: 'play', card: 'x-1' });
  B.logEvent('error', 'x'.repeat(5000));
  const rep0 = B.buildReport({ ctl, screen: 'game' }, { title: 'T', happened: 'H', expected: 'E' });
  // kit 2.2: what one person's report holds as its game: the whole state, or with bugReport.seatView the seat's view
  const heldBy = (c) => { if (!SEAT_ONLY) return roundTrip(c.state); const v = engine.viewFor(roundTrip(c.state), c.shownSeat() === null ? 0 : c.shownSeat()); if (c.shownSeat() === null) v.hand = []; return roundTrip(v); };
  check('bug report: a section that fails becomes an error object, not a lost report (no page here)', typeof rep0.environment.error === 'string' && same(rep0.game, heldBy(ctl)) && rep0.schemaVersion === 1);
  globalThis.window = { innerWidth: 800, innerHeight: 600, devicePixelRatio: 2, addEventListener() {} };
  globalThis.location = { href: 'https://play.example/game/?seed=77#x', origin: 'https://play.example', pathname: '/game/' };
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'kit-test' }, configurable: true, writable: true });
  const rep = B.buildReport({ ctl, screen: 'game' }, { title: 'T', happened: 'H', expected: 'E' });
  check('bug report: never mutates the live state', JSON.stringify(ctl.state) === before);
  const oneOk = SEAT_ONLY ? rep.gameMode === 'seat-view' && same(rep.game, heldBy(ctl)) && rep.controller.seed === null && rep.environment.url === 'https://play.example/game/'
    : rep.gameMode === 'full' && rep.game.kind === 'game' && rep.game.n === fewest && same(rep.game, roundTrip(ctl.state)) && rep.controller.seed === 77 && rep.environment.url === 'https://play.example/game/?seed=77#x';
  check(`bug report: one human gets ${SEAT_ONLY ? 'the seat\'s view (no seed)' : 'the whole state'}, the controller, diagnostics, logs and the player's words`, rep.schemaVersion === 1 && oneOk && Array.isArray(rep.diagnostics.cards) && rep.player.title === 'T' && rep.player.whatHappened === 'H' && rep.player.whatIExpected === 'E' && rep.actionLog.length === 1 && rep.environment.screen === 'game', J(Object.keys(rep)));
  check('bug report: the diagnostics hold the diagnostic seat\'s legal plays and why each card is blocked', same(rep.diagnostics.cards.map((c) => c.card), engine.viewFor(roundTrip(ctl.state), rep.diagnostics.seat).hand) && rep.diagnostics.seatType === 'human' && Array.isArray(rep.diagnostics.legalActions) && rep.diagnostics.cards.every((c) => c.blockReason === null || typeof c.blockReason === 'string'));
  check('bug report: is JSON-safe and long strings are clipped', J(roundTrip(rep)) === J(rep) && rep.eventLog[0].message.length === 2000);
  check('bug report: the id starts with the port\'s reportIdPrefix', rep.id.startsWith(`${names.reportIdPrefix}-`) && /^[a-z0-9-]+-\d{8}-\d{6}-[a-z0-9]{1,4}$/.test(rep.id), rep.id);
  const none = B.buildReport({ ctl: null });
  check('bug report: works on the landing page (no game)', none.game === null && none.controller === null && none.diagnostics === null && none.gameMode === null && none.build.game === identity.slug);
  check('bug report: the key order is stable', same(Object.keys(rep), ['schemaVersion', 'id', 'timestamp', 'build', 'gameMode', 'environment', 'player', 'game', 'controller', 'diagnostics', 'actionLog', 'eventTail', 'eventLog']));
  check('bug report: the contact address is the public one', B.BUG_REPORT_EMAIL === PUBLIC_EMAIL);

  // GF10: build and eventTail
  check('bug report (GF10): it carries build { game, version } from the port', same(rep.build, { game: identity.slug, version: identity.footer }) && typeof rep.build.version === 'string' && rep.build.version.length > 0);
  B._resetLogs();
  for (let i = 0; i < 15; i++) B.logAction({ kind: 'play', n: i });
  const rt = B.buildReport({ ctl, screen: 'game' });
  check('bug report (GF10): eventTail is the last 12 action-log entries', Array.isArray(rt.eventTail) && rt.eventTail.length === 12 && rt.actionLog.length === 15 && same(rt.eventTail, rt.actionLog.slice(-12)) && rt.eventTail[0].n === 3 && rt.eventTail[11].n === 14);
  B._resetLogs();
  check('bug report (GF10): a report with no actions has an empty tail', (B.buildReport({ ctl: null }).eventTail || []).length === 0 && Array.isArray(B.buildReport({ ctl: null }).eventTail));
  for (let i = 0; i < B.LOG_MAX + 10; i++) { B.logAction({ kind: 'play', n: i }); B.logEvent('warn', `w${i}`); }
  const full = B.buildReport({ ctl: null });
  check('bug report: the logs are ring buffers', full.actionLog.length === B.LOG_MAX && full.actionLog.at(-1).n === B.LOG_MAX + 9 && full.eventLog.length === B.LOG_MAX && (full.eventTail || []).length === 12);

  // the action log is fed through the game's actionEntry
  B._resetLogs();
  const ctl2 = createController({ seats: atLeast(fewest, 'easy').map((type) => ({ type })), seed: 78 });
  const evs = [...ctl2.startEvents]; ctl2.subscribe(() => evs.push(...ctl2.lastEvents)); ctl2.runBots();
  const seatType = (s) => (ctl2.seats[s] ? ctl2.seats[s].type : null);
  for (const e of evs) B.logActionEvent(e, seatType);
  const logged = B.buildReport({ ctl: null }).actionLog;
  const expected = evs.map((e) => G.bugReport.actionEntry(e, seatType)).filter(Boolean);
  check('bug report: logActionEvent logs what the game\'s actionEntry returns, in order, with a time', logged.length === Math.min(expected.length, B.LOG_MAX) && same(logged.map(({ t, ...r }) => r), roundTrip(expected).slice(-B.LOG_MAX)) && logged.every((e) => typeof e.t === 'string' && typeof e.kind === 'string') && expected.length > 0);
  check('bug report: an event the game maps to null is not logged', (() => { B._resetLogs(); B.logActionEvent({ type: 'no-such-event' }, seatType); return B.buildReport({ ctl: null }).actionLog.length === 0; })());
  withPort({ bugReport: { actionEntry: () => { throw new Error('boom'); } } });
  check('bug report: an actionEntry that throws never costs a turn', (() => { try { B.logActionEvent(evs[0], seatType); return true; } catch { return false; } })());
  useGame(null);

  // archive
  const store = fakeStorage();
  Object.defineProperty(globalThis, 'localStorage', { value: store, configurable: true });
  for (let i = 0; i < B.ARCHIVE_MAX + 5; i++) B.archiveReport({ ...rep, id: `r${i}` });
  check('bug report: the archive keeps the newest few, under the port\'s archiveKey', B.loadArchive().length === B.ARCHIVE_MAX && B.loadArchive().at(-1).id === `r${B.ARCHIVE_MAX + 4}` && B.loadArchive()[0].id === 'r5' && B.archiveKey() === names.archiveKey && store.map.has(names.archiveKey) && store.map.size === 1);
  const small = fakeStorage({ maxLength: JSON.stringify(rep).length * 3 });
  Object.defineProperty(globalThis, 'localStorage', { value: small, configurable: true });
  for (let i = 0; i < 6; i++) B.archiveReport({ ...rep, id: `q${i}` });
  check('bug report: a small quota evicts the oldest reports and keeps the newest', B.loadArchive().length >= 1 && B.loadArchive().length <= 3 && B.loadArchive().at(-1).id === 'q5');
  Object.defineProperty(globalThis, 'localStorage', { get() { throw new Error('blocked'); }, configurable: true });
  check('bug report: blocked storage gives an empty archive and a false save, not an error', B.loadArchive().length === 0 && B.archiveReport(rep) === false);
  delete globalThis.localStorage;
  check('bug report: no storage at all is the same', B.loadArchive().length === 0 && B.archiveReport(rep) === false);
  check('bug report: the form says what is saved: the whole game, or only the seat\'s view', /every hand dealt/.test(B.leadText('full')) && (SOLO ? /still face down/ : /never another player's cards/).test(B.leadText('seat-view')) && !/every hand/.test(B.leadText('seat-view')) && B.leadText(null) === B.leadText('full'));
  check('bug report: the file name is the id and a short slug of the title', B.reportFilename({ id: 'a-1', player: { title: 'My Odd, Title!' } }) === 'a-1-my-odd-title.json' && B.reportFilename({ id: 'a-1', player: { title: '' } }) === 'a-1.json');
  // the cover guard: no modal while the pass-and-play cover is up
  let made = 0;
  globalThis.document = { body: { dataset: { covered: '1' } }, activeElement: null, createElement() { made++; throw new Error('no modal under the cover'); }, getElementById: () => null };
  B.openBugModal();
  check('bug report: no report opens while the pass-and-play cover is up', made === 0);
  globalThis.document.body.dataset.covered = '0';
  B.openBugModal();
  check('bug report: with no cover it tries to open (and a page that cannot is silent)', made === 1);
  delete globalThis.document;
}

// ---------- GF1: two or more humans at one screen ----------
{
  let bad = ''; let reports = 0; let checkedIds = 0;
  const tables = [];
  tables.push([{ type: 'human' }, { type: 'human' }, ...(fewest > 2 ? atLeast(fewest - 2, 'easy').map((type) => ({ type })) : [])]);
  tables.push([{ type: 'human' }, { type: 'human' }, ...(mid > 2 ? atLeast(mid - 2, 'easy').map((type) => ({ type })) : [])]);
  tables.push(atLeast(most, 'human').map((type) => ({ type })));
  // kit 2.2: with bugReport.seatView the same holds for one human and for none (a game with one seat has only those)
  if (SEAT_ONLY) for (const type of ['human', 'easy']) tables.push([{ type }, ...atLeast(fewest - 1, 'easy').map((t) => ({ type: t }))]);
  const seedsOf = SOLO ? [91, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101, 102] : [91, 92];
  for (const seats of tables) {
    if (!counts.includes(seats.length) || (!SEAT_ONLY && seats.filter((x) => x.type === 'human').length < 2)) continue;
    for (const seed of seedsOf) {
      const ctl = createController({ seats, seed });
      B._resetLogs();
      let step = 0;
      while (!ctl.isFinished() && step < 600) {
        if (ctl.isBotTurn()) { ctl.stepBot(); step++; continue; }
        if (ctl.needsHandoff()) ctl.reveal(ctl.toAct());
        if (step % 5 === 0) {
          const st = ctl.state;
          const shown = ctl.shownSeat();
          // only a shared screen can have nobody on show: a lone human's hand always is (kit 2.2 reads lone reports here)
          for (const sh of ctl.humanSeats.length >= 2 ? [shown, null] : [shown]) {
            if (sh === null) ctl.reveal(null);
            const rep = B.buildReport({ ctl, screen: 'game' }, { title: 't', happened: 'h' });
            reports++;
            const text = J(rep);
            const publicLog = J(st[deal.log]); // earlier deals are public (their cards are dealt again), so a card in them is not hidden
            const hidden = support.hiddenCards(st, sh === null ? -1 : sh).filter((c) => !publicLog.includes(`"${c}"`));
            checkedIds += hidden.length > 0 ? 1 : 0;
            const leaked = hidden.filter((c) => text.includes(`"${c}"`));
            if (rep.gameMode !== 'seat-view') bad ||= `mode ${rep.gameMode}`;
            if (leaked.length) bad ||= `leaked ${leaked.join(',')} (seed ${seed}, step ${step}, shown ${sh})`;
            if (rep.controller.seed !== null || text.includes(`"seed":${seed}`)) bad ||= 'the seed is in the report';
            if (rep.environment.url !== 'https://play.example/game/' || text.includes('?seed') || text.includes('#x')) bad ||= `the address is not cut to origin and path: ${rep.environment.url}`;
            if (text.includes('"rng"')) bad ||= 'rng in the report';
            const view = engine.viewFor(roundTrip(st), sh === null ? 0 : sh);
            if (sh === null) view.hand = [];
            if (J(rep.game) !== J(roundTrip(view))) bad ||= 'the game section is not the seat view';
            if (sh === null && ((rep.game.hand || ['x']).length || rep.diagnostics !== null)) bad ||= 'a hand or diagnostics shown with nobody on show';
            const mine = sh === null ? null : engine.viewFor(roundTrip(st), sh).hand;
            if (sh !== null && (!same(rep.game.hand, mine) || !rep.diagnostics || !same(rep.diagnostics.cards.map((c) => c.card), mine))) bad ||= 'the seat\'s own hand is missing';
            if (sh === null) ctl.reveal(shown);
          }
        }
        const acts = ctl.legalActions();
        if (!acts.length) break;
        ctl.play(acts[(step * 5 + seed) % acts.length]);
        step++;
      }
    }
  }
  if (SOLO && !SEAT_ONLY) console.log('  info: one seat and no bugReport.seatView: a report is the whole state, so the GF1 seat-view checks are skipped');
  else check(`bug report (GF1): with ${SEAT_ONLY ? (SOLO ? 'one human or none (bugReport.seatView)' : 'any number of humans (bugReport.seatView)') : 'two or more humans'} it holds only the shown seat's view: no unseen card, no seed, the address cut to origin and path (${reports} reports, ${checkedIds} with hidden cards to look for)`, bad === '' && reports > 40 && checkedIds > 20, bad || `${reports} reports, ${checkedIds} checked`);
  console.log(`  GF1: ${reports} shared-screen reports read, ${checkedIds} of them with hidden cards to look for`);
  // one human and no human keep the whole state
  const solo = createController({ seats: [{ type: 'human' }, ...atLeast(fewest - 1, 'easy').map((type) => ({ type }))], seed: 5 });
  const rs = B.buildReport({ ctl: solo });
  if (!SEAT_ONLY) check('bug report (GF1): with one human the report is the whole state, seed and address', rs.gameMode === 'full' && rs.controller.seed === 5 && rs.environment.url.includes('?seed=77') && same(rs.game, roundTrip(solo.state)));
  else check('bug report: bugReport.seatView: with one human the report is the seat\'s view, with no seed', rs.gameMode === 'seat-view' && rs.controller.seed === null && !rs.environment.url.includes('?'));
  const bots = createController({ seats: atLeast(fewest, 'easy').map((type) => ({ type })), seed: 6 });
  check(`bug report (GF1): with no human it is ${SEAT_ONLY ? 'still the view only (bugReport.seatView)' : 'the whole state too'}`, B.buildReport({ ctl: bots }).gameMode === (SEAT_ONLY ? 'seat-view' : 'full'));
  // kit 2.2: the field on its own, on this game's port: one human, the view of the seat and no seed
  withPort({ bugReport: { ...port.bugReport, seatView: true } });
  const only = createController({ seats: [{ type: 'human' }, ...atLeast(fewest - 1, 'easy').map((type) => ({ type }))], seed: 5 });
  only.runBots();
  const ro = B.buildReport({ ctl: only });
  const roText = J(ro);
  check('bug report: bugReport.seatView set on any game: seat view, no seed, no hidden card', ro.gameMode === 'seat-view' && ro.controller.seed === null && !roText.includes('"rng"') && support.hiddenCards(only.state, 0).every((c) => !J(ro.game).includes(`"${c}"`)) && ro.diagnostics && ro.diagnostics.seat === 0, ro.gameMode);
  check('bug report: the form of a seat-view report never says every hand is in it', !/every hand/.test(B.leadText('seat-view')));
  useGame(null);
  delete globalThis.window; delete globalThis.location;
  check('bug report: with no page the button and shortcut install silently', (() => { try { B.installBugReporter(() => ({ ctl: null })); B.openBugModal(); B.closeBugModal(); return true; } catch { return false; } })());
}

// ---------- the kit files themselves ----------
{
  const files = ['stats-store.js', 'stats-view.js', 'analytics.js', 'bug-report.js'];
  const text = Object.fromEntries(files.map((f) => [f, readFileSync(new URL(`../../src/kit/${f}`, import.meta.url), 'utf8')]));
  check('kit files: LF line endings only', files.every((f) => !text[f].includes('\r')));
  check('kit files: they import only ./*.js kit siblings', files.every((f) => [...text[f].matchAll(/^import .* from '([^']+)';/gm)].every((m) => /^\.\/[a-z-]+\.js$/.test(m[1]))));
  check('kit files: none reads game() at module top level (a guard, not a proof)', files.every((f) => text[f].split('\n').every((line) => /^\s*(\/\/|\*|\/\*)/.test(line) || !/^\S.*\bgame\(\)/.test(line) || /=>|^(export )?(async )?function/.test(line))));
}

done();
