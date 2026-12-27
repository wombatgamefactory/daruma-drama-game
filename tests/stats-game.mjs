// stats-game.mjs - what is THIS game's own in the stats, analytics and bug report: its record fields and their order, its
// CSV header and cells, the rules codes of its switches, the trump share sent with game_end and its bug-report action
// entries, at 2 to 5 players. The store, the recorder frame, the exports' framing, the common tables, the whitelist and
// the report frame are checked by tests/kit/stats-node.mjs.
// Semantics: PERMANENTLY GREEN. Exit 1 on any failure. Run: node tests/stats-game.mjs

import { suite } from './lib.mjs';
import { createController } from '../src/kit/controller.js';
import { createStatsStore, createRecorder, toCsv, toJson, exportFilename, csvColumnNames, summarise } from '../src/kit/stats-store.js';
import { statsHtml } from '../src/kit/stats-view.js';
import * as analytics from '../src/kit/analytics.js';
import { logActionEvent, _resetLogs, buildReport } from '../src/kit/bug-report.js';
import { game } from '../src/kit/adapter.js';

const { check, done } = suite('stats-game');
const { bugReport } = game();

// The stored record's keys and the CSV header exactly as the live game has always written them.
const RECORD_KEYS = 'v,id,date,players,seed,rules,rules_code,seats,hand_scores,totals,ranking,winners,shared,tiebreak_used,tied_on_total,winning_score,margin,hands,tricks,trump_tricks,rise_sizes,lost_cards,knock_offs,seconds';
const CSV_HEADER = 'date,id,seed,players,rules_code,'
  + 'rule_line_limit,rule_first_fall,rule_format,rule_hand_size,rule_deck_3p,rule_leftover,rule_tiebreak,rule_trump_ties,rule_full_line_bonus,'
  + 'seat1_type,seat1_name,seat2_type,seat2_name,seat3_type,seat3_name,seat4_type,seat4_name,seat5_type,seat5_name,'
  + 'hands,hand_scores,totals,ranks,winner_seats,shared_win,tiebreak_used,tied_on_total,winning_score,margin,tricks,trump_tricks,'
  + 'rise_0,rise_1,rise_2,rise_3,lost_cards,knock_offs,duration_seconds';

const memory = () => {
  const map = new Map();
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => { map.set(k, v); }, removeItem: (k) => { map.delete(k); } };
};

/** A game played to the end (bots by runBots, a human takes the first legal action), recorded the way the page records it. */
function finished(seed, seats, rules = {}) {
  const ctl = createController({ seats, seed, rules });
  const events = [...ctl.startEvents];
  ctl.subscribe(() => events.push(...ctl.lastEvents));
  for (let k = 0; k < 5000 && !ctl.isFinished(); k++) {
    if (ctl.isBotTurn()) ctl.stepBot(); else ctl.play(ctl.legalActions()[0]);
  }
  const info = { state: ctl.state, seats: seats.map((s) => ({ type: s.type, name: s.name || '' })), seed };
  const rec = createRecorder(createStatsStore(memory)).gameEnd(info);
  return { ctl, state: ctl.state, seats: info.seats, seed, rec, events };
}

// ---------- the record ----------
const g4 = finished(5, [{ type: 'human', name: 'Jean' }, { type: 'medium' }, { type: 'easy' }, { type: 'easy' }]);
const g3 = finished(6, [{ type: 'easy' }, { type: 'easy' }, { type: 'easy' }], { LINE_LIMIT: '2', LEFTOVER: 'minus1' });
const g5 = finished(7, [{ type: 'human' }, { type: 'easy' }, { type: 'easy' }, { type: 'easy' }, { type: 'easy' }], { TIEBREAK: 'shared' });
{
  const a = g4.rec;
  check('record: the keys, in the order the live game writes them', Object.keys(a).join() === RECORD_KEYS, Object.keys(a).join());
  check('record: standard rules are std with the whole rules object', a.rules_code === 'std' && Object.keys(a.rules).length === 9 && a.rules.LINE_LIMIT === '3');
  check('record: the switches give the same rules codes', g3.rec.rules_code === 'line-2+leftover-minus1' && g3.rec.rules.LEFTOVER === 'minus1' && g5.rec.rules_code === 'tie-shared');
  check('record: one score row per hand, one score per seat (a hand each)', a.hand_scores.length === 4 && a.hands === 4 && a.hand_scores.every((h) => h.length === 4) && g3.rec.hands === 3 && g5.rec.hands === 5);
  check('record: totals are the summed hand scores', a.totals.every((t, s) => t === a.hand_scores.reduce((x, h) => x + h[s], 0)));
  check('record: ranking (with colours banked), winners and winning score agree', a.ranking.length === 4 && a.ranking.every((r) => Object.keys(r).join() === 'seat,total,colours,rank') && a.winners.every((s) => a.totals[s] === a.winning_score) && a.winning_score === Math.max(...a.totals) && a.ranking.filter((r) => r.rank === 1).length === a.winners.length);
  check('record: tricks, trump tricks, rise sizes, lost cards and knock-offs', a.tricks === 40 && a.trump_tricks >= 0 && a.trump_tricks <= a.tricks && a.rise_sizes.length === 4 && a.rise_sizes.reduce((x, y) => x + y, 0) === a.tricks && a.lost_cards.length === 4 && a.knock_offs.length === 4);
  check('record: margin and tie flags are consistent', a.margin >= 0 && (!a.tied_on_total || a.margin === 0) && (!a.tiebreak_used || a.tied_on_total));
  check('record: seats hold kind and level; a name only for a typed human', a.seats[0].name === 'Jean' && a.seats[0].level === null && a.seats[1].type === 'bot' && a.seats[1].level === 'medium' && !('name' in a.seats[1]));
}

// ---------- the CSV and JSON ----------
{
  const header = csvColumnNames();
  check('csv: the header is the one the live game has always written', header.join() === CSV_HEADER, header.join());
  const csv = toCsv([g4.rec, g3.rec, g5.rec]);
  const rows = csv.trim().split('\n').map((l) => l.split(','));
  const col = (name) => header.indexOf(name);
  check('csv: values round-trip', rows[1][col('players')] === '4' && rows[1][col('seed')] === '5' && rows[1][col('seat1_type')] === 'human' && rows[1][col('seat1_name')] === 'Jean' && rows[1][col('seat2_type')] === 'medium' && rows[1][col('seat5_type')] === '' && Number(rows[1][col('winning_score')]) === g4.rec.winning_score && rows[1][col('tricks')] === '40');
  check('csv: a variant row carries its rule columns', rows[2][col('rules_code')] === 'line-2+leftover-minus1' && rows[2][col('rule_line_limit')] === '2' && rows[2][col('rule_leftover')] === 'minus1');
  check('csv: totals, hand scores, rise sizes, lost cards and knock-offs', rows[1][col('totals')] === g4.rec.totals.join(' ') && rows[1][col('hand_scores')] === g4.rec.hand_scores.map((h) => h.join(' ')).join('|') && rows[3][col('hand_scores')].split('|').length === 5
    && rows[1][col('rise_3')] === String(g4.rec.rise_sizes[3]) && rows[1][col('lost_cards')] === g4.rec.lost_cards.join(' ') && rows[1][col('knock_offs')] === g4.rec.knock_offs.join(' '));
  check('json: the game field is daruma-drama', JSON.parse(toJson({ games: [g4.rec] })).game === 'daruma-drama');
  check('filename: daruma-drama-stats-YYYY-MM-DD', exportFilename('csv', new Date(2026, 10, 1)) === 'daruma-drama-stats-2026-11-01.csv');
  const html = statsHtml({ games: [g4.rec, g3.rec, g5.rec] });
  check('stats screen: a typed name never appears', !html.includes('Jean'));
  check('stats screen: names every rules code, and the tiebreak sentence', ['Standard rules', 'line-2+leftover-minus1', 'tie-shared', game().stats.tiebreak.rule].every((t) => html.includes(t)) && !/NaN|undefined/.test(html));
}

// ---------- two players ----------
{
  const two = finished(22, [{ type: 'human', name: 'Alan' }, { type: 'hard' }]);
  const scaled = finished(23, [{ type: 'easy' }, { type: 'medium' }], { LINE_LIMIT: 'scaled' });
  const a = two.rec;
  check('2p record: 4 hands, 2 scores a hand, 2 seats, 40 tricks, 2 ranked rows', a.players === 2 && a.hands === 4 && a.hand_scores.length === 4 && a.hand_scores.every((h) => h.length === 2) && a.seats.length === 2 && a.tricks === 40 && a.ranking.length === 2 && a.totals.length === 2 && a.lost_cards.length === 2 && a.knock_offs.length === 2);
  const rows = toCsv([a]).trim().split('\n').map((l) => l.split(','));
  const col = (name) => csvColumnNames().indexOf(name);
  check('2p csv: players 2, two seat columns filled, the rest empty, 4 hand scores', rows[1][col('players')] === '2' && rows[1][col('seat2_type')] === 'hard' && rows[1][col('seat3_type')] === '' && rows[1][col('hand_scores')].split('|').length === 4 && rows[1].length === rows[0].length);
  check('2p record: std; the scaled line limit shows as line-scaled', a.rules_code === 'std' && scaled.rec.rules_code === 'line-scaled' && scaled.rec.rules.LINE_LIMIT === 'scaled');
  const sum = summarise([g3.rec, a, scaled.rec]);
  check('2p summary: a "2" bucket by player count (2 games x 4 hands x 2 seats), the 3-player bucket unharmed', Object.keys(sum.byPlayers).join() === '2,3' && sum.byPlayers[2].games === 2 && sum.byPlayers[2].seatDeals === 16 && sum.byPlayers[3].seatDeals === 9);
  check('2p stats screen: a "2 players" row and no NaN', statsHtml({ games: [g3.rec, a] }).includes('2 players') && !/NaN|undefined/.test(statsHtml({ games: [g3.rec, a] })));
}

// ---------- analytics ----------
{
  const calls = [];
  globalThis.window = { gtag: (...a) => calls.push(a), addEventListener() {} };
  analytics._reset();
  const info = { players: 2, seats: [{ type: 'human', name: 'Secret' }, { type: 'medium' }], names: ['Secret', 'Medium bot 2'], rulesCode: 'std' };
  const g = finished(24, info.seats);
  analytics.trackGameStart(info);
  for (const ev of g.events) {
    if (ev.type === 'trick-won') analytics.trackTrickEnd({ ...info, event: ev });
    if (ev.type === 'hand-ended') analytics.trackHandEnd({ ...info, event: ev, record: g.state.handLog[ev.handNo] });
    if (ev.type === 'game-over') analytics.trackGameEnd({ ...info, state: g.state, result: ev });
  }
  const gs = calls.find((c) => c[1] === 'game_start')[2];
  const he = calls.filter((c) => c[1] === 'hand_end').map((c) => c[2]);
  const ge = calls.find((c) => c[1] === 'game_end')[2];
  const m = g.state.measures;
  check('analytics: game_name is daruma-drama, and no parameter of the game\'s own beyond the shared names', gs.game_name === 'daruma-drama' && analytics.allowedParams().length === 16);
  check('analytics: four hand_end events numbered 1 to 4, each with its tricks', he.map((h) => h.hand_number).join() === '1,2,3,4' && he.every((h) => h.tricks === 10));
  check('analytics: game_end sends the trump share of tricks, hands 4 and tricks 40', ge.trump_trick_pct === Math.round((100 * m.trumpTricks) / m.tricks) && ge.trump_trick_pct >= 0 && ge.trump_trick_pct <= 100 && ge.hands === 4 && ge.tricks === 40, JSON.stringify(ge));
  check('analytics: a typed name is never sent', !JSON.stringify(calls).includes('Secret'));
  calls.length = 0;
  analytics._reset();
  analytics.trackGameStart({ players: 2, seats: [{ type: 'human', name: 'Secret' }, { type: 'medium' }], rulesCode: 'std' });
  analytics.trackGameStart({ players: 3, seats: [{ type: 'human' }, { type: 'human' }, { type: 'human' }], rulesCode: 'line-2' });
  const [one, none] = calls.filter((c) => c[1] === 'game_start').map((c) => c[2]);
  check('analytics: game_start says who is at the table, by kind', one.player_count === 2 && one.human_players === 1 && one.bot_players === 1 && one.bot_levels === 'medium' && one.rules_code === 'std');
  check('analytics: with no bots the levels read "none", and the rules code travels', none.bot_levels === 'none' && none.bot_players === 0 && none.rules_code === 'line-2');
  delete globalThis.window;
}

// ---------- the bug report's action log ----------
{
  const g = finished(9, [{ type: 'human' }, { type: 'easy' }, { type: 'medium' }]);
  const seatType = (s) => (g.seats[s] ? g.seats[s].type : null);
  const entries = new Map();
  for (const ev of g.events) if (!entries.has(ev.type)) entries.set(ev.type, bugReport.actionEntry(ev, seatType));
  const play = entries.get('card-played');
  const fall = entries.get('fall-chosen');
  const won = entries.get('trick-won');
  const end = entries.get('hand-ended');
  check('action log: a played card', Object.keys(play).join() === 'kind,handNo,trickNo,seat,seatType,card,auto' && play.kind === 'play' && typeof play.card === 'string');
  check('action log: a first fall records no card (it is still secret)', Object.keys(fall).join() === 'kind,handNo,seat,seatType,auto' && fall.kind === 'fall-chosen');
  check('action log: a trick and a hand end', Object.keys(won).join() === 'kind,handNo,trickNo,seat,seatType,card,bankSize' && won.kind === 'trick-won' && Object.keys(end).join() === 'kind,handNo,scores,totals' && end.kind === 'hand-ended');
  check('action log: nothing else is logged', ['game-started', 'hand-started', 'falls-revealed', 'game-over'].every((t) => entries.get(t) === null));
  _resetLogs();
  for (const ev of g.events) logActionEvent(ev, seatType);
  globalThis.window = { innerWidth: 800, innerHeight: 600, devicePixelRatio: 1 };
  globalThis.location = { href: 'http://x/?seed=9', origin: 'http://x', pathname: '/' };
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'test' }, configurable: true });
  const rep = buildReport({ ctl: g.ctl, screen: 'game' });
  check('bug report: the id starts daruma-, and the log holds the plays', /^daruma-\d{8}-\d{6}-[a-z0-9]+$/.test(rep.id) && rep.actionLog.some((e) => e.kind === 'play') && rep.actionLog.some((e) => e.kind === 'trick-won'), rep.id);
  const words = buildReport({ ctl: g.ctl, screen: 'game' }, { title: 'Stuck', happened: 'it hung', expected: 'it moves' });
  check('bug report: where and what (address, browser, window) and the player\'s words', words.environment.url === 'http://x/?seed=9' && words.environment.userAgent === 'test' && words.environment.viewport.width === 800 && words.environment.devicePixelRatio === 1
    && words.player.title === 'Stuck' && words.player.whatHappened === 'it hung' && words.player.whatIExpected === 'it moves');
  check('bug report: a finished game still gives diagnostics, with no section failed', words.game.phase === 'over' && words.diagnostics && words.diagnostics.legalCards.length === 0 && !JSON.stringify(words).includes('"error"'));
  delete globalThis.window; delete globalThis.location;
}

done();
