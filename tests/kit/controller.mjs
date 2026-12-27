// controller.mjs - the kit controller's shell behaviour (src/kit/controller.js), driven in Node with
// scripted "human" choices. Kit test: never edited in a game. It reaches the game through the port (the adapter's game()) and
// through the game-owned tests/game-support.mjs, and nothing else.
//
// What it covers:
//   * one human against bots: refusals with a message, legal actions accepted, the log, "You", names;
//   * learner mode (autoPlayForced false): a forced card is clicked, never played for the human;
//   * pass-and-play: a hand-off before each new human's decision, a hand never shown before its owner
//     confirms, names from the setup; two humans and a bot, 8 games, every decision shows the right hand;
//   * the cover after a deal end in BOTH deal-end modes (GF14, item 12): in modal mode the shell calls
//     forgetReveal() when the deal-end modal is dismissed, in phase mode applying the continue action
//     forgets the shown seat; the case that matters is the human who was on show leading again;
//   * an all-bot game, the Playtest switch and its rules code; the controller equals a plain engine
//     loop with the same bot seeds (so bot streams never drift);
//   * the worker path (botTask / applyBotResult) through every registered level equals runBots(); a
//     stale answer, null answers three times in a row (item 13), the counter resetting on a good answer;
//   * the failure cap, a bot that throws, the ctx every bot receives (GF11, main thread: never expired);
//   * too many seats, an unknown level, no seed, an unknown rule and a bad rule value refused (item 11);
//   * phase mode (the deal end as an engine phase), proved on a test-only wrapper of the game's engine
//     (tests/kit/phase-port.mjs, which takes the event names from deal.events) when the game's own deal
//     end is a modal; a game that is already in phase mode is tested as it is. The controller is also
//     compared with a plain engine loop (the same bot seeds give the same game).
// A game with one seat (kit 2.2) has no pass-and-play: those checks are skipped with a printed note, and its other decisions
// come from support.humanStepNode as usual.
// Semantics: PERMANENTLY GREEN. Exit 1 on any failure.

import { game, useGame, GROUP_NAMES } from '../../src/kit/adapter.js';
import { createController, MAX_BOT_FAILURES } from '../../src/kit/controller.js';
import { makeRng, deriveSeed, rngPick } from '../../src/kit/rng.js';
import * as support from '../game-support.mjs';
import { suite, throws } from './lib.mjs';
import { makePhasePort } from './phase-port.mjs';
import { dealsOk, dealsText } from './deals.mjs';

const { check, done } = suite('controller');
const J = (x) => JSON.stringify(x);

useGame(null);
const realPort = await import('../../src/game/port.js');
const REAL = game();
const COUNTS = REAL.identity.playerCounts;
const MIN_COUNT = Math.min(...COUNTS);
const MAX_COUNT = Math.max(...COUNTS);
const MAIN_COUNT = COUNTS.includes(4) ? 4 : (COUNTS.find((n) => n >= 3) ?? MAX_COUNT); // one human against bots
const PP_COUNT = MAIN_COUNT; // pass-and-play and the cover tests (three or more seats, so a bot sits among the humans)
const SOLO = REAL.identity.maxSeats === 1; // kit 2.2
/** Medium where the game offers it, else Easy (every game has Easy). */
const MID_BOT = REAL.bots.botLevels().some((l) => l.id === 'medium' && l.offered !== false) ? 'medium' : 'easy';
const HUMAN_NAMES = ['North', 'East', 'South', 'West', 'Centre']; // compass words: no game retires them as example names
const bot = (level) => game().bots.getBot(level);

/** Seats with humans at `humanSeats` (named North, East ...) and `level` bots elsewhere. */
function seatsWith(n, humanSeats, level = 'easy') {
  let h = 0;
  return Array.from({ length: n }, (_, i) => (humanSeats.includes(i) ? { type: 'human', name: HUMAN_NAMES[h++] } : { type: level }));
}
const allBots = (n, level = 'easy') => Array.from({ length: n }, () => ({ type: level }));

/** A port-like object: the real port with some groups replaced (tests only; see adapter.useGame). */
function portWith(patch) {
  const out = {};
  for (const g of GROUP_NAMES) if (realPort[g] !== undefined) out[g] = realPort[g];
  return { ...out, ...patch };
}
const botsPatch = (extra) => ({ bots: { ...realPort.bots, getBot: (level) => extra[level] || realPort.bots.getBot(level) } });

/** An illegal action for the seat to act (the first legal card action with a card the engine refuses), or null. */
function illegalAttempt(ctl) {
  if (!game().engine.CARD_PHASES.includes(ctl.state.phase)) return null;
  const seat = ctl.toAct();
  const template = ctl.legalActions().find((a) => typeof a.card === 'string');
  if (!template) return null;
  const refused = ctl.view(seat).hand.find((c) => ctl.blockReason(c, seat) !== null);
  return refused ? { ...template, card: refused } : null;
}

const newStats = () => ({ refusalMessages: 0, badAccept: 0, badRefuse: 0, turns: 0 });

/** Scripted human: the game's own extra step if it has one, else an illegal card first (when there is one), then a random legal action. Returns the last result. */
function humanTurn(ctl, rng, stats) {
  const extra = typeof support.humanStepNode === 'function' ? support.humanStepNode(ctl) : null;
  if (extra) {
    const res = ctl.play(extra);
    if (!res.ok) stats.badRefuse++;
    stats.turns++;
    return res;
  }
  const bad = illegalAttempt(ctl);
  if (bad) {
    const res = ctl.play(bad);
    if (!res.ok && res.error) stats.refusalMessages++;
    else stats.badAccept++;
  }
  const res = ctl.play(rngPick(rng, ctl.legalActions()));
  if (!res.ok) stats.badRefuse++;
  stats.turns++;
  return res;
}

const isDealEndEvents = (events) => events.some((e) => e.type === game().deal.events.end) && !events.some((e) => e.type === game().deal.events.gameEnd);

// ---------- one human against bots ----------
{
  const n = MAIN_COUNT;
  const ctl = createController({ seats: [{ type: 'human' }, ...allBots(n - 1)], seed: 11 }); // unnamed: the lone human is "You"
  const rng = makeRng('h1');
  const stats = newStats();
  let changes = 0;
  let shownOk = true;
  let trickDescribed = false; // does describeEvent give the game's trick event a line?
  const off = ctl.subscribe(() => {
    changes++;
    for (const ev of ctl.lastEvents) if (ev.type === game().deal.events.trick && game().engine.describeEvent(ev, ctl.names)) trickDescribed = true;
  });
  let guard = 0;
  while (!ctl.isFinished() && guard++ < 2000) {
    ctl.runBots();
    if (ctl.isHumanTurn()) {
      if (ctl.shownSeat() !== 0 || ctl.needsHandoff()) shownOk = false;
      humanTurn(ctl, rng, stats);
    }
  }
  const d = game().deal;
  check(`human v bots: the game finishes with every deal in the log (${dealsText(n)})`, ctl.isFinished() && ctl.state.result !== null && dealsOk(n, ctl.state[d.log].length), `${ctl.state[d.log].length}`);
  check('human v bots: one human sees their own hand and never needs a hand-off', shownOk);
  if (SOLO && stats.refusalMessages === 0 && stats.badAccept === 0) console.log('  info: one seat: no card was ever blocked in this game, so there was no refusal to check');
  else check('human v bots: illegal cards are refused with a message', stats.refusalMessages > 0 && stats.badAccept === 0, `${stats.refusalMessages}`);
  const fewestTurns = SOLO ? 1 : 10; // one seat: only the player's own decisions, and a game may let the player finish it early
  check('human v bots: legal actions are accepted', stats.badRefuse === 0 && stats.turns > fewestTurns, `${stats.turns} turns`);
  check('human v bots: zero refused bot proposals', ctl.botRefusals === 0);
  check('human v bots: subscribers are notified', changes > 0);
  const seen = changes;
  off();
  ctl.reveal(0);
  check('human v bots: an unsubscribed listener hears nothing more', changes === seen);
  // A game need not describe its trick event (one that logs the hit, say, and not the end of the trick): when describeEvent gives
  // that event a line, the log must hold it; either way the play between the deal start and the game end is in the log.
  check('human v bots: the log has the deal start, the play and the game end', ctl.log.some((l) => l.event.type === d.events.start) && ctl.log.some((l) => l.event.type === d.events.gameEnd)
    && (!trickDescribed || ctl.log.some((l) => l.event.type === d.events.trick)) && ctl.log.length > ctl.state[d.log].length + 1, `${ctl.log.length} lines`);
  check('human v bots: every log entry is { text, event }', ctl.log.every((l) => typeof l.text === 'string' && l.text.length > 0 && l.event && typeof l.event.type === 'string'));
  check('human v bots: the lone human is called "You" in the log', ctl.log.some((l) => support.YOU_PATTERN.test(l.text)));
  check('human v bots: nobody may act once the game is over', ctl.play({ type: 'play', card: support.NEVER_LEGAL }).ok === false && ctl.stepBot() === null && ctl.botTask() === null && ctl.toAct() === null);
  check('human v bots: no action is accepted while a bot is to act', (() => {
    const c = createController({ seats: seatsWith(n, [1]), seed: 5 }); // seat 0 is a bot and acts first or the human does; find a bot turn
    let guard2 = 0;
    while (!c.isBotTurn() && guard2++ < 50) { const r = c.play(c.legalActions()[0]); if (!r.ok) return false; }
    const before = J(c.state);
    const res = c.play(c.legalActions()[0]);
    return c.isBotTurn() && res.ok === false && typeof res.error === 'string' && J(c.state) === before;
  })());
  const named = SOLO ? createController({ seats: allBots(1), seed: 1 }).names[0] === `${bot('easy').label} bot 1` : ctl.names[1] === `${bot('easy').label} bot 2`;
  check('human v bots: bots are named by level and seat', named && ctl.names[0] === 'You');
}

// ---------- learner option: autoPlayForced false ----------
{
  const n = MAIN_COUNT;
  /** Plays three games; counts human decisions with exactly one legal card (forced) and human cards the engine played for them. */
  const play = (autoPlayForced) => {
    let forced = 0; let autoHuman = 0; let finished = 0; let badRefuse = 0;
    for (let k = 0; k < 3; k++) {
      const ctl = createController({ seats: seatsWith(n, [0]), seed: `learn-${k}`, autoPlayForced });
      const rng = makeRng(`learn-${k}`);
      const stats = newStats();
      let guard = 0;
      while (!ctl.isFinished() && guard++ < 2000) {
        ctl.runBots();
        if (ctl.isHumanTurn()) {
          if (game().engine.CARD_PHASES.includes(ctl.state.phase) && ctl.legalActions().length === 1) forced++;
          humanTurn(ctl, rng, stats);
        }
      }
      badRefuse += stats.badRefuse;
      if (ctl.isFinished()) finished++;
      autoHuman += ctl.log.filter((l) => l.event.auto && ctl.humanSeats.includes(l.event.seat)).length;
      check(`autoPlayForced ${autoPlayForced}: the controller reports it`, ctl.autoPlayForced === autoPlayForced);
    }
    return { forced, autoHuman, finished, badRefuse };
  };
  const learner = play(false);
  const normal = play(true);
  check('autoPlayForced false: the games finish and the human is never refused a legal card', learner.finished === 3 && learner.badRefuse === 0);
  check('autoPlayForced false: a forced card is left for the human to click', learner.forced > 0, `${learner.forced}`);
  check('autoPlayForced false: no human card is played by the engine', learner.autoHuman === 0, `${learner.autoHuman}`);
  check('autoPlayForced true (the default): a forced card plays itself, so the human never faces one', normal.forced === 0 && normal.autoHuman > 0, `forced ${normal.forced}, auto ${normal.autoHuman}`);
  const def = createController({ seats: seatsWith(MIN_COUNT, [0]), seed: 3 });
  check('autoPlayForced defaults to true; the smallest player count is accepted', def.autoPlayForced === true && def.seats.length === MIN_COUNT && def.state.n === MIN_COUNT);
}

// ---------- pass-and-play ----------
/** The humans' seats for pass-and-play at n players: everyone but seat 2 (a bot) when there are three or more. */
const ppHumans = (n) => Array.from({ length: n }, (_, i) => i).filter((i) => !(n >= 3 && i === 2));
function passAndPlay(label, n, seed) {
  const humans = ppHumans(n);
  const ctl = createController({ seats: seatsWith(n, humans), seed });
  const rng = makeRng(`pp-${seed}`);
  const stats = newStats();
  let handoffs = 0; let leak = false; let guard = 0; let dealEnds = 0;
  while (!ctl.isFinished() && guard++ < 4000) {
    ctl.runBots();
    if (!ctl.isHumanTurn()) continue;
    if (ctl.isDealEnd()) { // phase mode: the reckoning is public, no hand is on show to hide
      dealEnds++;
      if (ctl.needsHandoff()) leak = true;
      humanTurn(ctl, rng, stats);
      continue;
    }
    const seat = ctl.toAct();
    if (ctl.needsHandoff()) {
      handoffs++;
      if (ctl.shownSeat() === seat) leak = true; // a hand-off is only for a new human
      ctl.reveal(seat);
    }
    if (ctl.needsHandoff() || ctl.shownSeat() !== seat) leak = true;
    humanTurn(ctl, rng, stats);
  }
  const d = game().deal;
  const deals = ctl.state[d.log].length;
  check(`${label}: the game finishes (${dealsText(n)} deals)`, ctl.isFinished() && dealsOk(n, deals), `${deals}`);
  check(`${label}: a hand-off happens before each new human's decision`, handoffs >= deals && handoffs > humans.length, `${handoffs}`);
  check(`${label}: a hand is never shown before its owner confirms`, !leak);
  check(`${label}: names from the setup are used`, ctl.names[0] === 'North' && ctl.log.some((l) => /North|East|South/.test(l.text)));
  check(`${label}: a refused card is never accepted`, stats.badAccept === 0 && stats.badRefuse === 0);
}
if (SOLO) console.log('  info: one seat: the pass-and-play, two-human and cover-after-a-deal checks are skipped');
else passAndPlay('pass-and-play', PP_COUNT, 'pp');

// ---------- two humans and a bot, 8 games: every human decision shows the deciding human's hand (item 10) ----------
function twoHumansShowRightHand(label) {
  const n = PP_COUNT;
  let wrongSeatShown = 0; let decisions = 0; let finished = 0; let wrongHand = 0;
  for (let k = 1; k <= 8; k++) {
    const ctl = createController({ seats: seatsWith(n, [0, 1]), seed: `pp2-${k}` });
    const rng = makeRng(`pp2-${k}`);
    const stats = newStats();
    let guard = 0;
    while (!ctl.isFinished() && guard++ < 4000) {
      ctl.runBots();
      if (!ctl.isHumanTurn()) continue;
      if (ctl.isDealEnd()) { humanTurn(ctl, rng, stats); continue; }
      const seat = ctl.toAct();
      decisions++;
      if (ctl.needsHandoff()) ctl.reveal(seat);
      if (ctl.shownSeat() !== seat) wrongSeatShown++;
      if (ctl.shownSeat() === null || J(ctl.view(ctl.shownSeat()).hand) !== J(ctl.view(seat).hand)) wrongHand++;
      humanTurn(ctl, rng, stats);
    }
    if (ctl.isFinished()) finished++;
  }
  check(`${label}: all 8 games finish and every decision shows the deciding human's hand`, finished === 8 && decisions > 20 && wrongSeatShown === 0 && wrongHand === 0, `${wrongSeatShown} wrong of ${decisions}`);
}
if (!SOLO) twoHumansShowRightHand('two humans + a bot');

// ---------- the cover after a deal end, in whichever deal-end mode the installed port has (GF14, item 12) ----------
/**
 * Plays 24 games with two humans and a bot the way the page does: bots one step at a time, so the shell
 * can stop at a deal end. Modal mode: the engine has already dealt the next deal inside the step that ended
 * the deal; the shell shows the modal and, when it is dismissed, calls forgetReveal(). Phase mode: the engine
 * rests and a human sends the continue action. Either way the first human to act afterwards must get a cover,
 * and the case that matters is the human who was on show leading again (the old controller gave no cover).
 */
function coverAfterDealEnd(label) {
  if (SOLO) return oneHumanNeverCovered(label);
  const g = game();
  const phase = g.dealEndMode === 'phase';
  const n = PP_COUNT;
  let gaps = 0; let missing = 0; let forgot = 0; let covers = 0;
  for (let k = 0; k < 24; k++) {
    const ctl = createController({ seats: seatsWith(n, [0, 1]), seed: `cover-${label}-${k}` });
    const rng = makeRng(`cover-${k}`);
    const stats = newStats();
    let pending = null;
    let guard = 0;
    const dismissModal = (events) => {
      if (phase || !isDealEndEvents(events)) return;
      pending = { prev: ctl.shownSeat() };
      ctl.forgetReveal(); // what the shell does when the deal-end modal is dismissed with two or more humans
    };
    while (!ctl.isFinished() && guard++ < 4000) {
      if (ctl.isBotTurn()) { dismissModal(ctl.stepBot()); continue; }
      if (!ctl.isHumanTurn()) break;
      if (ctl.isDealEnd()) { // phase mode: a human presses Continue
        pending = { prev: ctl.shownSeat() };
        const r = ctl.play(g.deal.continueAction);
        if (!r.ok || ctl.shownSeat() !== null) forgot++;
        continue;
      }
      const seat = ctl.toAct();
      if (pending) {
        if (seat === pending.prev) gaps++;
        if (ctl.needsHandoff() !== true) missing++; else covers++;
        pending = null;
      }
      if (ctl.needsHandoff()) ctl.reveal(seat);
      const res = humanTurn(ctl, rng, stats);
      if (res && res.ok) dismissModal(res.events);
    }
  }
  check(`${label}: the first human to act after a deal end always gets a cover`, missing === 0 && covers > 0, `${missing} without, ${covers} with`);
  check(`${label}: the human who was on show and leads the next deal gets a cover (case reached)`, gaps >= 3, `${gaps} cases`);
  if (phase) check(`${label}: applying the continue action forgets the shown seat`, forgot === 0, `${forgot}`);
  return oneHumanNeverCovered(label);
}
/** One human: nobody needs hiding from anybody, whatever the shell does at a deal end. */
function oneHumanNeverCovered(label) {
  const one = createController({ seats: seatsWith(MIN_COUNT, [0]), seed: 'cover-one' });
  one.forgetReveal();
  check(`${label}: with one human the cover is never asked for`, one.needsHandoff() === false && one.shownSeat() === 0);
}
coverAfterDealEnd('cover after a deal end (real port)');

// ---------- all bots, with the game's Playtest switch ----------
{
  const rules = support.SWITCH ? { [support.SWITCH.name]: support.SWITCH.value } : {};
  const n = MAX_COUNT;
  const ctl = createController({ seats: allBots(n), seed: 'bots', rules });
  ctl.runBots();
  const e = game().engine;
  const code = e.rulesCode(e.resolveVariants(rules), n);
  check('all bots: the game plays to the end with no human input', ctl.isFinished() && support.conservation(ctl.state).ok && dealsOk(n, ctl.state[game().deal.log].length));
  check(`all bots: the rules code is the engine's for these rules (${code})`, ctl.state.rulesCode === code && (support.SWITCH ? code !== 'std' : code === 'std'), `${ctl.state.rulesCode}`);
  check('all bots: nobody\'s hand is shown', ctl.shownSeat() === null && !ctl.needsHandoff());
  check('all bots: no bot proposal was refused', ctl.botRefusals === 0);
}

// ---------- the controller equals a plain engine loop with the same bot seeds ----------
{
  const e = game().engine;
  const levels = game().bots.botLevels().map((l) => l.id);
  const plainLevels = levels.filter((id) => !bot(id).fallback);
  const slowLevels = levels.filter((id) => bot(id).fallback);
  let bad = 0; let first = ''; let games = 0;
  for (let i = 0; i < 48; i++) {
    const n = COUNTS[i % COUNTS.length];
    const seats = Array.from({ length: n }, (_, s) => ({ type: plainLevels[(i + s * 2) % plainLevels.length] }));
    if (i % 12 === 0 && n === MIN_COUNT && slowLevels.length) seats[i % n] = { type: slowLevels[0] }; // a search bot where it is cheap
    const rules = i % 2 && support.SWITCH ? { [support.SWITCH.name]: support.SWITCH.value } : {};
    const cfg = { seats, seed: `plain-${i}`, rules, firstDealer: i % 3 === 0 ? null : i % n };
    const ctl = createController(cfg);
    ctl.runBots();
    // the same game by hand
    const started = e.startGame({ seed: cfg.seed, players: n, rules, firstDealer: cfg.firstDealer, manualSeats: [] });
    const st = started.state;
    const rngs = seats.map((_, s) => makeRng(deriveSeed(cfg.seed, 'bot', s)));
    const texts = [];
    for (const ev of started.events) { const t = e.describeEvent(ev, ctl.names); if (t) texts.push(t); }
    while (st.toAct !== null) {
      const seat = st.toAct;
      const action = bot(seats[seat].type).chooseAction(e.viewFor(st, seat), rngs[seat], { expired: () => false });
      for (const ev of e.applyAction(st, action)) { const t = e.describeEvent(ev, ctl.names); if (t) texts.push(t); }
    }
    games++;
    const why = !ctl.isFinished() ? 'not finished' : J(ctl.state) !== J(st) ? 'final states differ' : J(ctl.log.map((l) => l.text)) !== J(texts) ? 'logs differ' : ctl.botRefusals !== 0 ? 'refusals' : '';
    if (why) { bad++; first = first || `game ${i}: ${why}`; }
  }
  check(`controller = a plain engine loop with deriveSeed(seed, 'bot', seat) streams (${games} games, every level)`, bad === 0, `${bad}: ${first}`);
}

// ---------- worker path: botTask / applyBotResult through every registered level equals runBots() (item 13) ----------
{
  const n = MIN_COUNT;
  for (const lvl of game().bots.botLevels()) {
    const seats = Array.from({ length: n }, (_, i) => ({ type: i === 0 ? lvl.id : 'easy' }));
    const a = createController({ seats, seed: `wp-${lvl.id}` });
    const b = createController({ seats, seed: `wp-${lvl.id}` });
    a.runBots();
    let guard = 0; let notEvents = 0; let tasks = 0;
    while (b.isBotTurn() && guard++ < 5000) {
      const task = JSON.parse(J(b.botTask())); // plain JSON, as the Worker gets it
      const rng = { s: task.rng.s };
      const action = bot(task.level).chooseAction(task.view, rng, { expired: () => false });
      if (!Array.isArray(b.applyBotResult(task, { action, rng }))) notEvents++;
      tasks++;
    }
    check(`worker path, level ${lvl.id}: the same final state and log as runBots()`, a.isFinished() && b.isFinished() && J(a.state) === J(b.state) && J(a.log) === J(b.log) && notEvents === 0 && b.botRefusals === 0 && tasks > 0, `${tasks} tasks, ${notEvents} not applied`);
  }
}

// ---------- worker path: stale answers, null answers, the failure cap on that path ----------
{
  const n = MIN_COUNT;
  const fresh = (seed) => createController({ seats: allBots(n), seed });
  const answer = (ctl, task) => {
    const rng = { s: task.rng.s };
    return { action: bot(task.level).chooseAction(task.view, rng, { expired: () => false }), rng };
  };

  // a task answered once is stale the second time, and stale once the game is over
  {
    const ctl = fresh('stale');
    const task = ctl.botTask();
    const res = answer(ctl, task);
    const first = ctl.applyBotResult(task, res);
    const before = J(ctl.state);
    const second = ctl.applyBotResult(task, res);
    check('worker path: an answer is applied once, then stale', Array.isArray(first) && second === 'stale' && J(ctl.state) === before);
    ctl.runBots();
    check('worker path: an answer after the game ended is stale', ctl.isFinished() && ctl.applyBotResult(task, res) === 'stale' && ctl.botTask() === null);
  }

  // null answers: refused twice, the third plays the first legal action (the failure cap)
  {
    const ctl = fresh('nulls');
    const task = ctl.botTask();
    const twin = game().engine.cloneState(ctl.state);
    const firstLegal = game().engine.legalActionsFromView(ctl.view(task.seat))[0];
    const r1 = ctl.applyBotResult(task, null);
    const r2 = ctl.applyBotResult(task, null);
    const untouched = J(ctl.state) === J(twin);
    const refusalsAfterTwo = ctl.botRefusals;
    const r3 = ctl.applyBotResult(task, null);
    game().engine.applyAction(twin, firstLegal);
    check('worker path: a null answer is refused and the same decision is asked again', r1 === null && r2 === null && untouched && refusalsAfterTwo === 2);
    check(`worker path: ${MAX_BOT_FAILURES} null answers in a row play the first legal action`, Array.isArray(r3) && J(ctl.state) === J(twin) && ctl.botRefusals === MAX_BOT_FAILURES);
  }

  // anything that is not a legal action counts as a failure; a good answer resets the count
  {
    const ctl = fresh('reset');
    const t1 = ctl.botTask();
    const bads = [undefined, {}, { action: null }, { action: { type: 'no-such-action' } }, { action: { type: 'play', card: support.NEVER_LEGAL }, rng: { s: 1 } }];
    const out = bads.slice(0, 2).map((b) => ctl.applyBotResult(t1, b));
    const ok = ctl.applyBotResult(t1, answer(ctl, t1));
    const t2 = ctl.botTask();
    const after = [ctl.applyBotResult(t2, bads[2]), ctl.applyBotResult(t2, bads[3])];
    const stateBefore = J(ctl.state);
    check('worker path: undefined, {} and a missing action are refusals', out[0] === null && out[1] === null);
    check('worker path: a good answer resets the failure count (two more refusals do not force a move)', Array.isArray(ok) && after[0] === null && after[1] === null && J(ctl.state) === stateBefore);
    const third = ctl.applyBotResult(t2, bads[4]);
    check('worker path: an illegal action is the third refusal and the first legal action is played', Array.isArray(third));
  }

  // a reply's rng is kept: a game driven with each answer's advanced rng equals one played by stepBot
  {
    const a = fresh('rngkeep'); const b = fresh('rngkeep');
    a.runBots();
    let guard = 0;
    while (b.isBotTurn() && guard++ < 5000) {
      const task = b.botTask();
      const res = answer(b, task);
      b.applyBotResult(task, { action: res.action, rng: { s: res.rng.s } });
    }
    check('worker path: the answer\'s advanced rng is kept for the next decision', J(a.state) === J(b.state));
  }
}

// ---------- the failure cap and the ctx on the main-thread path (stepBot) ----------
{
  const n = MIN_COUNT;
  const illegal = { type: 'play', card: support.NEVER_LEGAL };
  const seen = [];
  const recording = { ...bot('easy'), id: 'recording', label: 'Recording', offered: false, chooseAction: (view, rng, ctx) => { seen.push(ctx); return bot('easy').chooseAction(view, rng, ctx); } };
  const patch = botsPatch({
    broken: { id: 'broken', label: 'Broken', offered: false, chooseAction: () => illegal },
    thrower: { id: 'thrower', label: 'Thrower', offered: false, chooseAction: () => { throw new Error('boom'); } },
    recording,
  });
  useGame(portWith(patch));
  try {
    const broken = createController({ seats: [{ type: 'broken' }, ...allBots(n - 1)], seed: 'cap' });
    broken.runBots();
    check(`failure cap: a bot refused ${MAX_BOT_FAILURES} times in a row still lets the game finish`, broken.isFinished() && broken.botRefusals > 0);
    check('failure cap: every decision of the broken bot cost exactly the cap', broken.botRefusals % MAX_BOT_FAILURES === 0, `${broken.botRefusals}`);
    const thrower = createController({ seats: [{ type: 'thrower' }, ...allBots(n - 1)], seed: 'throw' });
    thrower.runBots();
    check('failure cap: a bot that throws is a refusal, and the game still finishes', thrower.isFinished() && thrower.botRefusals > 0 && thrower.botRefusals % MAX_BOT_FAILURES === 0);
    const rec = createController({ seats: [{ type: 'recording' }, ...allBots(n - 1)], seed: 'ctx' });
    rec.runBots();
    check('main-thread bots get ctx = { expired } and it is never expired (GF11)', seen.length > 0 && seen.every((c) => c && typeof c.expired === 'function' && c.expired() === false), `${seen.length} calls`);
    check('a bot only the port knows is named from the port\'s label', rec.names[0] === 'Recording bot 1');
  } finally { useGame(null); }
}

// ---------- refusals at setup ----------
{
  const seats = (k) => allBots(k);
  check('a controller needs a seed', throws(() => createController({ seats: seats(MIN_COUNT) })) && throws(() => createController({ seats: seats(MIN_COUNT), seed: null })));
  check('seed 0 is a seed', !throws(() => createController({ seats: seats(MIN_COUNT), seed: 0 })));
  check('unknown bot levels are refused at setup', throws(() => createController({ seats: [{ type: 'nobody' }, ...seats(MIN_COUNT - 1)], seed: 1 })));
  check(`too many seats are refused (${REAL.identity.maxSeats + 1} seats, the most is ${REAL.identity.maxSeats})`, throws(() => createController({ seats: seats(REAL.identity.maxSeats + 1), seed: 1 })));
  check('a rules switch the game does not have is refused', throws(() => createController({ seats: seats(MIN_COUNT), seed: 1, rules: { NO_SUCH_RULE_XYZ: 'x' } })));
  if (support.SWITCH) {
    check('a value the switch does not allow is refused', throws(() => createController({ seats: seats(MIN_COUNT), seed: 1, rules: { [support.SWITCH.name]: 'no-such-value-xyz' } })));
    const c = createController({ seats: seats(MIN_COUNT), seed: 1, rules: { [support.SWITCH.name]: support.SWITCH.value } });
    check('the game\'s own switch value is accepted and shows in the state', c.state.rules[support.SWITCH.name] === support.SWITCH.value);
  }
}

// ---------- phase mode: the deal end is an engine phase ----------
/**
 * Runs under whichever port is installed, which must be in phase mode. `plain` maps a seed to the final
 * state (as JSON) of the same all-bot game in modal mode, or is null (a game that is natively in phase mode).
 */
let LAST_RESTS = null; // does the last deal rest at its deal end too? (set by the first all-bot table of a phase suite)
function phaseSuite(label, plain) {
  LAST_RESTS = null;
  const g = game();
  const d = g.deal;
  check(`${label}: dealEndMode is phase with an end phase and a continue action`, g.dealEndMode === 'phase' && typeof d.endPhase === 'string' && d.continueAction && typeof d.continueAction.type === 'string');
  const continues = (s) => s[0] === d.events.start; // a game's continue step may add events after the deal start (the first lead, say)

  // A. all-bot tables: the bot step plays the continue action; the whole game equals the modal game.
  for (const n of COUNTS) {
    const seed = `ph-${n}`;
    const types = ['easy', MID_BOT, 'easy', MID_BOT, 'easy'];
    const c = createController({ seats: Array.from({ length: n }, (_, s) => ({ type: types[s % types.length] })), seed });
    const steps = []; let rests = 0; let guard = 0;
    while (c.isBotTurn() && guard++ < 10000) {
      if (c.isDealEnd()) rests++;
      steps.push(c.stepBot().map((e) => e.type));
    }
    const endSteps = steps.filter((s) => s.includes(d.events.end) && !s.includes(d.events.gameEnd));
    const afterEnd = steps.filter((s, i) => i > 0 && steps[i - 1].includes(d.events.end) && !steps[i - 1].includes(d.events.gameEnd));
    // The last deal either ends the game in the same step (the modal wrapper does) or rests too, its Continue then ending the game
    // (a final reckoning that waits for a click). Which it is belongs to the game, so it must be the same at every player count.
    const lastRests = !steps.some((s) => s.includes(d.events.end) && s.includes(d.events.gameEnd));
    if (LAST_RESTS === null) LAST_RESTS = lastRests;
    const deals = c.state[d.log].length; // a game of variable length (support.dealsRange) is checked against the deals it played
    const expected = deals - (lastRests ? 0 : 1);
    const dealing = afterEnd.filter(continues);
    check(`${label} ${n}p: the table plays to the end with no human (${dealsText(n)} deals)`, c.isFinished() && dealsOk(n, deals), `${deals}`);
    check(`${label} ${n}p: it rested at the deal end once per deal (the last deal too only when its Continue ends the game), the same at every player count`, rests === expected && lastRests === LAST_RESTS, `${rests} rests, expected ${expected}`);
    check(`${label} ${n}p: the step that ends a deal does not deal the next one`, endSteps.length === expected && endSteps.every((s) => !s.includes(d.events.start)));
    check(`${label} ${n}p: the very next step is the continue action: it deals the next deal, or after the last deal's rest it ends the game`, afterEnd.length === expected && dealing.length === deals - 1
      && afterEnd.every((s) => continues(s) || (lastRests && s.includes(d.events.gameEnd))), J(afterEnd));
    if (plain) check(`${label} ${n}p: the final state equals the modal-mode game's`, J(c.state) === plain.get(seed));
    check(`${label} ${n}p: no refused bot answers`, c.botRefusals === 0);
  }

  // B. humans at the table: the controller rests until the continue action is sent.
  if (!SOLO) {
    const c = createController({ seats: seatsWith(PP_COUNT, [0, 1]), seed: 'ph-h' });
    let guard = 0; let atEnd = false;
    while (!c.isFinished() && guard++ < 2000) {
      c.runBots();
      if (c.isDealEnd()) { atEnd = true; break; }
      if (c.isHumanTurn()) {
        if (c.needsHandoff()) c.reveal(c.toAct());
        c.play(c.legalActions()[0]);
      }
    }
    check(`${label} humans: the engine rests at the deal end`, atEnd && c.state.phase === d.endPhase && c.state[d.log].length === 1);
    const before = J(c.state);
    check(`${label} humans: it is a human turn, not a bot turn`, c.isHumanTurn() && !c.isBotTurn());
    check(`${label} humans: runBots() does nothing at the deal end`, c.runBots() === 0 && c.stepBot() === null && J(c.state) === before);
    check(`${label} humans: no hand-off cover is asked for at the deal end`, c.needsHandoff() === false);
    check(`${label} humans: the only legal action is the continue action`, J(c.legalActions()) === J([d.continueAction]));
    const refused = c.play({ type: 'play', card: support.NEVER_LEGAL });
    check(`${label} humans: a card play is refused at the deal end`, refused.ok === false && typeof refused.error === 'string' && J(c.state) === before);
    check(`${label} humans: a hand is still on show before Continue (the last human to act)`, c.shownSeat() !== null);
    const r = c.play(d.continueAction);
    check(`${label} humans: Continue is accepted and deals the next deal`, r.ok && r.events.some((e) => e.type === d.events.start) && c.state.phase !== d.endPhase && c.state[d.counter] === 1);
    check(`${label} humans: GF14, Continue forgets whose hand was on show`, c.shownSeat() === null);
    check(`${label} humans: GF14, a human leader now gets a cover (or a bot leads)`, c.isHumanTurn() ? c.needsHandoff() === true : c.isBotTurn());
  }

  // C. one human among bots: finishes, resting once per deal but the last.
  {
    const n = MAIN_COUNT;
    const c = createController({ seats: seatsWith(n, [0], MID_BOT), seed: 'ph-1h' });
    let rests = 0; let guard = 0; let seesOwn = true;
    while (!c.isFinished() && guard++ < 4000) {
      c.runBots();
      if (c.isDealEnd()) { rests++; if (c.shownSeat() !== 0) seesOwn = false; c.play(d.continueAction); } else if (c.isHumanTurn()) c.play(c.legalActions()[0]);
    }
    check(`${label} one human: a lone human sees their hand throughout`, seesOwn);
    check(`${label} one human: the game finishes, resting at each deal end (the last too only when its Continue ends the game)`, c.isFinished() && dealsOk(n, c.state[d.log].length) && rests === c.state[d.log].length - (LAST_RESTS ? 0 : 1), `${rests}`);
  }

  // D. the worker path at the deal end of an all-bot table: the bots answer through the port's own getBot.
  {
    const n = MIN_COUNT;
    const c = createController({ seats: allBots(n), seed: 'ph-w' });
    let guard = 0; let viaTask = 0; let ok = true;
    while (!c.isFinished() && guard++ < 4000) {
      const task = JSON.parse(J(c.botTask()));
      if (task.view.phase === d.endPhase) viaTask++;
      const rng = { s: task.rng.s };
      const action = game().bots.getBot(task.level).chooseAction(task.view, rng, { expired: () => false });
      if (!Array.isArray(c.applyBotResult(task, { action, rng }))) { ok = false; break; }
    }
    check(`${label} worker path: a game with deal-end rests finishes through botTask / applyBotResult`, ok && c.isFinished() && dealsOk(n, c.state[d.log].length) && viaTask === c.state[d.log].length - (LAST_RESTS ? 0 : 1), `${viaTask}`);
  }

  // E. the pass-and-play checks and the cover, in phase mode.
  if (SOLO) console.log(`  info: ${label}: one seat: the two-human deal-end, pass-and-play and cover checks are skipped`);
  if (!SOLO) passAndPlay(`${label} pass-and-play`, PP_COUNT, 'pp-phase');
  if (!SOLO) twoHumansShowRightHand(`${label} two humans + a bot`);
  coverAfterDealEnd(`${label} cover after Continue`);
}

if (REAL.dealEndMode === 'phase') {
  phaseSuite('phase mode (own)', null);
} else {
  // The game's deal end is a modal: cut it into a resting phase with the test wrapper (tests/kit/phase-port.mjs),
  // which reads the game's own event names from deal.events, so any vocabulary gets the phase-mode checks.
  const plain = new Map();
  for (const n of COUNTS) {
    const types = ['easy', MID_BOT, 'easy', MID_BOT, 'easy'];
    const c = createController({ seats: Array.from({ length: n }, (_, s) => ({ type: types[s % types.length] })), seed: `ph-${n}` });
    c.runBots();
    plain.set(`ph-${n}`, J(c.state));
    check(`modal ph-${n}p: isDealEnd() is never true`, !c.isDealEnd());
  }
  useGame(await makePhasePort());
  try { phaseSuite('phase mode (test wrapper)', plain); } finally { useGame(null); }
}

done();
