// ui-game.mjs - Node checks of this game's own parts of the page: the table model and its frames (walking the events
// lands exactly on the live state under every switch), the sentences, the clone-and-apply hints, the setup page's words,
// the screens' markup and the art faces. The page shell's own behaviour is checked by tests/kit/ui-node.mjs.
// Semantics: PERMANENTLY GREEN. Exit 1 on any failure. Run: node tests/ui-game.mjs

import fs from 'node:fs';
import { suite, position, play } from './lib.mjs';
import { createController } from '../src/kit/controller.js';
import { makeVm } from '../src/kit/viewmodel.js';
import { landingHtml, rulesPanelHtml, defaultSetup, safeCode } from '../src/kit/landing.js';
import { coverHtml, dealEndFrameHtml, gameEndFrameHtml, endBarHtml } from '../src/kit/overlays.js';
import { boardFromState, buildFrames, sameBoard, chosenFall } from '../src/ui/board.js';
import { trickSentence, tiebreakText, turnPrompt, previewText, winnerBanner, tiedGroups } from '../src/ui/text.js';
import { previewCard } from '../src/ui/preview.js';
import { tableHtml, handBoxHtml, sideHtml, discardsHtml, statusHtml } from '../src/ui/components.js';
import { useManifest, assetUrl, resetAssets } from '../src/ui/assets.js';
import * as W from '../src/game/words.js';
import { ui as portUi, engine as portEngine } from '../src/game/port.js';
import { botLevels } from '../src/bots/index.js';
import {
  startGame, applyAction, getValidActions, describeEvent, makeRng, rngPick, DEFAULT_RULES, fullDeck, COLOURS,
} from '../src/engine/index.js';

const { check, done } = suite('ui-game');
const uiFlags = () => ({ frame: null, modal: null, selected: null, note: '', panels: {}, options: {} });
const BAD = /undefined|NaN|\[object/;
/** The frame context the port builds, for a state the test drives itself. */
const frameCtx = (names, state, events) => ({ names, describe: describeEvent, trickText: trickSentence, liveHands: (s) => state.hands[s], fall: chosenFall(events, state) });

// ---------- art ids ----------
{
  const manifest = JSON.parse(fs.readFileSync(new URL('../assets/manifest.json', import.meta.url), 'utf8'));
  const ids = new Set(manifest.assets.map((a) => a.id));
  check('assets: all 55 card faces are known', fullDeck(COLOURS).length === 55 && fullDeck(COLOURS).every((c) => ids.has(`card-${c}`)));
  useManifest(manifest);
  check('assets: assetUrl resolves a face and a glyph', assetUrl('card-gold-7') === 'assets/cards/card-gold-7.webp' && assetUrl('glyph-blue') === 'assets/glyph-blue.webp');
  resetAssets();
}

// ---------- sentences ----------
{
  const names = ['Jean', 'Alan', 'Loretta', 'Charles'];
  // Jean leads Blue 7. Alan (trump Gold, line 3) has no Blue, trumps with Gold 4 and wins banking 3.
  const g = position({
    hands: [['blue-7', 'red-1'], ['gold-4', 'red-2'], ['blue-2', 'red-3'], ['blue-9', 'red-4']],
    lines: [[], ['gold-1', 'red-5', 'red-6'], [], []], leader: 0, tricksLeft: 9,
  });
  const ev = play(g, 'blue-7', 'gold-4', 'blue-2', 'blue-9');
  const won = ev.find((e) => e.type === 'trick-won');
  const s = trickSentence(g.tricks[0], won, names);
  check('sentence: trump win names the trump, the winner, the bank and the full-line bonus', /^Jean led Blue 7; Alan trumped with Gold 4 \(Gold is Alan's trump\) and wins, banking 3 \+2 bonus; Loretta followed with Blue 2; Charles followed with Blue 9\.$/.test(s), s);
  check('banner: says who won with what and what was banked', winnerBanner({ winner: 1, card: 'gold-4', bankSize: 3, byTrump: true, trumpColour: 'gold' }, names) === 'Alan wins with Gold 4 (Gold trump) and banks 3');
  check('banner: the bonus, banking nothing, and second person', winnerBanner({ winner: 1, card: 'gold-4', bankSize: 3, bonus: 2 }, names) === 'Alan wins with Gold 4 and banks 3 +2 bonus'
    && winnerBanner({ winner: 0, card: 'red-9', bankSize: 0 }, ['You', 'Alan']) === 'You win with Red 9 and bank nothing');
}
{
  const names = ['You', 'Alan', 'Loretta'];
  const g = position({ players: 3, hands: [['red-9', 'red-1'], ['blue-2', 'blue-3'], ['red-3', 'red-4']], lines: [[], ['red-5'], []], leader: 0, tricksLeft: 9 });
  const ev = play(g, 'red-9', 'blue-2', 'red-3');
  const won = ev.find((e) => e.type === 'trick-won');
  const s = trickSentence(g.tricks[0], won, names);
  check('sentence: second person for You, off-colour discard explained, banking nothing', /^You led Red 9 and win, banking nothing; Alan had no Red and threw Blue 2; Loretta followed with Red 3\./.test(s), s);
}
{
  const g = position({ players: 3, hands: [['red-9', 'red-1'], ['red-2', 'red-3'], ['red-4', 'red-5']], lines: [[], ['gold-1', 'gold-2', 'gold-3'], []], leader: 0, tricksLeft: 9 });
  const ev = play(g, 'red-9', 'red-2', 'red-4');
  const won = ev.find((e) => e.type === 'trick-won');
  const s = trickSentence(g.tricks[0], won, ['Jean', 'Alan', 'Loretta']);
  check('sentence: a full line says what was knocked off', /Knocked off: Alan's Gold 1\.$/.test(s), s);
}
{
  const names = ['Alan', 'Charles', 'Jean'];
  const mk = (tied, winners, shared, used, counts, tiebreak = 'colours') => ({ tiedOnTotal: tied, winners, shared, tiebreakUsed: used, winningScore: 14, colourCounts: counts, leftCounts: counts, tiebreak, ranking: [] });
  check('tiebreak text: colours decide, tied players only', /^Alan and Charles tied on 14\. Tiebreak: most different colours in their score piles\. Colours banked over the game: Alan 5, Charles 4\. Alan wins\.$/.test(tiebreakText(mk([0, 1], [0], false, true, [5, 4, 2]), names)), tiebreakText(mk([0, 1], [0], false, true, [5, 4, 2]), names));
  const lt = tiebreakText(mk([0, 1], [1], false, true, [3, 1, 0], 'leftover'), names);
  check('tiebreak text: fewest left decides (the standard rule), tied players only', /^Alan and Charles tied on 14\. Tiebreak: fewest cards left on the line\. Cards left on the line at the ends of hands: Alan 3, Charles 1\. Charles wins\.$/.test(lt), lt);
  check('tiebreak text: a shared win says shared', /the win is shared\.$/i.test(tiebreakText(mk([0, 1], [0, 1], true, false, [4, 4, 1], 'leftover'), names)) && /The win is shared\.$/.test(tiebreakText(mk([0, 1], [0, 1], true, false, [4, 4, 1], 'shared'), names)));
  check('tiebreak text: no tie at the top says nothing', tiebreakText(mk([0], [0], false, false, [3, 2, 1]), names) === '');
  check('tied groups: only groups of two or more', JSON.stringify(tiedGroups({ ranking: [{ seat: 0, total: 9 }, { seat: 1, total: 9 }, { seat: 2, total: 4 }] })) === '[[0,1]]');
}

// ---------- clone-and-apply hints ----------
{
  let checks = 0; let mutated = 0; let finalMismatch = 0; let openMismatch = 0; let leads = 0;
  for (let seed = 1; seed <= 25; seed++) {
    const players = 3 + (seed % 3);
    const { state } = startGame({ seed, players });
    const rng = makeRng(`p${seed}`);
    while (state.phase !== 'over') {
      const before = JSON.stringify(state);
      for (const a of getValidActions(state)) {
        const pv = previewCard(state, a.card);
        if (JSON.stringify(state) !== before) mutated++;
        if (!pv) continue;
        if (pv.kind === 'lead') leads++;
        if (pv.kind === 'follow') {
          checks++;
          const copy = JSON.parse(before);
          const events = applyAction(copy, a);
          const won = events.find((e) => e.type === 'trick-won' && e.trickNo === state.trick.n && e.handNo === state.handNo);
          if (pv.final) {
            if (!won || (won.winner === state.toAct) !== pv.wins || won.winner !== pv.winnerSeat || (pv.wins && won.bankSize !== pv.bankSize)) finalMismatch++;
          } else if (won || pv.remaining < 1) openMismatch++;
        }
      }
      applyAction(state, rngPick(rng, getValidActions(state)));
    }
  }
  check('hints: clone-and-apply never mutates the state', mutated === 0);
  check('hints: a decided trick agrees with the engine (winner, bank)', checks > 500 && finalMismatch === 0, `${checks} checks, ${finalMismatch} mismatches`);
  check('hints: an open trick reports who leads it for now', openMismatch === 0 && leads > 50);
  const h = position({ hands: [['blue-7', 'red-1'], ['gold-4', 'red-2'], ['blue-2', 'red-3'], ['blue-9', 'red-4']], leader: 0, tricksLeft: 9 });
  play(h, 'blue-7');
  check('hints: a card the engine would refuse (not in hand) gives null', previewCard(h, 'blue-11') === null);
  check('hints: a playable follow card gives a hint', previewCard(h, 'gold-4') !== null);
  // a losing card with a full line says what would be knocked off
  const f = position({ hands: [['blue-7', 'red-1'], ['blue-4', 'blue-3'], ['blue-2', 'red-3'], ['blue-9', 'red-4']], lines: [[], ['gold-1', 'gold-2', 'gold-3'], [], []], leader: 0, tricksLeft: 9 });
  play(f, 'blue-7');
  const pv = previewCard(f, 'blue-4');
  check('hints: losing with a full line says which card would be knocked off', pv && !pv.wins && /Your line is full, so Gold 1 would be knocked off\.$/.test(previewText(pv, ['Jean', 'Alan', 'Loretta', 'Charles'])), previewText(pv, ['Jean', 'Alan', 'Loretta', 'Charles']));
  const short = position({ hands: [['blue-7', 'red-1'], ['blue-4', 'blue-3'], ['blue-2', 'red-3'], ['blue-9', 'red-4']], leader: 0, tricksLeft: 9 });
  play(short, 'blue-7');
  check('hints: losing with a short line says nothing about knocking off', !/knocked off/.test(previewText(previewCard(short, 'blue-4'), ['Jean', 'Alan', 'Loretta', 'Charles'])));
  check('port: a card click sends the first fall in the fall phase and a play after it', (() => {
    const { state } = startGame({ seed: 3, players: 4 });
    const card = state.hands[state.toAct][0];
    const inFall = portEngine.cardAction(state, state.toAct, card);
    const inPlay = portEngine.cardAction(h, h.toAct, 'gold-4');
    return inFall.type === 'fall' && inFall.card === card && inPlay.type === 'play' && JSON.stringify(portEngine.CARD_PHASES) === '["fall","play"]';
  })());
}

// ---------- the table model: events land exactly on the live state ----------
{
  const CONFIGS = [
    { rules: {} }, { rules: { FIRST_FALL: 'top' } }, { rules: { FORMAT: 'shrinking' } }, { rules: { LINE_LIMIT: '2', LEFTOVER: 'minus1' } },
    { rules: { LINE_LIMIT: 'scaled', HAND_SIZE: 'ten', TRUMP_TIES: 'last', TIEBREAK: 'shared' } }, { rules: { DECK_3P: 'drop_purple' } },
  ];
  let actions = 0; let drift = 0; let firstDrift = ''; let framesBad = 0; let modals = 0; let handEnds = 0; let decided = 0; let tricks = 0; let games = 0;
  for (const cfg of CONFIGS) {
    for (let seed = 1; seed <= 12; seed++) {
      for (const players of [2, 3, 4, 5]) {
        for (const humans of [[0], [0, 2], [0, 1], []]) {
          if (humans.some((h) => h >= players)) continue;
          if (!(seed <= 4 || humans.length === 1)) continue;
          const { state } = startGame({ seed: seed * 7 + players, players, rules: cfg.rules });
          games++;
          const names = Array.from({ length: players }, (_, i) => `P${i + 1}`);
          let board = boardFromState(state, humans);
          const rng = makeRng(`b${seed}${players}`);
          while (state.phase !== 'over') {
            const action = rngPick(rng, getValidActions(state));
            const events = applyAction(state, action);
            const frames = buildFrames(board, events, frameCtx(names, state, events));
            actions++;
            if (frames.length) board = frames[frames.length - 1].board;
            const live = boardFromState(state, humans);
            if (!sameBoard(board, live)) { drift++; if (!firstDrift) firstDrift = `${JSON.stringify(cfg.rules)} seed ${seed} p${players}: ${diffKeys(board, live)}`; board = live; }
            // frame sanity
            for (const f of frames) {
              if (f.hold === Infinity && !f.modal) framesBad++;
              if (f.modal) modals++;
              if (f.kind === 'decided') { decided++; if (f.board.trick.winner === null || !f.board.banner) framesBad++; }
              if (f.kind === 'resolve') { tricks++; if (!f.log || !/\.$/.test(f.log)) framesBad++; }
            }
            const he = events.filter((e) => e.type === 'hand-ended').length;
            handEnds += he;
            if (frames.filter((f) => f.modal).length !== he) framesBad++;
            if (events.some((e) => e.type === 'trick-won' && !frames.some((f) => f.kind === 'decided'))) framesBad++;
          }
        }
      }
    }
  }
  check('board: walking the events lands exactly on the live state, every action, every variant', drift === 0, `${actions} actions in ${games} games, ${drift} drifts, first: ${firstDrift}`);
  check('board: frames are well formed (decided beat per trick, one modal per hand end)', framesBad === 0 && modals === handEnds && handEnds > 40 && decided === tricks && tricks > 500, `bad ${framesBad}, modals ${modals}, hand ends ${handEnds}, decided ${decided}, tricks ${tricks}`);
}
function diffKeys(a, b) {
  const keys = Object.keys(a).filter((k) => !['fx', 'last', 'banner'].includes(k) && JSON.stringify(a[k]) !== JSON.stringify(b[k]));
  return keys.map((k) => `${k}: ${JSON.stringify(a[k])} vs ${JSON.stringify(b[k])}`).join(' | ');
}
{
  // The last trick of a hand plays itself, so ONE action can end the hand and deal the next: the
  // frames must still show that trick, the summary, and then the new hand.
  let seen = 0; let ok = true;
  for (let seed = 1; seed <= 6; seed++) {
    const { state } = startGame({ seed, players: 4 });
    let board = boardFromState(state, [0]);
    const rng = makeRng(`z${seed}`);
    while (state.phase !== 'over') {
      const action = rngPick(rng, getValidActions(state));
      const events = applyAction(state, action);
      const frames = buildFrames(board, events, frameCtx(['A', 'B', 'C', 'D'], state, events));
      if (frames.length) board = frames[frames.length - 1].board;
      if (events.some((e) => e.type === 'hand-ended')) {
        seen++;
        const kinds = frames.map((f) => f.kind);
        const iEnd = kinds.indexOf('hand-end');
        const iNext = kinds.indexOf('deal');
        if (!(iEnd > kinds.lastIndexOf('resolve') && (state.phase === 'over' ? iNext === -1 : iNext > iEnd))) ok = false;
        if (state.phase !== 'over' && frames[iEnd].board.lines.every((l) => l.length === 0) && events.find((e) => e.type === 'hand-ended').lost.flat().length > 0) ok = false;
      }
    }
  }
  check('board: a hand end shows the last trick, then the summary (lines still hold the lost cards), then the deal', seen >= 20 && ok, `${seen} hand ends`);
}
{
  // The shown human's first fall leaves their hand on screen at once, whether or not it was the last choice.
  let chosen = 0; let bad = 0;
  for (let seed = 1; seed <= 8; seed++) {
    const { state } = startGame({ seed, players: 3 });
    let board = boardFromState(state, [0, 1, 2]);
    for (let k = 0; k < 3; k++) {
      const seat = state.toAct;
      const card = state.hands[seat][k];
      const events = applyAction(state, { type: 'fall', card });
      const frames = buildFrames(board, events, frameCtx(['A', 'B', 'C'], state, events));
      board = frames[frames.length - 1].board;
      chosen++;
      if (frames[0].board.hands[seat].includes(card)) bad++;
    }
  }
  check('board: a first fall leaves the chooser\'s hand in its own frame, every choice including the last', chosen === 24 && bad === 0, `${bad} of ${chosen}`);
}

// ---------- the setup page's words ----------
{
  const levels = botLevels();
  const setup = defaultSetup();
  const html = landingHtml(levels, setup, '');
  check('landing: the tag line as the hook, the sentences under it and the stat strip', html.includes('<p class="hero__hook">Losing earns you a trump of your own.</p>') && html.includes('<p class="hero__sub">Every card you lose with lies knocked over in front of you, and the oldest is your trump. Win a trick to bank the whole line.</p>') && /2-5<\/b><span>Players[\s\S]*30-40<\/b><span>Minutes[\s\S]*10\+<\/b><span>Ages/.test(html));
  check('landing: the rule book link points at the v10 PDF (and the PDF is bundled)', W.RULEBOOK_URL === 'rules/daruma-drama-rule-book-v10.pdf' && fs.existsSync(new URL(`../${W.RULEBOOK_URL}`, import.meta.url)) && html.includes(`href="${W.RULEBOOK_URL}"`));
  check('landing: seats for 2, 3, 4 and 5 players; the page opens on 4', ['2', '3', '4', '5'].every((n) => html.includes(`name="players" value="${n}"`)) && !['1', '6'].some((n) => html.includes(`name="players" value="${n}"`)) && /name="players" value="4" checked/.test(html) && setup.players === 4);
  check('landing: the text says 2 to 5 players and that everybody deals once (twice each with two)', /Everybody deals once \(twice each with two players\), so a game is 3 to 5 hands\./.test(html) && !/3-5|3 to 5 players/.test(html));
  check('landing: How to play has its six steps, the five suit names and the rule book link', (html.match(/<li><h3>/g) || []).length >= 6 && ['Red', 'Gold', 'Green', 'Blue', 'Purple'].every((n) => html.includes(`<span>${n}</span>`)) && /Read the full rule book \(PDF\)/.test(html));
  check('setup: "Play forced cards for me" is ticked when the setup asks for it', /id="autoPlayForced" checked/.test(landingHtml(levels, { ...setup, autoPlayForced: true }, '')) && !/id="autoPlayForced" checked/.test(html));
  check('rules panel: the 3-player-only switch is flagged', /data-rule="DECK_3P" data-only-for="3"/.test(rulesPanelHtml(setup)));
  check('setup: a non-standard line limit is coded line-2', safeCode(setup) === 'std' && safeCode({ players: 4, rules: { ...DEFAULT_RULES, LINE_LIMIT: '2' } }) === 'line-2');
}

// ---------- pass-and-play ----------
{
  const ctl = createController({ seats: [{ type: 'human', name: 'Jean' }, { type: 'human', name: 'Alan' }, { type: 'easy' }, { type: 'human', name: 'Charles' }], seed: 'pp-ui' });
  const rng = makeRng('pp-ui');
  let covers = 0; let fallCovers = 0; let guard = 0; let leaks = 0;
  while (!ctl.isFinished() && guard++ < 2000) {
    ctl.runBots();
    if (ctl.isFinished()) break;
    if (ctl.needsHandoff()) {
      covers++;
      if (ctl.state.phase === 'fall') fallCovers++;
      if (/data-card|cardimg|class="hand/.test(coverHtml({ names: ctl.names }, ctl.state.toAct))) leaks++;
      ctl.reveal(ctl.state.toAct);
      continue;
    }
    const board = boardFromState(ctl.state, ctl.humanSeats);
    if (/data-card/.test(handBoxHtml(makeVm({ ctl, ui: { ...uiFlags(), frame: { board } }, board, log: [] })))) leaks++;
    ctl.play(rngPick(rng, ctl.legalActions()));
  }
  check('pass-and-play: a cover before every human decision, the first fall included', ctl.isFinished() && covers >= 20 && fallCovers >= 3 && leaks === 0, `${covers} covers, ${fallCovers} on the first fall, ${leaks} leaks`);
}

// ---------- the game screen's markup ----------
{
  // A lone human: their hand is always there, with a reason on every card they may not play and a hint on the rest.
  const ctl = createController({ seats: [{ type: 'human' }, { type: 'easy' }, { type: 'easy' }, { type: 'easy' }], seed: 31 });
  const rng = makeRng('lone');
  let blocked = 0; let blockedWithReason = 0; let hinted = 0; let legalSeen = 0; let guard = 0; let htmlBad = 0; let turns = 0;
  while (!ctl.isFinished() && guard++ < 2000) {
    ctl.runBots();
    if (ctl.isFinished()) break;
    const board = boardFromState(ctl.state, ctl.humanSeats);
    const vm = makeVm({ ctl, ui: uiFlags(), board, log: [{ text: 'x', kind: 'info' }] });
    turns++;
    for (const c of vm.hand) {
      if (vm.reasons.get(c)) { blocked++; if (/must follow/.test(vm.reasons.get(c))) blockedWithReason++; } else { legalSeen++; if (vm.hints.get(c)) hinted++; }
    }
    const out = [tableHtml(vm), handBoxHtml(vm), sideHtml(vm), statusHtml(vm)].join('');
    if (BAD.test(out)) htmlBad++;
    if (!vm.myTurn || !vm.hand.length) htmlBad++;
    ctl.play(rngPick(rng, ctl.legalActions()));
  }
  check('lone human: illegal cards carry the must-follow reason, legal cards a hint', blocked > 5 && blockedWithReason === blocked && hinted === legalSeen, `${blocked} blocked, ${hinted}/${legalSeen} hinted`);
  check('screens render without undefined/NaN at every human decision', htmlBad === 0 && turns > 20);

  const end = createController({ seats: [{ type: 'easy' }, { type: 'easy' }, { type: 'easy' }], seed: 8 });
  end.runBots();
  const vm = makeVm({ ctl: end, ui: uiFlags(), board: boardFromState(end.state, []), log: [] });
  const html = gameEndFrameHtml(vm);
  check('end screen: ranking rows with seat badges, points, the tag line, the score pad, play again', /<ol class="ranking"/.test(html) && /badge/.test(html) && /<span class="rank__total">(?:(?!<\/li>).)*<b>\d+<\/b> pts<\/span>/s.test(html) && html.includes('<p class="end__kicker">Losing earns you a trump of your own.</p>') && /<table class="pad pad--end">/.test(html) && /data-action="again"/.test(html) && !BAD.test(html));
  check('end screen: the bar under "Look at the table" says "Game over.", not the tag line', /<b>Game over\.<\/b>/.test(endBarHtml({ ...vm, ui: { ...vm.ui, endClosed: true } })) && !/Losing earns/.test(endBarHtml({ ...vm, ui: { ...vm.ui, endClosed: true } })));
  const rec = end.state.handLog[0];
  const modal = { kind: 'hand', handNo: 0, event: { handNo: 0, scores: rec.scores, lost: rec.lost, penalties: rec.penalties, bonuses: rec.bonuses, totals: end.state.totals } };
  const summary = dealEndFrameHtml(vm, modal);
  check('end screen: a hand summary and the discard pile render', /Hand 1 of 3 is over/.test(summary) && /Lost on the line/.test(summary) && /data-action="continue" id="continue">Deal the next hand/.test(summary) && !BAD.test(summary) && !BAD.test(discardsHtml(vm)));
  check('the last hand\'s summary leads to the final result', /See the final result/.test(dealEndFrameHtml(vm, { ...modal, handNo: end.state.handLog.length - 1 })));
  check('port: phase-less deal end, so without a modal there is no frame', portUi.dealEndPanel(vm, null) === null);
  // players level on points see what split them, in their ranking row
  const level = { ...vm, state: { ...vm.state, result: { ...vm.state.result, tiebreak: 'leftover', leftCounts: [3, 5, 1], ranking: [{ seat: 0, total: 9, rank: 1 }, { seat: 1, total: 9, rank: 2 }, { seat: 2, total: 4, rank: 3 }] } } };
  check('ranking: players level on points show their cards left on the line; the others only their points', /3 left on line/.test(portUi.rankTotalHtml(level, level.state.result.ranking[0])) && portUi.rankTotalHtml(level, level.state.result.ranking[2]) === '<b>4</b> pts');
}

// ---------- the discard pile panel ----------
{
  const ctl = createController({ seats: [{ type: 'human' }, { type: 'easy' }, { type: 'easy' }], seed: 5 });
  ctl.runBots();
  const vm = makeVm({ ctl, ui: uiFlags(), board: boardFromState(ctl.state, ctl.humanSeats), log: [] });
  const side = sideHtml(vm);
  check('side: the discard pile is its own panel, closed until opened, and the table says how big it is', /<details class="panel panel--discards" data-panel="discards"><summary>Discard pile: 0<\/summary>/.test(side) && /Nothing has been discarded yet/.test(side) && /<p class="trick__meta">Discard pile: 0<\/p>/.test(tableHtml(vm)));
  check('side: a panel the player opened stays open', /data-panel="discards" open/.test(sideHtml({ ...vm, ui: { ...vm.ui, panels: { discards: true } } })));
}

// ---------- prompts ----------
{
  const ctl = createController({ seats: [{ type: 'human' }, { type: 'easy' }, { type: 'easy' }], seed: 5 });
  ctl.runBots();
  const v = ctl.view(0);
  check('prompt: the first fall is explained', /first fall/i.test(turnPrompt(v)) && /trump/.test(turnPrompt(v)));
  check('hint text: a first fall names the trump colour it would set', /would be your first fall/.test(previewText(previewCard(ctl.state, v.hand[0]), ctl.names)));
  const pv = (hand, led) => ({ phase: 'play', seat: 0, hand, trick: { ledColour: led, plays: [] }, trumps: [null, null, null] });
  check('prompt: a single card of the led colour is named as the only playable card', /Red 4 is your only Red card, so it is the only card you can play/.test(turnPrompt(pv(['red-4', 'blue-2', 'gold-9'], 'red'))));
  check('prompt: the last card in hand is named', /Blue 2 is your last card/.test(turnPrompt(pv(['blue-2'], 'red'))));
  check('prompt: two cards of the led colour still say "must follow"', /must follow/.test(turnPrompt(pv(['red-4', 'red-6', 'gold-9'], 'red'))));
}

// ---------- two players ----------
{
  const ctl = createController({ seats: [{ type: 'human', name: 'Jean' }, { type: 'human', name: 'Alan' }], seed: 'pp-two' });
  const rng = makeRng('pp-two');
  let covers = 0; let htmlBad = 0; let guard = 0;
  while (!ctl.isFinished() && guard++ < 2000) {
    ctl.runBots();
    if (ctl.isFinished()) break;
    if (ctl.needsHandoff()) { covers++; ctl.reveal(ctl.state.toAct); continue; }
    const vm = makeVm({ ctl, ui: uiFlags(), board: boardFromState(ctl.state, ctl.humanSeats), log: [] });
    const out = [tableHtml(vm), handBoxHtml(vm), sideHtml(vm), statusHtml(vm)].join('');
    if (BAD.test(out) || (out.match(/class="seat /g) || []).length !== 2 || !/data-n="2"/.test(out)) htmlBad++;
    ctl.play(rngPick(rng, ctl.legalActions()));
  }
  check('2p pass-and-play: a cover before every human decision, two seats on the table', ctl.isFinished() && covers >= 10 && htmlBad === 0, `${covers} covers, ${htmlBad} bad`);
  check('2p: four hands on the score pad and "Hand n of 4" in the status line', ctl.state.handLog.length === 4 && ctl.state.params.handsPerGame === 4);
  const vsBot = createController({ seats: [{ type: 'human', name: 'Loretta' }, { type: 'hard' }], seed: 'two-vs-bot' });
  vsBot.runBots();
  const vm0 = makeVm({ ctl: vsBot, ui: uiFlags(), board: boardFromState(vsBot.state, vsBot.humanSeats), log: [] });
  check('2p v a bot: the first hand reads "Hand 1 of 4", the pad has four rows, nothing is undefined', /Hand 1 of 4/.test(statusHtml(vm0)) && (sideHtml(vm0).match(/Hand \d/g) || []).length >= 4 && !BAD.test(tableHtml(vm0) + sideHtml(vm0)));
  const done2 = createController({ seats: [{ type: 'easy' }, { type: 'medium' }], seed: 3 });
  done2.runBots();
  const vmEnd = makeVm({ ctl: done2, ui: uiFlags(), board: boardFromState(done2.state, []), log: [] });
  const end = gameEndFrameHtml(vmEnd);
  check('2p end screen: two ranked rows, a four-hand score pad', (end.match(/<li class="rank/g) || []).length === 2 && (end.match(/Hand \d/g) || []).length === 4 && !BAD.test(end));
}

done();
