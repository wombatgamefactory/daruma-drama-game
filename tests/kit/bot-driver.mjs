// bot-driver.mjs - the bot driver (src/kit/bot-driver.js) and the Worker entry (src/kit/bot-worker.js)
// in Node. Kit test: never edited in a game.
// It reaches the game through the port (the adapter's game()), and nothing else of the game's.
//
// 1. The Hard-to-Medium fallback with the Worker BLOCKED (the case no shipped game tested): the
//    Worker's constructor throws, the decider falls to 'sync' at once, and the answer is the
//    FALLBACK bot's, not the search bot's. It is proved three ways on the game's own search level at
//    the most seats the game allows: the action and the advanced rng equal the fallback's from the same
//    rng state; the search bot, asked the same question, would have answered differently somewhere; and
//    each answer comes back in under 500 ms (a second search at that table would not).
// 2. A level with no fallback answers as itself. The rule is also proved on stub bots, so it does not
//    depend on how the game's Hard bot happens to play: fallback bot answers for a bot that names one,
//    the bot itself otherwise, null (never a hang) when the named fallback is not registered.
// 3. The driver against a mock Worker: the module Worker is built with the right URL, the message shape,
//    a reply, an error reply (null), a Worker error (everything in flight falls back), a timeout, a
//    postMessage failure, cancelAll (late replies ignored), no Worker at all, useWorker false.
// 4. A game played through the sync decider equals runBots(): for a level with no fallback exactly, for a
//    level with a fallback it equals the same game with the fallback bot in that seat.
// 5. The Worker entry (bot-worker.js) called as a browser would call it: answers { id, action, rng } with
//    the bot's advanced rng, { id, error } for a bad level or a throwing bot, takes its bots from the
//    port, and gives every bot ctx = { expired }: always false with no budget, true once the port's
//    bots.hardTimeBudgetMs has passed with one (GF11).
// Semantics: PERMANENTLY GREEN. Exit 1 on any failure.

import { game, useGame, GROUP_NAMES } from '../../src/kit/adapter.js';
import { createController } from '../../src/kit/controller.js';
import { createBotDecider } from '../../src/kit/bot-driver.js';
import { suite } from './lib.mjs';

const { check, done } = suite('bot-driver');
const J = (x) => JSON.stringify(x);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** Resolves with the promise's value, or with `fallback` if it has not settled after `ms`. */
const within = (promise, ms, fallback) => Promise.race([promise, sleep(ms).then(() => fallback)]);

useGame(null);
const realPort = await import('../../src/game/port.js');
const REAL = game();
const COUNTS = REAL.identity.playerCounts;
const MIN_COUNT = Math.min(...COUNTS);
const MAX_COUNT = Math.max(...COUNTS);
const bot = (level) => game().bots.getBot(level);
const LEVELS = REAL.bots.botLevels().map((l) => l.id);
const NO_EXPIRY = { expired: () => false };

function portWith(patch) {
  const out = {};
  for (const g of GROUP_NAMES) if (realPort[g] !== undefined) out[g] = realPort[g];
  return { ...out, ...patch };
}
/** The real port with extra bots by level id, and optional extra `bots` fields (a time budget). */
const stubPort = (extra, botFields = {}) => portWith({ bots: { ...realPort.bots, ...botFields, getBot: (level) => extra[level] || realPort.bots.getBot(level) } });
const stubBot = (id, fields) => ({ id, label: id, offered: false, chooseAction: () => ({ type: 'stub', who: id }), ...fields });
const stubTask = (level) => ({ seat: 0, level, view: { stub: true }, rng: { s: 7 }, stamp: 'stub' });

/** The Worker global, replaced for one case and restored after. */
async function withWorker(WorkerClass, fn) {
  const had = Object.prototype.hasOwnProperty.call(globalThis, 'Worker');
  const before = globalThis.Worker;
  if (WorkerClass === undefined) delete globalThis.Worker; else globalThis.Worker = WorkerClass;
  try { return await fn(); } finally { if (had) globalThis.Worker = before; else delete globalThis.Worker; }
}
class BlockedWorker { constructor() { throw new Error('Worker blocked'); } }

/** A Worker that records what it is given and answers as `behaviour` says. */
function mockWorker(behaviour) {
  class MockWorker {
    constructor(url, opts) {
      this.url = String(url); this.opts = opts; this.sent = []; this.terminated = false;
      MockWorker.last = this; MockWorker.count++;
      this.onmessage = null; this.onerror = null; this.onmessageerror = null;
    }
    postMessage(m) {
      this.sent.push(m);
      if (behaviour === 'throw') throw new Error('postMessage failed');
      if (behaviour === 'echo') queueMicrotask(() => this.onmessage({ data: { id: m.id, action: { type: 'mock', id: m.id }, rng: { s: m.rng.s + 1 } } }));
      if (behaviour === 'error-reply') queueMicrotask(() => this.onmessage({ data: { id: m.id, error: 'the bot threw' } }));
    }
    terminate() { this.terminated = true; }
  }
  MockWorker.count = 0;
  MockWorker.last = null;
  return MockWorker;
}

// ---------- 1. the game's own search level, Worker blocked ----------
{
  const hardLevel = LEVELS.includes('hard') ? 'hard' : LEVELS.find((id) => bot(id).fallback);
  if (LEVELS.includes('hard')) check("the 'hard' level names a fallback that is registered", typeof bot('hard').fallback === 'string' && LEVELS.includes(bot('hard').fallback), `${bot('hard').fallback}`);
  if (!hardLevel) {
    console.log('  no registered level names a fallback: part 1 skipped (part 2 still proves the rule on stub bots)');
  } else if (typeof bot(hardLevel).fallback !== 'string') {
    // Without a fallback the blocked Worker's main-thread path would run a second full search of the page's own: the freeze this guards.
    check(`Worker blocked: '${hardLevel}' names no fallback, so the main thread would answer with the search bot itself and could freeze the page`, false);
  } else {
    await withWorker(BlockedWorker, async () => {
      const n = MAX_COUNT;
      let decisions = 0; let wrong = 0; let wrongMode = 0; let differing = 0; let maxMs = 0; let firstWrong = '';
      for (let k = 0; k < 6 && !(differing >= 1 && decisions >= 3); k++) {
        const ctl = createController({ seats: Array.from({ length: n }, (_, i) => ({ type: i === 0 ? hardLevel : 'easy' })), seed: `bd-${k}` });
        const decider = createBotDecider();
        if (k === 0) check('a fresh decider is idle until the first decision', decider.mode === 'idle');
        let perGame = 0;
        while (ctl.isBotTurn() && perGame < 6) {
          if (ctl.botTask().level !== hardLevel) { ctl.stepBot(); continue; }
          const task = JSON.parse(J(ctl.botTask()));
          const t0 = performance.now();
          const res = await decider.decide(task);
          maxMs = Math.max(maxMs, performance.now() - t0);
          const fallbackBot = bot(bot(hardLevel).fallback);
          const rngFb = { s: task.rng.s };
          const want = { action: fallbackBot.chooseAction(task.view, rngFb, NO_EXPIRY), rng: rngFb };
          if (J(res) !== J(want)) { wrong++; firstWrong = firstWrong || `${J(res)} v ${J(want)}`; }
          if (decider.mode !== 'sync') wrongMode++;
          const rngHard = { s: task.rng.s };
          if (J(bot(hardLevel).chooseAction(task.view, rngHard, NO_EXPIRY)) !== J(want.action)) differing++;
          decisions++; perGame++;
          if (!Array.isArray(ctl.applyBotResult(task, res))) wrong++;
        }
        decider.cancelAll();
      }
      check(`Worker blocked: the decider is in 'sync' mode (${hardLevel}, ${n} seats)`, decisions > 0 && wrongMode === 0, `${wrongMode} of ${decisions}`);
      check(`Worker blocked: ${hardLevel} is answered by its fallback bot, action and rng, from the same rng state`, decisions > 0 && wrong === 0, `${wrong} of ${decisions}: ${firstWrong}`);
      check(`Worker blocked: the answer is not the search bot's (it would have answered differently in ${differing} of ${decisions} decisions)`, differing >= 1);
      check(`Worker blocked: every answer comes back in under 500 ms (slowest ${maxMs.toFixed(0)} ms)`, decisions > 0 && maxMs < 500);
    });
  }
}

// ---------- 2. the rule on its own: fallback if named, else itself, else null ----------
{
  useGame(stubPort({
    stubFast: stubBot('stubFast'),
    stubSlow: stubBot('stubSlow', { fallback: 'stubFast' }),
    stubSolo: stubBot('stubSolo', { chooseAction: (view, rng, ctx) => { rng.s = 4242; return { type: 'stub', who: 'stubSolo', expired: ctx.expired() }; } }),
    stubLost: stubBot('stubLost', { fallback: 'no-such-level' }),
  }));
  try {
    await withWorker(BlockedWorker, async () => {
      const d = createBotDecider();
      const slow = await d.decide(stubTask('stubSlow'));
      check('a bot that names a fallback is answered by the fallback bot, never by itself', slow && slow.action.who === 'stubFast' && d.mode === 'sync', J(slow));
      const solo = await d.decide(stubTask('stubSolo'));
      check('a bot with no fallback answers as itself, with the rng it advanced and a ctx that never expires', solo && solo.action.who === 'stubSolo' && solo.action.expired === false && solo.rng.s === 4242, J(solo));
      const lost = await d.decide(stubTask('stubLost'));
      check('a fallback that is not registered gives a failed answer (null) and does not hang', lost === null);
      const unknown = await d.decide(stubTask('no-such-level'));
      check('an unknown level gives a failed answer (null)', unknown === null);
      const rng = { s: 99 };
      const task = { ...stubTask('stubFast'), rng };
      await d.decide(task);
      check('the task\'s own rng object is never changed (the answer carries a copy)', rng.s === 99);
    });
    // no Worker global at all, and useWorker false
    await withWorker(undefined, async () => {
      const d = createBotDecider();
      const r = await d.decide(stubTask('stubSlow'));
      check('no Worker global: sync mode, answered by the fallback', d.mode === 'sync' && r.action.who === 'stubFast');
    });
    await withWorker(mockWorker('echo'), async () => {
      const d = createBotDecider({ useWorker: false });
      const r = await d.decide(stubTask('stubSlow'));
      check('useWorker false: sync mode even though a Worker exists, answered by the fallback', d.mode === 'sync' && r.action.who === 'stubFast');
    });
  } finally { useGame(null); }

  // the real level with no fallback
  const plain = LEVELS.find((id) => !bot(id).fallback);
  if (plain) {
    await withWorker(BlockedWorker, async () => {
      const n = MIN_COUNT;
      const ctl = createController({ seats: Array.from({ length: n }, (_, i) => ({ type: i === 0 ? plain : 'easy' })), seed: 'plain' });
      const d = createBotDecider();
      const task = JSON.parse(J(ctl.botTask()));
      const rng = { s: task.rng.s };
      const want = { action: bot(task.level).chooseAction(task.view, rng, NO_EXPIRY), rng };
      const got = await d.decide(task);
      check(`a level with no fallback (${plain}) answers as itself`, task.level === plain && J(got) === J(want) && d.mode === 'sync');
    });
  }
}

// ---------- 3. the driver against a mock Worker ----------
{
  useGame(stubPort({ stubFast: stubBot('stubFast'), stubSlow: stubBot('stubSlow', { fallback: 'stubFast' }) }));
  try {
    // a normal exchange
    {
      const W = mockWorker('echo');
      await withWorker(W, async () => {
        const d = createBotDecider();
        const task = stubTask('stubSlow');
        const r1 = await d.decide(task);
        const r2 = await d.decide(task);
        const w = W.last;
        check('mock Worker: built once, as a module Worker on bot-worker.js', W.count === 1 && w.url.endsWith('/bot-worker.js') && w.opts && w.opts.type === 'module');
        check('mock Worker: the message is { id, level, view, rng }, ids rising', w.sent.length === 2 && J(Object.keys(w.sent[0])) === J(['id', 'level', 'view', 'rng']) && w.sent[0].level === 'stubSlow' && w.sent[1].id > w.sent[0].id && J(w.sent[0].view) === J(task.view));
        check('mock Worker: the reply is passed on as { action, rng } and the mode is worker', r1.action.type === 'mock' && r1.rng.s === 8 && r2.action.id === w.sent[1].id && d.mode === 'worker');
        d.cancelAll();
      });
    }
    // an error reply is a failed answer, not a fall back
    {
      await withWorker(mockWorker('error-reply'), async () => {
        const d = createBotDecider();
        const r = await d.decide(stubTask('stubSlow'));
        check('mock Worker: an error reply is a failed answer (null) and the Worker stays in use', r === null && d.mode === 'worker');
        d.cancelAll();
      });
    }
    // a Worker error: everything in flight falls back, the Worker is terminated, the mode is sync for good
    {
      const W = mockWorker('silent');
      await withWorker(W, async () => {
        const d = createBotDecider();
        const a = d.decide(stubTask('stubSlow'));
        const b = d.decide(stubTask('stubSlow'));
        await sleep(5);
        W.last.onerror(new Error('boom'));
        const [ra, rb] = await Promise.all([within(a, 500, 'hung'), within(b, 500, 'hung')]);
        check('mock Worker: a Worker error answers every request in flight with the fallback bot', ra && rb && ra.action.who === 'stubFast' && rb.action.who === 'stubFast');
        check('mock Worker: after a Worker error the Worker is terminated and the mode is sync for good', W.last.terminated === true && d.mode === 'sync');
        const later = await d.decide(stubTask('stubSlow'));
        check('mock Worker: later decisions are answered on the main thread by the fallback', later.action.who === 'stubFast' && W.count === 1);
      });
    }
    // messageerror behaves the same
    {
      const W = mockWorker('silent');
      await withWorker(W, async () => {
        const d = createBotDecider();
        const a = d.decide(stubTask('stubSlow'));
        await sleep(5);
        W.last.onmessageerror(new Error('bad message'));
        const ra = await within(a, 500, 'hung');
        check('mock Worker: a message error also falls back', ra && ra.action.who === 'stubFast' && d.mode === 'sync');
      });
    }
    // a timeout: nobody answers in time
    {
      const W = mockWorker('silent');
      await withWorker(W, async () => {
        const d = createBotDecider({ timeoutMs: 40 });
        const t0 = performance.now();
        const r = await within(d.decide(stubTask('stubSlow')), 1500, 'hung');
        const ms = performance.now() - t0;
        check('mock Worker: a silent Worker times out into the fallback bot, then stays in sync mode', r && r.action && r.action.who === 'stubFast' && d.mode === 'sync' && W.last.terminated && ms >= 30 && ms < 1000, `${J(r)} after ${ms.toFixed(0)} ms`);
      });
    }
    // postMessage fails
    {
      const W = mockWorker('throw');
      await withWorker(W, async () => {
        const d = createBotDecider();
        const r = await within(d.decide(stubTask('stubSlow')), 1000, 'hung');
        check('mock Worker: a postMessage that throws falls back at once', r && r.action && r.action.who === 'stubFast' && d.mode === 'sync');
      });
    }
    // cancelAll: late replies are ignored and the decider keeps working
    {
      const W = mockWorker('silent');
      await withWorker(W, async () => {
        const d = createBotDecider({ timeoutMs: 60000 });
        const pendingAnswer = d.decide(stubTask('stubSlow'));
        await sleep(5);
        const id = W.last.sent[0].id;
        d.cancelAll();
        let threw = false;
        try { W.last.onmessage({ data: { id, action: { type: 'late' }, rng: { s: 1 } } }); } catch { threw = true; }
        const outcome = await within(pendingAnswer, 60, 'never');
        check('cancelAll: a late reply is ignored (no error, the old request never answers)', !threw && outcome === 'never');
        const next = d.decide(stubTask('stubSlow'));
        await sleep(5);
        const id2 = W.last.sent[1].id;
        W.last.onmessage({ data: { id: id2, action: { type: 'fresh' }, rng: { s: 2 } } });
        const r = await within(next, 500, 'hung');
        check('cancelAll: the decider answers new requests afterwards, in worker mode', r && r.action.type === 'fresh' && d.mode === 'worker');
        d.cancelAll();
      });
    }
  } finally { useGame(null); }
}

// ---------- 4. a game played through the sync decider equals runBots() ----------
{
  const n = MIN_COUNT;
  const viaDecider = async (seats, seed) => {
    const ctl = createController({ seats, seed });
    const d = createBotDecider({ useWorker: false });
    let guard = 0; let refused = 0;
    while (ctl.isBotTurn() && guard++ < 5000) {
      const task = JSON.parse(J(ctl.botTask()));
      const res = await d.decide(task);
      if (!Array.isArray(ctl.applyBotResult(task, res))) refused++;
    }
    return { ctl, refused };
  };
  for (const level of LEVELS) {
    const seatsFor = (type) => Array.from({ length: n }, (_, i) => ({ type: i === 0 ? type : 'easy' }));
    const fb = bot(level).fallback;
    const { ctl, refused } = await viaDecider(seatsFor(level), `via-${level}`);
    const ref = createController({ seats: seatsFor(fb || level), seed: `via-${level}` });
    ref.runBots();
    check(`sync decider, level ${level}: the game equals runBots()${fb ? ` with ${fb} in that seat` : ''}`, ctl.isFinished() && refused === 0 && J(ctl.state) === J(ref.state));
  }
}

// ---------- 5. the Worker entry, called as a browser calls it ----------
{
  const posted = [];
  const hadSelf = Object.prototype.hasOwnProperty.call(globalThis, 'self');
  const selfBefore = globalThis.self;
  globalThis.self = { onmessage: null, postMessage: (m) => posted.push(m) };
  try {
    await import('../../src/kit/bot-worker.js'); // setting self.onmessage is all it does at load
    const handler = globalThis.self.onmessage;
    check('bot-worker: loading it sets self.onmessage and reads nothing from the game yet', typeof handler === 'function' && posted.length === 0);
    const send = (data) => { posted.length = 0; handler({ data }); return posted[0]; };

    // the real bots
    const ctl = createController({ seats: Array.from({ length: MIN_COUNT }, () => ({ type: 'easy' })), seed: 'bw' });
    const task = JSON.parse(J(ctl.botTask()));
    const rng = { s: task.rng.s };
    const want = { action: bot('easy').chooseAction(task.view, rng, NO_EXPIRY), rng };
    const rngBefore = task.rng.s;
    const reply = send({ id: 7, level: 'easy', view: task.view, rng: task.rng });
    check('bot-worker: answers { id, action, rng } with the bot\'s action and advanced rng', reply && reply.id === 7 && J(reply.action) === J(want.action) && J(reply.rng) === J(want.rng) && !('error' in reply), J(reply));
    check('bot-worker: the request\'s rng is left as it was (the bot works on a copy)', task.rng.s === rngBefore && reply.rng.s !== undefined);
    const bad = send({ id: 8, level: 'no-such-level', view: task.view, rng: task.rng });
    check('bot-worker: an unknown level is answered { id, error }', bad && bad.id === 8 && typeof bad.error === 'string' && !('action' in bad), J(bad));

    // the port's bots, and the ctx (GF11)
    const probe = {
      ...stubBot('probe'),
      chooseAction(view, r, ctx) {
        const first = ctx.expired();
        const until = performance.now() + 60;
        while (performance.now() < until) { /* wait past a small budget */ }
        return { type: 'probe', keys: Object.keys(ctx).join(), first, later: ctx.expired() };
      },
    };
    const thrower = stubBot('thrower', { chooseAction: () => { throw new Error('boom'); } });
    useGame(stubPort({ probe, thrower })); // no budget
    const none = send({ id: 1, level: 'probe', view: {}, rng: { s: 1 } });
    check('bot-worker: bots come from the port (a level only the port knows is answered)', none && none.id === 1 && none.action && none.action.type === 'probe', J(none));
    check('bot-worker: ctx is { expired } and, with no time budget, never expires (GF11)', none && none.action.keys === 'expired' && none.action.first === false && none.action.later === false, J(none));
    const err = send({ id: 2, level: 'thrower', view: {}, rng: { s: 1 } });
    check('bot-worker: a bot that throws is answered { id, error: message }', err && err.id === 2 && err.error === 'boom' && !('action' in err), J(err));
    useGame(stubPort({ probe }, { hardTimeBudgetMs: 25 }));
    const timed = send({ id: 3, level: 'probe', view: {}, rng: { s: 1 } });
    check('bot-worker: with bots.hardTimeBudgetMs, expired() is false at first and true once the budget has passed (GF11)', timed && timed.action.first === false && timed.action.later === true, J(timed));
    useGame(stubPort({ probe }, { hardTimeBudgetMs: 5000 }));
    const roomy = send({ id: 4, level: 'probe', view: {}, rng: { s: 1 } });
    check('bot-worker: a budget not yet spent leaves expired() false', roomy && roomy.action.later === false, J(roomy));
  } finally {
    useGame(null);
    if (hadSelf) globalThis.self = selfBefore; else delete globalThis.self;
  }
}

done();
