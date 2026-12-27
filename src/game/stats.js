// stats.js - this game's stats spec (the port's `stats`): the stored record's own fields, the CSV columns and the
// sentence under "Ties and the tiebreak". The kit writes the record's head (v, id, date, players, seed, rules,
// rules_code, seats) and tail (seconds), the seat columns, the common tables, the store and the exports.
//
// The record's key order and the CSV header are the ones the live game has always written: a changed one would split
// every player's saved results.

import { resultFields, RESULT_COLUMNS, scoresCell, joinCell } from '../kit/stats-fields.js';
import { STATS_TIEBREAK_RULE } from './words.js';

const riseCell = (k) => (r) => (r.rise_sizes || [])[k];

export const stats = {
  keys: { scores: 'hand_scores', deals: 'hands' },

  recordFields(state, result) {
    const m = state.measures;
    return {
      hand_scores: state.handLog.map((h) => [...h.scores]),
      totals: [...result.totals],
      ...resultFields(result, 'colours'),
      hands: state.handLog.length,
      tricks: m.tricks,
      trump_tricks: m.trumpTricks,
      rise_sizes: [...m.riseSizes],
      lost_cards: [...m.leftover],
      knock_offs: [...m.knockOffs],
    };
  },

  csvColumns: [
    ['hands', (r) => r.hands],
    ['hand_scores', (r) => scoresCell(r.hand_scores)],
    ['totals', (r) => joinCell(r.totals)],
    ...RESULT_COLUMNS,
    ['tricks', (r) => r.tricks],
    ['trump_tricks', (r) => r.trump_tricks],
    ['rise_0', riseCell(0)],
    ['rise_1', riseCell(1)],
    ['rise_2', riseCell(2)],
    ['rise_3', riseCell(3)],
    ['lost_cards', (r) => joinCell(r.lost_cards)],
    ['knock_offs', (r) => joinCell(r.knock_offs)],
  ],

  tiebreak: { rule: STATS_TIEBREAK_RULE },
};
