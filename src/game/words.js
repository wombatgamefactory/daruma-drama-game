// words.js - the words of this game's theme: every word the player reads that belongs to Daruma Drama (its name, the suit
// names, fall / rise / knocked off / score pile and so on) comes from this file. The code around it (src/ui/) decides WHICH
// sentence to show; what it says is written here. Words any card game would use (Total, Dealer, Your turn) stay where they
// are drawn.
//
// Not here, on purpose:
//   * the sentences of the rules engine (src/engine/: the log lines, why a card may not be played, the Playtest switches),
//     which are part of the engine;
//   * the static page (index.html), the README and the art files;
//   * the five stored names, which are literals in src/game/port.js.
//
// Pure: strings and functions of data, no DOM, so it runs in Node and in the bot Worker.

// The suit names and card names are the engine's: one source, read through here.
import { COLOUR_NAMES, cardName, listCardNames } from '../engine/index.js';

export { COLOUR_NAMES, cardName, listCardNames };

// ---------- the game ----------

export const GAME_NAME = 'Daruma Drama';
export const GAME_SLUG = 'daruma-drama';
export const PUBLISH_URL = 'https://www.wombatgamefactory.com/daruma-drama-game/';
export const RULEBOOK_URL = 'rules/daruma-drama-rule-book-v10.pdf';
export const FOOTER = '© 2026 Dean Morris. All rights reserved. · Rule book v10 \u00b7 Prototype art';
/** The tag line: the setup page's hook (the first line under the title art) and the top of the final result. */
export const TAGLINE = 'Losing earns you a trump of your own.';
export const SUB_LINE = 'Every card you lose with lies knocked over in front of you, and the oldest is your trump. Win a trick to bank the whole line.';
export const HERO_ALT = 'Daruma Drama: a red Daruma stands among five toppled dolls on blue waves.';
/** The at-a-glance strip: players, time, age. */
export const AT_A_GLANCE = { players: '2-5', minutes: '30-40', ages: '10+' };

// ---------- small grammar ----------

export const isYou = (name) => name === 'You';
/** 'Charles' -> "Charles's", 'You' -> 'your'. */
export const poss = (name) => (isYou(name) ? 'your' : `${name}'s`);
/** Third-person verb to the form that agrees with the name ('wins' -> 'win' for You). */
export const verb = (name, third, second) => (isYou(name) ? (second || third.replace(/s$/, '')) : third);
export const plural = (k, one, many) => `${k} ${k === 1 ? one : many}`;
const colourName = (c) => COLOUR_NAMES[c];

/** "Red", "Red and Gold", "Red, Gold and Blue"; 'no colours' for none. */
export function colourList(colours) {
  const names = colours.map(colourName);
  if (names.length <= 1) return names.join('') || 'no colours';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

// ---------- the seats and their fall lines ----------

export const lines = {
  trumpTag: (colour) => `Trump: ${colourName(colour)}`,
  facedown: 'First fall chosen, face down',
  choosing: 'Choosing a first fall',
  none: 'No fallen cards',
  label: (cards, trump) => `Fall line, oldest first: ${cards.map(cardName).join(', ')}. Trump ${colourName(trump)}. Banks ${cards.length} if it wins.`,
  emptyLabel: 'Fall line is empty. No trump.',
};

export const seat = {
  trumpTitle: (name, colour) => `${poss(name)} personal trump is ${colourName(colour)}: the colour of the leftmost card in the line`,
  noTrumpFirstFall: 'Trumps are set once the first falls are turned over',
  noTrump: (name) => `${name} ${isYou(name) ? 'have' : 'has'} no fallen cards, so no trump`,
  bankLabel: 'Bank if win',
  bankTitle: (name, bank, bonus) => `${name} would bank ${plural(bank, 'card', 'cards')} by winning a trick now: the whole line rises into the score pile${bonus ? `, plus a full-line bonus of ${bonus}` : ''}`,
  pileTitle: (thisHandOnly) => `Score pile: cards banked ${thisHandOnly ? 'this hand' : 'so far'} (full-line bonuses are in the total)`,
  pileWords: 'in pile',
};

// ---------- the status line and the centre of the table ----------

export const table = {
  firstFall: 'first fall',
  firstFallTitle: 'First fall',
  firstFallMessage: 'Everyone lays one card face down. They are turned over together.',
  chosenList: 'Who has chosen',
  led: (colour) => `${colourName(colour)} led`,
  marks: { led: 'led', trump: 'trump', wins: 'wins' },
  nextLead: (name) => `${name} ${verb(name, 'leads')} the next trick.`,
  discardCount: (n) => `Discard pile: ${n}`,
  discardNote: (n) => `Winning cards, knocked-off cards and cards lost on the lines this hand (${n}). Everyone saw them, so you may look.`,
  discardNone: 'Nothing has been discarded yet.',
};

// ---------- the hand ----------

export const hand = {
  waitTitle: (card) => `${cardName(card)}: wait for your turn`,
  playTitle: (card, firstFall) => `${firstFall ? 'Lay down' : 'Play'} ${cardName(card)}`,
  wouldWin: ' (would win the trick as it stands)',
  wouldNot: ' (would not win)',
  group: 'Your hand, sorted by colour',
  sorted: 'sorted by colour',
  chooseFirstFall: (who) => `${who}: choose your first fall`,
  hidden: 'Hands are hidden',
  legendFollow: (win, lose) => `${win} would win the trick as it stands ${lose} would not. Dimmed cards cannot be played: hover or tap one to see why.`,
  legendLead: 'You lead: any card may be played. Dimmed cards cannot be played.',
};

// ---------- the score pad, the end of a hand, the end of the game ----------

export const pad = {
  leftOnLine: 'Left on line',
  leftTitle: 'Cards left on the line at the ends of hands: fewest wins a tie',
};

export const handEnd = {
  title: (no, of) => `Hand ${no}${of ? ` of ${of}` : ''} is over`,
  lead: (bonus, leftCounts) => `Each player scores the cards they banked this hand${bonus ? `, plus ${bonus} for each rise from a full line` : ''}. Cards still lying in a fall line are lost${leftCounts ? ' and count against you in a tie' : ''}.`,
  columns: ['Player', 'Scored', 'Lost on the line', 'Total'],
  bonus: (n) => `(incl. +${n} bonus)`,
  penalty: (n) => `(${n} off for the line)`,
  none: 'none',
};

export const gameEnd = {
  coloursTitle: 'Colours banked over the game',
  colourCount: (n) => `${n} colour${n === 1 ? '' : 's'}`,
  leftCount: (n) => `${n} left on line`,
};

/** One-line summary of a hand for the log. */
export function handEndText(ev, names) {
  const scores = ev.scores.map((x, s) => `${names[s]} ${x}`).join(', ');
  return `Hand ${ev.handNo + 1} scores: ${scores}.`;
}

/**
 * One plain-English line for a finished trick, e.g.
 * "Jean led Blue 7; Alan trumped with Gold 4 (Gold is Alan's trump) and wins, banking 3; Loretta followed with Blue 2."
 * @param {{ledColour:string, plays:{seat:number, card:string, trump:boolean}[]}} trick
 * @param {object} ev  the trick-won event
 */
export function trickSentence(trick, ev, names) {
  const led = trick.ledColour;
  const colourOf = (card) => card.slice(0, card.indexOf('-'));
  const parts = trick.plays.map((p, i) => {
    const who = names[p.seat];
    const win = p.seat === ev.winner;
    let clause;
    if (i === 0) clause = `${who} ${verb(who, 'led')} ${cardName(p.card)}`;
    else if (p.trump) clause = `${who} ${verb(who, 'trumped')} with ${cardName(p.card)} (${colourName(colourOf(p.card))} is ${poss(who)} trump)`;
    else if (colourOf(p.card) === led) clause = `${who} ${verb(who, 'followed')} with ${cardName(p.card)}`;
    else clause = `${who} had no ${colourName(led)} and ${verb(who, 'threw')} ${cardName(p.card)}`;
    if (win) clause += ` and ${verb(who, 'wins')}, ${ev.bankSize ? `banking ${ev.bankSize}${ev.bonus ? ` +${ev.bonus} bonus` : ''}` : 'banking nothing'}`;
    return clause;
  });
  let s = `${parts.join('; ')}.`;
  if (ev.tie) s += ' Equal trumps: the tie rule decided it.';
  if (ev.knocked.length) s += ` Knocked off: ${ev.knocked.map((k) => `${poss(names[k.seat])} ${cardName(k.card)}`).join(', ')}.`;
  return s;
}

/** The short banner under the trick: "Alan wins with Gold 4 and banks 3". */
export function winnerBanner(banner, names) {
  const who = names[banner.winner];
  const bank = banner.bankSize ? `${banner.bankSize}${banner.bonus ? ` +${banner.bonus} bonus` : ''}` : 'nothing';
  const how = banner.byTrump ? ` (${colourName(banner.trumpColour)} trump)` : '';
  return `${who} ${verb(who, 'wins')} with ${cardName(banner.card)}${how} and ${verb(who, 'banks')} ${bank}`;
}

// ---------- the prompt and the status line ----------

export const prompt = {
  firstFall: 'Choose a card to lay down as your first fall. Everyone chooses in secret; the cards are turned over together. Its colour is your trump until you rise.',
  lead: 'You lead. Play any card: its colour is the colour led.',
  onlyOfColour: (led, card) => `${colourName(led)} was led. ${cardName(card)} is your only ${colourName(led)} card, so it is the only card you can play.`,
  lastCard: (led, card) => `${colourName(led)} was led. ${cardName(card)} is your last card, so you play it.`,
  mustFollow: (led) => `${colourName(led)} was led. You hold ${colourName(led)}, so you must follow it.`,
  trumpIsLed: (led, trump) => `${colourName(led)} was led and you have none. Play anything; your trump is also ${colourName(trump)}, so you cannot trump this trick.`,
  mayTrump: (led, trump) => `${colourName(led)} was led and you have none. Play anything; ${colourName(trump)} is your trump, so a ${colourName(trump)} card can win.`,
  noTrump: (led) => `${colourName(led)} was led and you have none. Play anything; you have no trump, so you cannot win this trick.`,
};

export const waiting = {
  over: 'Game over.',
  choosing: (who) => `${who} ${isYou(who) ? 'are' : 'is'} choosing a first fall.`,
  turn: (who, bot) => `${who} ${isYou(who) ? 'are' : 'is'} ${bot ? 'thinking' : 'to play'}.`,
};

// ---------- hover / tap hints ----------

export const hint = {
  firstFall: (card, colour) => `${cardName(card)} would be your first fall: ${colourName(colour)} becomes your trump.`,
  lead: (card, colour) => `${cardName(card)}: you would lead ${colourName(colour)}. Everyone else must follow it if they can.`,
  trumpNote: (card) => ` ${cardName(card)} is your trump, so it counts above the led colour.`,
  bank: (size, bonus) => (size ? `bank ${size} card${size === 1 ? '' : 's'}${bonus ? ` and a full-line bonus of ${bonus}` : ''}` : 'bank nothing (your line is empty)'),
  winsFinal: (card, bank) => `${cardName(card)} wins the trick, and you ${bank}.`,
  winsSoFar: (card, remaining, bank) => `${cardName(card)} would win the trick as it stands; ${remaining} still to play. If it holds you ${bank}.`,
  loses: (card, winner, winnerCard) => `${cardName(card)} loses: ${winner} ${verb(winner, 'wins')} with ${cardName(winnerCard)}.`,
  behind: (card, winner, winnerCard, remaining) => `${cardName(card)} would not win as it stands (${winner} ${isYou(winner) ? 'are' : 'is'} ahead with ${cardName(winnerCard)}; ${remaining} still to play).`,
  knocksOff: (card) => `Your line is full, so ${cardName(card)} would be knocked off.`,
};

// ---------- the tiebreak ----------

export const tiebreak = {
  join: (items) => (items.length === 1 ? items[0] : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`),
  head: (who, score) => `${who} tied on ${score}.`,
  colours: (list) => `Colours banked over the game: ${list}.`,
  leftover: (list) => `Cards left on the line at the ends of hands: ${list}.`,
  shared: 'The win is shared.',
  stillShared: 'Still level, so the win is shared.',
  ruleColours: 'most different colours in their score piles',
  ruleLeftover: 'fewest cards left on the line',
  decided: (head, rule, counts, who, winners) => `${head} Tiebreak: ${rule}. ${counts} ${who} ${winners.length > 1 ? 'share the win' : (isYou(winners[0]) ? 'win' : 'wins')}.`,
};

/** The stats screen's sentence under "Ties and the tiebreak". */
export const STATS_TIEBREAK_RULE = 'Level on the top total, the player who left the fewest cards on their line at the ends of hands wins; still level, the win is shared.';

// ---------- How to play (on the setup page and in the dialog) ----------

/**
 * @param {string} colourItems  one <li> per suit, drawn by the page (glyph and name)
 * @param {string} rulebookUrl
 */
export function howToPlayHtml(colourItems, rulebookUrl) {
  return `<div class="how">
    <p class="how__lead">Losing is how you build. Every trick you lose adds a fallen card to your line; winning lets you rise and bank that whole line as points. The art is choosing when to stand up.</p>
    <ol class="how__steps">
      <li><h3>First fall</h3><p>Everyone gets 11 cards (9 with five players). All at once, each player secretly picks one card and lays it face up on its side in front of them. That is your <b>fall line</b>. The colour of its <b>leftmost card</b> is your own <b>personal trump</b>.</p>
        <ul class="how__colours" aria-label="The five colours">${colourItems}</ul></li>
      <li><h3>Lead and follow</h3><p>The player left of the dealer leads any card. Everyone else plays in turn and <b>must follow the colour led</b> if they can. If they cannot, they may play any card.</p></li>
      <li><h3>Win</h3><p>The highest card of the colour led wins, unless someone <b>trumps</b>. You trump only when you cannot follow and you play a card of your trump colour. The highest trump wins; two trumps of the same number go to the one played first.</p></li>
      <li><h3>Fall and rise</h3><p>Every <b>loser's</b> card falls onto the right-hand end of their line. A line holds three cards: a fourth knocks the leftmost off, and your trump changes. The <b>winner banks their whole line</b> into their score pile, the winning card is discarded, and they lead next with an empty line and no trump. <b>Rise from a full line of three and score 2 bonus points.</b></p></li>
      <li><h3>Scoring</h3><p>A hand lasts until the cards run out (10 tricks, or 8 with five players). Cards still lying in a line are lost. You score the cards you banked, plus your full-line bonuses. Everybody deals once (twice each with two players), so a game is 3 to 5 hands.</p></li>
      <li><h3>Winning</h3><p>The highest total wins. If players tie, the one who left the fewest cards on their line at the ends of hands wins; if that is also tied, the win is shared.</p></li>
    </ol>
    <p class="how__link"><a href="${rulebookUrl}" target="_blank" rel="noopener" data-action="rulebook">Read the full rule book (PDF)</a></p>
  </div>`;
}
