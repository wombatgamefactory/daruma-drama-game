// overlays.js - the markup the kit owns on the game screen: the top bar, the Playtest rules flag, the pass-and-play
// cover, the deal-end frame, the game-end frame and the end bar. Kit file: never edited in a game.
//
// Pure string builders: no DOM, no state. The kit owns each frame; the game fills the parts that are its own
// through the port:
//   ui.dealEndPanel(vm, modal)   -> { kicker, title, html, last, button? } (or null: no frame) the body of the deal-end frame
//   ui.rankTotalHtml(vm, entry)  -> html inside .rank__total ('' leaves the span out: a one-deal game whose score pad already
//                                   says the result need not say it twice; kit 2.1.2)
//   ui.scorePadHtml(vm)          -> html of the score pad on the game-end frame (optional)
//   ui.tiebreakText(result, names) -> the #tiebreak line ('' hides it)
//   ui.avatarHtml(seat, cls)     -> a seat's avatar in the cover and the ranking (optional)
//   ui.rulesText(rules)          -> words for the non-standard rules (optional; the rules code is used without it)
//   ui.typeLabel(type)           -> the words on a seat-type badge: 'Human', or a bot level's ('Easy bot'); optional, kit 2.1.2
//   ui.gameEndText(vm)           -> { kicker?, headline?, line?, won? } for the game-end frame and the end bar; optional, kit 2.2
//   identity.name, identity.rulebookUrl, deal.word, and the end of the game on vm.state.result.
//
// Kit 2.2: a solo game (identity.maxSeats 1) has no ranking list and no tiebreak line on the game-end frame, and its result
// may have no winner. `next` (ui.nextGame's answer, asked once by app.js) gives the words on the "Play again" button.
//
// `vm` is the view-model: { state, names, types, canContinue? ... }. Everything the kit needs from the game it
// reads through adapter.js, inside the functions: nothing here reads the game at module load.

import { game } from './adapter.js';
import { esc } from './assets.js';

const youName = (n) => n === 'You';
const cap = (s) => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;

/** 'human' -> 'Human'; a bot level -> 'Easy bot'; the game's ui.typeLabel(type), when it has one, decides instead (kit 2.1.2). */
export function typeLabel(type) {
  const { ui } = game();
  if (typeof ui.typeLabel === 'function') {
    try { const own = ui.typeLabel(type); if (typeof own === 'string' && own) return own; } catch { /* the kit's own words below */ }
  }
  if (type === 'human') return 'Human';
  return `${cap(type)} bot`;
}

const badge = (type) => `<span class="badge badge--${type === 'human' ? 'human' : 'bot'}">${esc(typeLabel(type))}</span>`;

/** The words for the Playtest rules in force: the game's own sentence, else the rules code. Ends with a full stop. */
function rulesWords(state) {
  const { ui } = game();
  const text = typeof ui.rulesText === 'function' ? ui.rulesText(state.rules) : '';
  return text || `${state.rulesCode}.`;
}

/** The bar above the game: Setup, the name, Speed, How to play, and the rule book link when the game has one. */
export function topbarHtml({ speedLabel = 'Normal' } = {}) {
  const { identity } = game();
  const book = identity.rulebookUrl
    ? `<a class="linkbtn" href="${esc(identity.rulebookUrl)}" target="_blank" rel="noopener" data-action="rulebook">Rule book</a>`
    : '';
  return `<div class="topbar"><button type="button" class="linkbtn" data-action="quit">&larr; Setup</button>
    <span class="topbar__title">${esc(identity.name)}</span>
    <span class="topbar__right"><button type="button" class="linkbtn" data-action="speed" title="How fast bots play and tricks are shown">Speed: ${esc(speedLabel)}</button><button type="button" class="linkbtn" data-action="open-rules">How to play</button>${book}</span></div>`;
}

/** The note shown while any Playtest switch is on; '' under the standard rules. */
export function rulesFlagHtml(vm) {
  if (vm.state.rulesCode === 'std') return '';
  return `<p class="rules-flag" id="rules-flag" role="note"><b>Playtest rules:</b> ${esc(rulesWords(vm.state))} Not the standard game.</p>`;
}

/** Pass-and-play cover: nothing from the game is in the DOM while it is up. `vm` needs only `names`. */
export function coverHtml(vm, seat) {
  const { ui } = game();
  const name = vm.names[seat];
  const avatar = typeof ui.avatarHtml === 'function' ? ui.avatarHtml(seat, 'cover__avatar') : '';
  return `<div class="cover" id="cover" data-overlay="cover" data-seat="${seat}" role="dialog" aria-modal="true" aria-labelledby="cover-title">
    <div class="cover__card">
      ${avatar}
      <p class="cover__kicker">Pass the device</p>
      <h2 id="cover-title">Pass to ${esc(name)}</h2>
      <p class="cover__msg">It is your turn to play. Everyone else look away.</p>
      <button type="button" class="btn btn--primary btn--big" data-action="reveal" data-seat="${seat}">I am ${esc(name)}: show my hand</button>
    </div>
  </div>`;
}

/**
 * The deal-end frame (a hand, round or voyage is over). `modal` is the playback frame's modal (modal mode) or null
 * (phase mode). The game fills the body through ui.dealEndPanel; '' when it returns null. In phase mode the Continue
 * button needs vm.canContinue (a human at the table); without it the frame says the next deal comes by itself.
 */
export function dealEndFrameHtml(vm, modal = null) {
  const G = game();
  const word = G.deal.word;
  const panel = G.ui.dealEndPanel(vm, modal);
  if (!panel) return '';
  const label = panel.button || (panel.last ? 'See the final result' : `Deal the next ${word}`);
  const action = G.dealEndMode === 'phase' && !vm.canContinue
    ? `<p class="end__note">The next ${esc(word)} is dealt in a moment.</p>`
    : `<button type="button" class="btn btn--primary btn--big" data-action="continue" id="continue">${esc(label)}</button>`;
  return `<div class="overlay" data-overlay="${esc(word)}"><div class="end end--${esc(word)}" role="dialog" aria-modal="true" aria-labelledby="${esc(word)}-title">
    <p class="end__kicker">${esc(panel.kicker)}</p>
    <h2 id="${esc(word)}-title">${esc(panel.title)}</h2>
    ${panel.html}
    <div class="end__buttons">${action}</div>
  </div></div>`;
}

/** The game's own words for the end of a game (ui.gameEndText, kit 2.2); {} without the field, or when it throws. */
function endWords(vm) {
  const { ui } = game();
  if (typeof ui.gameEndText !== 'function') return {};
  try {
    const own = ui.gameEndText(vm);
    return own && typeof own === 'object' ? own : {};
  } catch { return {}; }
}
/** ' data-won="yes|no"' when the game says whether the game was won, else ''. */
const wonAttr = (own) => (typeof own.won === 'boolean' ? ` data-won="${own.won ? 'yes' : 'no'}"` : '');
const againWords = (next) => esc(next && typeof next.label === 'string' && next.label ? next.label : 'Play again');
/** The headline of a result with no winner (a solo game that can be lost). */
const noWinner = () => (game().identity.maxSeats === 1 ? 'You did not win' : 'Nobody wins');

/**
 * The game-end frame: the headline, the tiebreak line, the ranking, the score pad, the rules note and four buttons.
 * `next` (kit 2.2) is what ui.nextGame gave for this finished game, or null.
 */
export function gameEndFrameHtml(vm, next = null) {
  const { ui, engine, identity } = game();
  const solo = identity.maxSeats === 1;
  const own = endWords(vm);
  const { result, rulesCode } = vm.state;
  const hasRules = Array.isArray(engine.VARIANTS) && engine.VARIANTS.length > 0; // kit 2.1.2: a game with no Playtest rules has no rules line to show
  const names = vm.names;
  const winners = result.winners;
  const wName = winners.map((s) => names[s]);
  let headline;
  if (own.headline) headline = String(own.headline);
  else if (!winners.length) headline = noWinner();
  else if (result.shared) headline = `Shared win: ${wName.slice(0, -1).join(', ')}${wName.length > 1 ? ' and ' : ''}${wName[wName.length - 1]}`;
  else headline = `${wName[0]} ${youName(wName[0]) ? 'win' : 'wins'}!`;
  const rows = solo ? '' : result.ranking.map((r) => {
    const win = winners.includes(r.seat);
    const eq = result.ranking.filter((x) => x.rank === r.rank).length > 1 ? '=' : '';
    const avatar = typeof ui.avatarHtml === 'function' ? ui.avatarHtml(r.seat, 'rank__avatar') : '';
    const total = ui.rankTotalHtml(vm, r);
    return `<li class="rank${win ? ' is-winner' : ''}"><span class="rank__pos">${eq}${r.rank}</span>${avatar}<span class="rank__who"><b>${esc(names[r.seat])}</b>${badge(vm.types[r.seat])}${win ? `<i class="crown">${result.shared ? 'Shared win' : 'Winner'}</i>` : ''}</span>${total ? `<span class="rank__total">${total}</span>` : ''}</li>`;
  }).join('');
  const tb = solo ? '' : ui.tiebreakText(result, names);
  const line = own.line ? `\n    <p class="end__line" id="end-line">${esc(own.line)}</p>` : '';
  const ranking = solo ? '' : `<ol class="ranking" aria-label="Final ranking">${rows}</ol>`;
  const pad = typeof ui.scorePadHtml === 'function' ? ui.scorePadHtml(vm) : '';
  return `<div class="overlay" data-overlay="end"><div class="end end--game"${wonAttr(own)} role="dialog" aria-modal="true" aria-labelledby="end-title">
    <p class="end__kicker">${esc(own.kicker || 'Game over')}</p>
    <h2 id="end-title">${esc(headline)}</h2>${line}
    ${tb ? `<p class="end__tiebreak" id="tiebreak">${esc(tb)}</p>` : ''}
    ${ranking}
    ${pad}
    ${rulesCode === 'std' && !hasRules ? '' : `<p class="end__rules">${rulesCode === 'std' ? 'Standard rules.' : `Playtest rules were on: ${esc(rulesWords(vm.state))}`}</p>`}
    <div class="end__buttons" id="end-buttons">
      <button type="button" class="btn btn--primary btn--big" data-action="again">${againWords(next)}</button>
      <button type="button" class="btn" data-action="new">Change setup</button>
      <button type="button" class="btn btn--quiet" data-action="review">Look at the table</button>
      <button type="button" class="btn btn--quiet" data-action="open-stats">Stats</button>
    </div>
  </div></div>`;
}

/** The slim bar shown over the table after "Look at the table" closed the game-end frame. */
export function endBarHtml(vm, next = null) {
  const result = vm.state.result;
  const own = endWords(vm);
  const w = result.winners.map((s) => vm.names[s]).join(' and ');
  const kicker = String(own.kicker || 'Game over').replace(/[.!?]+$/, '');
  let text;
  if (own.headline) text = String(own.headline);
  else if (!result.winners.length) text = `${noWinner()}.`;
  else text = result.shared ? `Shared win: ${w}.` : `${w} ${youName(w) ? 'win' : 'wins'}.`;
  return `<div class="endbar" role="status"${wonAttr(own)}><span><b>${esc(kicker)}.</b> ${esc(text)}</span><button type="button" class="btn btn--primary" data-action="again">${againWords(next)}</button><button type="button" class="btn" data-action="show-end">Show result</button><button type="button" class="btn btn--quiet" data-action="open-stats">Stats</button></div>`;
}
