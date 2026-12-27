// stats-view.js - the stats screen markup (a dialog body) and the download helper. Pure string builders
// except download(), which needs the DOM. Numbers always come with their counts so a small sample is
// obvious. Kit file: never edited in a game.
//
// The kit writes the lead, the filter, the five common tables, the ties paragraph, the by-rules table
// and the footer note. The game supplies, through game().stats:
//   lead(s, h)      the sentence after "N games played."         (default: average score per deal and margin)
//   columns         { kind?, seat?, players?, rules? }: each the WHOLE column list of that table,
//                   [label, (row, h, key) => html][]; `key` is the seat kind, the 1-based seat position,
//                   the player count or the rules code. The first column is written as <th scope="row">.
//                   The kit puts the small-sample note on the last cell of each row, unless a cell of
//                   that row already carries one (a game that wants it elsewhere writes h.small() itself).
//   section         { title, html(s, h) }: the game's own section, after "Scores by player count"
//   tiebreak        { rule, decided? }: the sentence and the label under "Ties and the tiebreak"
//   rulesNote       a sentence added under "By rules"
// `s` is summarise()'s result (see stats-store.js); `s.all` is the bucket of the games on show. `h` is
// helpers(): { pct, num, per, ratio, plural, small, table, esc, codeLabel, kindLabel }.
//
// Kit 2.2: a game with one seat (identity.maxSeats 1) has no win rates, no player counts and no ties: the screen is the lead,
// the filter, the game's own section, and "By rules" (rules, games, average score) only when the game has Playtest rules or
// games under two rules codes are stored.
//
// Common section titles (asserted by the kit tests and the browser suites): "Win rate by seat type",
// "Human against each bot level", "Win rate by seat position", "Scores by player count", "Ties and the
// tiebreak", "By rules".
//
// Nothing in this file reads game() at module load.

import { game } from './adapter.js';
import { summarise, KINDS, MAX_GAMES } from './stats-store.js';
import { esc } from './assets.js';

const KIND_LABELS = { human: 'Human', easy: 'Easy bot', medium: 'Medium bot', hard: 'Hard bot' };
/** The seat kind in words: the game's ui.typeLabel when it has one (kit 2.1.2), else the kit's. */
const kindWords = (k) => {
  const { ui } = game();
  if (typeof ui.typeLabel === 'function') {
    try { const own = ui.typeLabel(k); if (typeof own === 'string' && own) return own; } catch { /* the kit's own words */ }
  }
  return KIND_LABELS[k];
};
const LEVEL_LABEL = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };

const pct = (n, d) => (d ? `${Math.round((100 * n) / d)}%` : '-');
/** A number to one decimal place, '-' when there is none, and never "-0.0" (GF9). */
const num = (x, dp = 1) => (x === null || x === undefined || Number.isNaN(x) ? '-' : x.toFixed(dp).replace(/^-(0(\.0+)?)$/, '$1'));
const per = (n, d, dp = 1) => (d ? num(n / d, dp) : '-');
const ratio = (a, b) => (b ? a / b : null);
const small = (n) => (n < 10 ? ' <span class="st__small" title="Fewer than 10 games: treat with care">(small sample)</span>' : '');
const codeLabel = (c) => (c === 'std' ? 'Standard rules' : c);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function table(head, rows) {
  return `<div class="st__scroll"><table class="st__table"><thead><tr>${head.map((h) => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}

/** The helpers a game's columns, lead and section receive as `h`. */
export function helpers() {
  return { pct, num, per, ratio, plural, small, table, esc, codeLabel, kindLabel: kindWords };
}

function filterHtml(s) {
  if (s.codes.length < 2) return '';
  const opts = [`<option value="all"${s.filter === 'all' ? ' selected' : ''}>All games (${s.allTotal})</option>`]
    .concat(s.codes.map((c) => `<option value="${esc(c.code)}"${s.filter === c.code ? ' selected' : ''}>${esc(codeLabel(c.code))} (${c.games})</option>`));
  return `<label class="st__filter">Show rules <select data-action="stats-filter" aria-label="Show games played under these rules">${opts.join('')}</select></label>`;
}

/** One table row: first cell a row header, the small-sample note on the last cell (see the header). */
function rowHtml(cols, row, key, h, smallN) {
  const cells = cols.map((c) => String(c[1](row, h, key)));
  const note = small(smallN);
  if (note && !cells.some((c) => c.includes('st__small'))) cells[cells.length - 1] += note;
  return `<tr><th scope="row">${cells[0]}</th>${cells.slice(1).map((c) => `<td>${c}</td>`).join('')}</tr>`;
}

/** The kit's own column lists, worded with the game's word for a deal. */
function defaultColumns(word) {
  return {
    kind: [['Seat type', (t, h, k) => kindWords(k)], ['Seats played', (t) => t.seats], ['Wins', (t) => t.wins], ['Win rate', (t, h) => pct(t.wins, t.seats)]],
    seat: [['Position', (t, h, k) => `Seat ${k}`], ['Games', (t) => t.seats], ['Wins', (t) => t.wins], ['Win rate', (t, h) => pct(t.wins, t.seats)]],
    players: [['Players', (p) => `${p.n} players`], ['Games', (p) => p.games], [`Avg score per ${word}`, (p, h) => per(p.scoreSum, p.seatDeals)],
      ['Avg margin', (p, h) => per(p.marginSum, p.games)], ['Avg winning score', (p, h) => per(p.winSum, p.games)]],
    rules: [['Rules', (r, h) => esc(codeLabel(r.code))], ['Games', (r) => r.games], [`Avg score per ${word}`, (r, h) => per(r.scoreSum, r.seatDeals)],
      ['Avg margin', (r, h) => per(r.marginSum, r.games)], ['Level on top', (r) => pct(r.tied, r.games)], ['Tiebreak decided', (r) => pct(r.tiebreak, r.games)],
      ['Shared win', (r) => pct(r.shared, r.games)]],
  };
}

/** The whole stats dialog body. `data` is the store's { games }; `filter` is 'all' or a rules_code. */
export function statsHtml(data, filter = 'all') {
  const { deal, stats } = game();
  const games = data && Array.isArray(data.games) ? data.games : [];
  let s = summarise(games, filter);
  if (!s.allTotal) {
    return '<div class="st"><p class="st__empty">No games recorded yet. Finish a game and your results will appear here. They are kept in this browser only.</p></div>';
  }
  if (filter !== 'all' && !s.codes.some((c) => c.code === filter)) s = summarise(games, 'all');

  const h = helpers();
  const cols = { ...defaultColumns(deal.word), ...stats.columns };
  if (game().identity.maxSeats === 1) return soloHtml(s, h, stats.columns && stats.columns.rules ? cols.rules : cols.rules.slice(0, 3));

  const kindRows = KINDS.filter((k) => s.byKind[k].seats).map((k) => rowHtml(cols.kind, s.byKind[k], k, h, s.byKind[k].seats));
  const vsRows = Object.entries(s.humanVs).filter(([, v]) => v.games).map(([level, v]) =>
    `<tr><th scope="row">Human v ${LEVEL_LABEL[level]} bot</th><td>${v.games}</td><td>${pct(v.humanWins, v.humanSeats)}</td><td>${pct(v.botWins, v.botSeats)}${small(v.games)}</td></tr>`);
  const posRows = s.bySeat.map((t, i) => (t.seats ? rowHtml(cols.seat, t, i + 1, h, t.seats) : ''));
  const playerRows = Object.keys(s.byPlayers).sort().map((n) => rowHtml(cols.players, s.byPlayers[n], n, h, s.byPlayers[n].games));
  const ruleRows = s.byRules.map((r) => rowHtml(cols.rules, r, r.code, h, r.games));
  const t = s.ties;
  const lead = stats.lead
    ? stats.lead(s, h)
    : `Average score per ${deal.word} <b>${num(s.avgScorePerDeal)}</b>, average winning margin <b>${num(s.avgMargin)}</b>.`;
  const own = stats.section ? `\n    <h3>${stats.section.title}</h3>\n    ${stats.section.html(s, h)}` : '';
  const decided = stats.tiebreak.decided || 'Tiebreak decided it';

  return `<div class="st">
    <p class="st__lead"><b>${s.total}</b> game${s.total === 1 ? '' : 's'} played${s.filter === 'all' ? '' : ` under ${esc(codeLabel(s.filter))}`}. ${lead}${small(s.total)}</p>
    ${filterHtml(s)}
    <h3>Win rate by seat type</h3>
    <p class="st__muted">A seat wins when it is a winner, so a shared win counts for each winner. With N players a fair share is 1 in N.</p>
    ${table(cols.kind.map((c) => c[0]), kindRows)}
    ${vsRows.length ? `<h3>Human against each bot level</h3><p class="st__muted">Games with at least one human and at least one bot of that level. Win rate is per seat.</p>${table(['Matchup', 'Games', 'Human win rate', 'Bot win rate'], vsRows)}` : ''}
    <h3>Win rate by seat position</h3>
    ${table(cols.seat.map((c) => c[0]), posRows)}
    <h3>Scores by player count</h3>
    ${table(cols.players.map((c) => c[0]), playerRows)}${own}
    <h3>Ties and the tiebreak</h3>
    <p class="st__muted">${stats.tiebreak.rule}</p>
    <p>Level on the top total: <b>${t.tied}</b> of ${t.games} (${pct(t.tied, t.games)}). ${decided}: <b>${t.tiebreak}</b> (${pct(t.tiebreak, t.games)}). Win shared: <b>${t.shared}</b> (${pct(t.shared, t.games)}).${small(t.games)}</p>
    <h3>By rules</h3>
    <p class="st__muted">Every game, split by the rules it was played under, to compare variants.${stats.rulesNote ? ` ${stats.rulesNote}` : ''}</p>
    ${table(cols.rules.map((c) => c[0]), ruleRows)}
    <p class="st__muted">Stored in this browser only (last ${MAX_GAMES} games). Nothing here is sent anywhere.</p>
  </div>`;
}

/** kit 2.2: the stats screen of a game with one seat (see the header). `ruleCols` is the "By rules" column list. */
function soloHtml(s, h, ruleCols) {
  const { deal, stats, engine } = game();
  const lead = stats.lead ? stats.lead(s, h) : `Average score per ${deal.word} <b>${num(s.avgScorePerDeal)}</b>.`;
  const own = stats.section ? `\n    <h3>${stats.section.title}</h3>\n    ${stats.section.html(s, h)}` : '';
  const rules = engine.VARIANTS.length || s.byRules.length > 1
    ? `\n    <h3>By rules</h3>
    <p class="st__muted">Every game, split by the rules it was played under, to compare variants.${stats.rulesNote ? ` ${stats.rulesNote}` : ''}</p>
    ${table(ruleCols.map((c) => c[0]), s.byRules.map((r) => rowHtml(ruleCols, r, r.code, h, r.games)))}`
    : '';
  return `<div class="st">
    <p class="st__lead"><b>${s.total}</b> game${s.total === 1 ? '' : 's'} played${s.filter === 'all' ? '' : ` under ${esc(codeLabel(s.filter))}`}. ${lead}${small(s.total)}</p>
    ${filterHtml(s)}${own}${rules}
    <p class="st__muted">Stored in this browser only (last ${MAX_GAMES} games). Nothing here is sent anywhere.</p>
  </div>`;
}

export function statsButtonsHtml(hasData) {
  const dis = hasData ? '' : ' disabled title="No games recorded yet"'; // a disabled control says why
  return `<button type="button" class="btn btn--small" data-action="export-csv"${dis}>Export CSV</button>`
    + `<button type="button" class="btn btn--small" data-action="export-json"${dis}>Export JSON</button>`
    + `<button type="button" class="btn btn--small" data-action="clear-stats"${dis}>Clear</button>`;
}

/** Blob + <a download>. Returns true if the click was issued. Never throws. */
export function download(filename, text, mime) {
  try {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return true;
  } catch {
    return false;
  }
}
