// stats-fields.js - pure helpers for a game's stats spec (src/game/stats.js) and for the kit's
// own stats store. It imports NOTHING, so a game's stats spec can import it without an import
// cycle. Part of the kit: never edited in a game.
//
// What is in here:
//   seatKind(seat)                 'human' or the bot level: the seat kind the stats are split by
//   resultFields(result, key)      the record fields ranking ... margin, from the engine's game result
//   RESULT_COLUMNS                 the seven CSV cells that go with resultFields()
//   scoresCell, joinCell, boolCell, ranksCell, winnersCell, csvCell   CSV cell helpers
//   RECORD_HEAD_KEYS, RECORD_TAIL_KEYS   the record keys the kit writes itself (a spec may not reuse them)
//   csvHeadColumns(), CSV_TAIL_COLUMNS   the CSV columns the kit writes itself (a spec may not reuse them)

/** 'human' or the bot level: the "seat kind" the stats are split by. */
export const seatKind = (s) => (s.type === 'human' ? 'human' : (s.level || 'bot'));

/**
 * The record fields from the engine's game result, in the order every game stores them:
 * ranking, winners, shared, tiebreak_used, tied_on_total, winning_score, margin.
 * `tiebreakKey` names the per-seat tiebreak figure carried by result.ranking[i] and kept in the
 * record's ranking entries ('last' in the demo; a game may rank by another tiebreak field).
 */
export function resultFields(res, tiebreakKey) {
  return {
    ranking: res.ranking.map((r) => ({ seat: r.seat, total: r.total, [tiebreakKey]: r[tiebreakKey], rank: r.rank })),
    winners: [...res.winners],
    shared: !!res.shared,
    tiebreak_used: !!res.tiebreakUsed,
    tied_on_total: res.tiedOnTotal.length > 1,
    winning_score: res.winningScore,
    margin: res.margin,
  };
}

// ---------- CSV cells ----------

/** One CSV cell: quoted when it holds a comma, a quote or a line break. */
export function csvCell(v) {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Per-deal score lists as one cell: seats joined by a space, deals joined by '|'. */
export const scoresCell = (lists) => (lists || []).map((h) => h.join(' ')).join('|');
/** A list as one cell, joined by a space ('' when it is not a list). */
export const joinCell = (a) => (Array.isArray(a) ? a.join(' ') : '');
/** 'yes' or 'no'. */
export const boolCell = (b) => (b ? 'yes' : 'no');
/** The rank of each seat, in seat order. */
export const ranksCell = (r) => [...(r.ranking || [])].sort((a, b) => a.seat - b.seat).map((x) => x.rank).join(' ');
/** The winning seats, 1-based (as on screen). */
export const winnersCell = (r) => r.winners.map((s) => s + 1).join(' ');

/** The seven cells that follow resultFields(), as CSV columns [name, (record) => cell]. */
export const RESULT_COLUMNS = [
  ['ranks', ranksCell],
  ['winner_seats', winnersCell],
  ['shared_win', (r) => boolCell(r.shared)],
  ['tiebreak_used', (r) => boolCell(r.tiebreak_used)],
  ['tied_on_total', (r) => boolCell(r.tied_on_total)],
  ['winning_score', (r) => r.winning_score],
  ['margin', (r) => r.margin],
];

// ---------- what the kit writes itself ----------

/** Record keys written before the game's fields (the order of the stored record). */
export const RECORD_HEAD_KEYS = ['v', 'id', 'date', 'players', 'seed', 'rules', 'rules_code', 'seats'];
/** Record keys written after the game's fields. */
export const RECORD_TAIL_KEYS = ['seconds'];

/**
 * The CSV columns before the game's own: date, id, seed, players, rules_code, one rule_<name> per
 * Playtest switch (lower case), then seatN_type and seatN_name for N = 1 to maxSeats.
 * @param {{name: string}[]} variants  the engine's VARIANTS rows ([] when the game has none)
 * @param {number} maxSeats
 */
export function csvHeadColumns(variants, maxSeats) {
  const seatCols = Array.from({ length: maxSeats }, (_, i) => i + 1).flatMap((n) => [`seat${n}_type`, `seat${n}_name`]);
  return ['date', 'id', 'seed', 'players', 'rules_code', ...(variants || []).map((v) => `rule_${v.name.toLowerCase()}`), ...seatCols];
}

/** The CSV columns after the game's own. */
export const CSV_TAIL_COLUMNS = ['duration_seconds'];
