// text.js - which sentence the page shows: the turn prompt, the status line, the hover hints and the tiebreak line. The
// words themselves are in src/game/words.js. Pure functions of data (no DOM), so they run in Node tests.
//
// `names` is the per-seat label array from the controller ('You', 'Jean', 'Easy bot 2' ...).
// A seat called "You" gets second-person verbs ("You led", "your trump").

import { cardColour } from '../engine/index.js';
import * as W from '../game/words.js';

export const { poss, colourList, trickSentence, winnerBanner, handEndText } = W;

/**
 * What the human should do now, as a sentence. `view` = the seat's view.
 */
export function turnPrompt(view) {
  if (view.phase === 'fall') return W.prompt.firstFall;
  const t = view.trick;
  if (!t) return W.prompt.lead;
  const led = view.hand.filter((c) => cardColour(c) === t.ledColour);
  if (led.length === 1 && view.hand.length > 1) return W.prompt.onlyOfColour(t.ledColour, led[0]);
  if (view.hand.length === 1) return W.prompt.lastCard(t.ledColour, view.hand[0]);
  if (led.length) return W.prompt.mustFollow(t.ledColour);
  const trump = view.trumps[view.seat];
  if (trump === t.ledColour) return W.prompt.trumpIsLed(t.ledColour, trump);
  if (trump) return W.prompt.mayTrump(t.ledColour, trump);
  return W.prompt.noTrump(t.ledColour);
}

/** The sentence for the status line when a bot or another human is to act. */
export function waitingText(board, names, seatTypes) {
  if (board.phase === 'over') return W.waiting.over;
  if (board.toAct === null) return '';
  const who = names[board.toAct];
  if (board.phase === 'fall') return W.waiting.choosing(who);
  return W.waiting.turn(who, !!(seatTypes && seatTypes[board.toAct] !== 'human'));
}

/** Hover / tap hint for a card the human may play, from previewCard(). */
export function previewText(pv, names) {
  if (!pv) return '';
  const card = pv.card;
  if (pv.kind === 'fall') return W.hint.firstFall(card, cardColour(card));
  if (pv.kind === 'lead') return W.hint.lead(card, cardColour(card));
  const trumpNote = pv.trump ? W.hint.trumpNote(card) : '';
  if (pv.wins) {
    const bank = W.hint.bank(pv.bankSize, pv.bonus);
    if (pv.final) return `${W.hint.winsFinal(card, bank)}${trumpNote}`;
    return `${W.hint.winsSoFar(card, pv.remaining, bank)}${trumpNote}`;
  }
  const w = names[pv.winnerSeat];
  const fall = pv.lineNote ? ` ${pv.lineNote}` : '';
  if (pv.final) return `${W.hint.loses(card, w, pv.winnerCard)}${fall}`;
  return `${W.hint.behind(card, w, pv.winnerCard, pv.remaining)}${fall}`;
}

/** "Your line is full: Red 3 would be knocked off ..." for a losing card, or ''. */
export function lineNote(lines, seat, limit) {
  const line = lines[seat];
  return line.length >= limit ? W.hint.knocksOff(line[0]) : '';
}

/** Players who share a total, grouped: [[seat, seat], ...] only groups of two or more. */
export function tiedGroups(result) {
  const byTotal = new Map();
  for (const r of result.ranking) {
    if (!byTotal.has(r.total)) byTotal.set(r.total, []);
    byTotal.get(r.total).push(r.seat);
  }
  return [...byTotal.values()].filter((g) => g.length > 1);
}

/**
 * The tiebreak explanation for the end screen. It names only players who were tied on total
 * (R11.5), or returns '' when nobody was tied at the top.
 */
export function tiebreakText(result, names) {
  const tied = result.tiedOnTotal;
  if (tied.length < 2) return '';
  const label = (s) => names[s];
  const join = (seats) => W.tiebreak.join(seats.map(label));
  const head = W.tiebreak.head(join(tied), result.winningScore);
  const colours = result.tiebreak === 'colours';
  const counts = colours
    ? W.tiebreak.colours(tied.map((s) => `${label(s)} ${result.colourCounts[s]}`).join(', '))
    : W.tiebreak.leftover(tied.map((s) => `${label(s)} ${result.leftCounts[s]}`).join(', '));
  if (result.shared && !result.tiebreakUsed) {
    // The shared-win rule, or a tiebreak that could not split anyone.
    return result.tiebreak === 'shared' ? `${head} ${W.tiebreak.shared}` : `${head} ${counts} ${W.tiebreak.stillShared}`;
  }
  if (result.tiebreakUsed) {
    const w = result.winners;
    const rule = colours ? W.tiebreak.ruleColours : W.tiebreak.ruleLeftover;
    return W.tiebreak.decided(head, rule, counts, join(w), w.map(label));
  }
  return head;
}
