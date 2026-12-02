// controller.mjs - drives src/ui/controller.js in Node with scripted "human" choices:
// a full 4-seat human-v-Easy game, a 3-human pass-and-play game (hand-off rule, including the
// simultaneous first fall), an all-bot game, refusals, the worker path and the bot failure cap.
// Semantics: PERMANENTLY GREEN. Exit 1 on any failure.

import { createController, MAX_BOT_FAILURES } from '../src/ui/controller.js';
import { registerBot, getBot } from '../src/bots/index.js';
import { makeRng, rngPick } from '../src/engine/index.js';
import { suite, conservation } from './lib.mjs';

const { check, done } = suite('controller');

/** Scripted human: tries an illegal card first when there is one, then a random legal action. */
function humanTurn(ctl, rng, stats) {
  const legal = ctl.legalActions();
  const hand = ctl.state.hands[ctl.toAct()];
  const illegal = hand.find((c) => !legal.some((a) => a.card === c));
  if (illegal) {
    const res = ctl.play({ type: legal[0].type, card: illegal });
    if (!res.ok && res.error) stats.refusalMessages++;
    else stats.badAccept++;
  }
  const res = ctl.play(rngPick(rng, legal));
  if (!res.ok) stats.badRefuse++;
  stats.turns++;
}

// ---------- 4 seats: one human v three Easy bots ----------
{
  const ctl = createController({ seats: [{ type: 'human' }, { type: 'easy' }, { type: 'easy' }, { type: 'easy' }], seed: 11 });
  const rng = makeRng('h1');
  const stats = { refusalMessages: 0, badAccept: 0, badRefuse: 0, turns: 0 };
  let changes = 0;
  let shownOk = true;
  ctl.subscribe(() => changes++);
  let guard = 0;
  while (!ctl.isFinished() && guard++ < 500) {
    ctl.runBots();
    if (ctl.isHumanTurn()) {
      if (ctl.shownSeat() !== 0 || ctl.needsHandoff()) shownOk = false;
      humanTurn(ctl, rng, stats);
    }
  }
  check('human v 3 Easy: the game finishes', ctl.isFinished() && ctl.state.result !== null && ctl.state.handLog.length === 4);
  check('human v 3 Easy: one human sees their own hand and never needs a hand-off', shownOk);
  check('human v 3 Easy: illegal cards are refused with a message', stats.refusalMessages > 0 && stats.badAccept === 0, `${stats.refusalMessages}`);
  check('human v 3 Easy: legal actions are accepted', stats.badRefuse === 0 && stats.turns > 10);
  check('human v 3 Easy: zero refused bot proposals', ctl.botRefusals === 0);
  check('human v 3 Easy: subscribers are notified', changes > 0);
  check('human v 3 Easy: the log has the start, hands, tricks and the result', ctl.log[0].event.type === 'game-started' && ctl.log.some((l) => l.event.type === 'trick-won') && ctl.log[ctl.log.length - 1].event.type === 'game-over');
  check('human v 3 Easy: the lone human is called "You" in the log', ctl.log.some((l) => /^You (win|lead|play)/.test(l.text)));
  check('human v 3 Easy: no action when nobody may act', ctl.play({ type: 'play', card: 'red-1' }).ok === false && ctl.stepBot() === null);
}

// ---------- learner option: autoPlayForced false (the setup screen's default) ----------
{
  const ctl = createController({ seats: [{ type: 'human' }, { type: 'easy' }, { type: 'easy' }, { type: 'easy' }], seed: 11, autoPlayForced: false });
  const rng = makeRng('h2');
  const stats = { refusalMessages: 0, badAccept: 0, badRefuse: 0, turns: 0 };
  let guard = 0;
  while (!ctl.isFinished() && guard++ < 800) {
    ctl.runBots();
    if (ctl.isHumanTurn()) humanTurn(ctl, rng, stats);
  }
  const autoHuman = ctl.log.filter((l) => l.event.type === 'card-played' && l.event.seat === 0 && l.event.auto).length;
  check('autoPlayForced false: the game finishes and the human seat is manual', ctl.isFinished() && ctl.autoPlayForced === false && ctl.state.manualSeats.join() === '0');
  check('autoPlayForced false: no human card is auto-played; the human is asked for forced cards too', autoHuman === 0 && stats.badRefuse === 0 && stats.turns >= 40, `auto ${autoHuman}, turns ${stats.turns}`);
  const def = createController({ seats: [{ type: 'human' }, { type: 'easy' }, { type: 'easy' }], seed: 3 });
  check('autoPlayForced defaults to true in the controller (no manual seats)', def.autoPlayForced === true && def.state.manualSeats.length === 0);
}

// ---------- 3 humans, pass-and-play ----------
{
  const ctl = createController({ seats: [{ type: 'human', name: 'Ann' }, { type: 'human', name: 'Bo' }, { type: 'easy' }, { type: 'human', name: 'Cy' }], seed: 'pp' });
  const rng = makeRng('pp');
  const stats = { refusalMessages: 0, badAccept: 0, badRefuse: 0, turns: 0 };
  let handoffs = 0; let fallHandoffs = 0; let leak = false; let guard = 0;
  while (!ctl.isFinished() && guard++ < 1000) {
    ctl.runBots();
    if (!ctl.isHumanTurn()) continue;
    const seat = ctl.toAct();
    if (ctl.needsHandoff()) {
      handoffs++;
      if (ctl.state.phase === 'fall') fallHandoffs++;
      if (ctl.shownSeat() === seat) leak = true;
      ctl.reveal(seat);
    }
    if (ctl.needsHandoff() || ctl.shownSeat() !== seat) leak = true;
    humanTurn(ctl, rng, stats);
  }
  check('pass-and-play: the game finishes', ctl.isFinished());
  check('pass-and-play: a hand-off happens before each new human\'s decision', handoffs > 20, `${handoffs}`);
  check('pass-and-play: the simultaneous first fall hands off between humans (3 per hand)', fallHandoffs >= 12, `${fallHandoffs}`);
  check('pass-and-play: a hand is never shown before its owner confirms', !leak);
  check('pass-and-play: names from setup are used', ctl.names[0] === 'Ann' && ctl.log.some((l) => /Ann|Bo|Cy/.test(l.text)));
}

// ---------- two seats (02/12/2026): one human v a bot, and two humans passing the device ----------
{
  const ctl = createController({ seats: [{ type: 'human' }, { type: 'medium' }], seed: 'two-1' });
  const rng = makeRng('two-1');
  const stats = { refusalMessages: 0, badAccept: 0, badRefuse: 0, turns: 0 };
  let guard = 0; let shownOk = true;
  while (!ctl.isFinished() && guard++ < 500) {
    ctl.runBots();
    if (ctl.isHumanTurn()) { if (ctl.shownSeat() !== 0 || ctl.needsHandoff()) shownOk = false; humanTurn(ctl, rng, stats); }
  }
  check('human v 1 Medium: the game finishes after 4 hands, with a result for two seats', ctl.isFinished() && ctl.state.handLog.length === 4 && ctl.state.result.ranking.length === 2 && conservation(ctl.state).ok);
  check('human v 1 Medium: no hand-off, illegal cards refused, zero refused bot proposals, the human is "You"', shownOk && stats.refusalMessages > 0 && stats.badAccept === 0 && stats.badRefuse === 0 && ctl.botRefusals === 0 && ctl.log.some((l) => /^You (win|lead|play)/.test(l.text)));
  const pp = createController({ seats: [{ type: 'human', name: 'Ann' }, { type: 'human', name: 'Bo' }], seed: 'two-pp' });
  const rng2 = makeRng('two-pp');
  const st2 = { refusalMessages: 0, badAccept: 0, badRefuse: 0, turns: 0 };
  let handoffs = 0; let fallHandoffs = 0; let leak = false; let g2 = 0;
  while (!pp.isFinished() && g2++ < 1000) {
    pp.runBots();
    if (!pp.isHumanTurn()) continue;
    const seat = pp.toAct();
    if (pp.needsHandoff()) { handoffs++; if (pp.state.phase === 'fall') fallHandoffs++; if (pp.shownSeat() === seat) leak = true; pp.reveal(seat); }
    if (pp.needsHandoff() || pp.shownSeat() !== seat) leak = true;
    humanTurn(pp, rng2, st2);
  }
  check('2 humans pass-and-play: the game finishes (4 hands) with a hand-off before every decision and no hand shown early', pp.isFinished() && pp.state.handLog.length === 4 && handoffs > 20 && !leak, `${handoffs}`);
  check('2 humans pass-and-play: the simultaneous first fall hands off between the two (2 a hand)', fallHandoffs >= 6, `${fallHandoffs}`);
}

// ---------- all bots, 5 seats, with a variant ----------
{
  const ctl = createController({ seats: Array.from({ length: 5 }, () => ({ type: 'easy' })), seed: 'bots', rules: { LINE_LIMIT: '2' } });
  ctl.runBots();
  check('all bots: the game plays to the end with no human input', ctl.isFinished() && ctl.state.rulesCode === 'line-2' && conservation(ctl.state).ok);
  check('all bots: nobody\'s hand is shown', ctl.shownSeat() === null && !ctl.needsHandoff());
}

// ---------- worker path: botTask / applyBotResult ----------
{
  const ctl = createController({ seats: [{ type: 'easy' }, { type: 'easy' }, { type: 'easy' }], seed: 'w' });
  let guard = 0; let staleOk = true;
  while (!ctl.isFinished() && guard++ < 1000) {
    const task = JSON.parse(JSON.stringify(ctl.botTask()));
    const rng = { s: task.rng.s };
    const action = getBot(task.level).chooseAction(task.view, rng);
    const r = ctl.applyBotResult(task, { action, rng });
    if (!Array.isArray(r)) staleOk = false;
    if (!ctl.isFinished() && ctl.applyBotResult(task, { action, rng }) !== 'stale') staleOk = false;
  }
  check('worker path: a game finishes through botTask / applyBotResult; an old answer is stale', ctl.isFinished() && staleOk);
}

// ---------- the failure cap ----------
{
  registerBot({ id: 'broken', label: 'Broken', offered: false, chooseAction: () => ({ type: 'play', card: 'nope' }) });
  const ctl = createController({ seats: [{ type: 'broken' }, { type: 'easy' }, { type: 'easy' }], seed: 'cap' });
  ctl.runBots();
  check(`failure cap: a bot refused ${MAX_BOT_FAILURES} times in a row still lets the game finish`, ctl.isFinished() && ctl.botRefusals > 0);
  check('unknown bot levels are refused at setup', (() => { try { createController({ seats: [{ type: 'nobody' }, { type: 'easy' }, { type: 'easy' }], seed: 1 }); return false; } catch { return true; } })());
}

done();
