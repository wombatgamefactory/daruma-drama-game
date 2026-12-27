// ui-browser.mjs - the kit's shell checks in the real page (headless Chromium). Kit suite: never edited in a game.
//
// It drives the page the kit builds (src/kit/app.js) and reaches the game only through src/game/port.js (adapter.js
// game()) and tests/game-support.mjs (handSize, dealsPerGame or dealsRange through deals.mjs, SWITCH, humanStep and STORED_NAMES among them):
//   landing        the setup page: title, hook, strip, seat menu, rule-book link, Playtest panel (none when the game has no
//                  switches), seat counts, default names, the How to play dialog
//   human          one human against bots to the end, the typed name, Continue at each deal end, Play again
//   levels         every bot level the page offers, at the player counts
//   bots           bot v bot with and without the Worker, Watch the bots, Hard with the Worker blocked (no main-thread gap),
//                  and the bot Worker's start time, printed as an info line
//   pass           pass-and-play: a cover first, nothing of the game under it, no report button, a cover after each deal end
//   switches       a game under a Playtest switch, and GF15 (the table is as wide with a switch on as with none)
//   phase          the kit's phase mode in a browser: the game's own when its deal end is an engine phase, else the same
//                  page on a scratch copy whose port is wrapped by tests/kit/phase-port.mjs
//   options        kit 2.1's optional fields (setup extras, a per-turn option with engine.cardAction, ui.onFrame) on a scratch
//                  copy whose port is wrapped by tests/kit/options-port.mjs
//   free           kit 2.2: a bot that takes two free actions in a row, so two decisions share a stamp (a scratch copy wrapped by
//                  tests/kit/free-port.mjs): the watched game must still reach its end, with one question out at a time
//   motion, responsive, keyboard, touch, dialog, top
//   console        no console error, warning, failed request or HTTP 4xx in the whole run
// What is the game's own (its table, hints, seats, staged tricks, rule-named checks) is in the game's own file, listed in
// support.GAME_BROWSER_SUITES.ui, which this suite runs when it has finished. Flags: --require (exit 1 without
// Playwright), --part=a,b (only those sections), --kit-only (do not run the game's own browser suites).
// A game with one seat (kit 2.2): pass-and-play checks are skipped with an info line, the game's own decisions are made
// while waiting for a card (support.humanStep), and the end frame is checked for having no ranking.
// Screenshots go to a fresh folder under the system temp folder (the path is printed).
// Run: node tests/kit/ui-browser.mjs [--require] [--part=landing,human] [--kit-only]

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { suite } from './lib.mjs';
import { requireChromium, serveRepo, partFilter, runGameSuites } from './browser-lib.mjs';
import * as support from '../game-support.mjs';
import { minDeals } from './deals.mjs';
import {
  pageKit, G, COUNTS, MIN_N, MAX_N, MAIN_N, MID_N, WORD, SWITCH, VARIANTS, rulesWith, switchCode, rulesWordsFor, plain, makePhaseSiteCopy, makeOptionsSiteCopy,
  SOLO, ranked, waitForTurn, copiesOf, cardGone, makeFreeSiteCopy,
} from './page-kit.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TESTS = path.join(ROOT, 'tests');
const SHOTS = fs.mkdtempSync(path.join(os.tmpdir(), 'card-game-ui-shots-'));
const { check, done } = suite('ui-browser');
const part = partFilter();
const info = (s) => console.log(`  info: ${s}`);

const chromium = await requireChromium('ui-browser');
const { base: BASE, close } = await serveRepo(ROOT);
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const tokensLeft = /\{\{[A-Z_]+\}\}/.test(html);
const browser = await chromium.launch();
const problems = [];
const K = pageKit({ browser, base: BASE, problems, shots: SHOTS });
const { newPage, shot, tryClick, tryPress, overflow, setup, humanStep, playHuman, newStats, finishBots } = K;
const levels = await K.levelsOffered();
console.log(`bot levels offered: ${levels.join(', ')}`);
const realLevels = levels.filter((l) => ['easy', 'medium', 'hard'].includes(l));
const types = (n, first, rest = first) => Array.from({ length: n }, (_, i) => (i === 0 ? first : rest));
const checkedCount = (page) => page.$eval('input[name=players]:checked', (e) => Number(e.value));

// ---------- landing ----------
if (part('landing')) {
  const page = await newPage();
  await page.goto(`${BASE}?seed=1`);
  await page.waitForSelector('#setup-form');
  check('landing: title is the game name', (await page.title()) === G.identity.name, await page.title());
  check('landing: the hook is the tagline', (await page.textContent('.hero__hook')) === G.identity.tagline);
  {
    const strip = typeof G.setup.strip === 'function' ? G.setup.strip() : G.setup.strip;
    const text = await page.textContent('.stats');
    let at = -1; let ok = strip.length > 0;
    for (const item of strip) {
      const v = text.indexOf(String(item.value), at + 1);
      const l = v < 0 ? -1 : text.indexOf(String(item.label), v);
      if (v < 0 || l < 0) { ok = false; break; }
      at = l;
    }
    check('landing: the at-a-glance strip shows every setup.strip value and label, in order', ok, text.replace(/\s+/g, ' '));
  }
  {
    const opts = await page.$$eval(`select[name=type${SOLO ? 0 : 1}] option`, (o) => o.map((x) => ({ value: x.value, disabled: x.disabled })));
    const values = opts.map((o) => o.value);
    const offered = G.bots.botLevels().filter((l) => l.offered !== false).map((l) => l.id);
    const hidden = G.bots.botLevels().filter((l) => l.offered === false).map((l) => l.id);
    check('landing: Human and the three bot levels are on the menu, simulator bots are not', ['human', 'easy', 'medium', 'hard'].every((v) => values.includes(v)) && hidden.every((id) => !values.includes(id)), values.join(','));
    check('landing: every level the registry offers can be picked, and one it does not offer is disabled', offered.every((id) => opts.some((o) => o.value === id && !o.disabled)) && opts.filter((o) => o.value !== 'human' && !offered.includes(o.value)).every((o) => o.disabled), JSON.stringify(opts));
  }
  if (SOLO) {
    // (the kit's own elements and sentence: a game's fields may have hints, legends and a class "players" of their own)
    check('landing: one seat: no pass-and-play hint, and a Watch the bot button', (await page.locator('#setup-form .hint', { hasText: 'Set every seat to a bot' }).count()) === 0 && (await page.textContent('#watch')).trim() === 'Watch the bot');
    check('landing: one seat: no player count, seat legend, Player select or name box on show (the controls stay in the form)',
      (await page.locator('#setup-form > fieldset.players:visible, .seatform > legend, select[name=type0]:visible, input[name=name0]:visible').count()) === 0
      && (await page.locator('select[name=type0]').count()) === 1 && (await page.locator('input[name=players]:checked').count()) === 1);
  } else check('landing: hint to watch bots, and a Watch the bots button', /Set every seat to a bot to watch a game/.test(await page.textContent('.hint')) && (await page.locator('#watch').count()) === 1);
  if (G.identity.defaultNames.length) {
    const want = G.identity.defaultNames.slice(0, G.identity.maxSeats);
    const got = await page.$$eval('input[name^=name]', (e, k) => e.slice(0, k).map((x) => x.value), want.length);
    check('landing: the seat boxes are pre-filled with identity.defaultNames, and editable', JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
  } else {
    check('landing: with no default names the seat boxes start empty', (await page.$$eval('input[name^=name]', (e) => e.every((x) => x.value === ''))));
  }
  if (G.identity.rulebookUrl) {
    const href = await page.getAttribute('a[data-action=rulebook]', 'href');
    const r = await page.request.get(BASE + href);
    check('landing: the rule book link answers 200', href === G.identity.rulebookUrl && r.status() === 200, `${href} ${r.status()}`);
    check('landing: the rule book link opens in a new tab with noopener', (await page.getAttribute('a[data-action=rulebook]', 'target')) === '_blank' && /noopener/.test(await page.getAttribute('a[data-action=rulebook]', 'rel')));
  } else {
    check('landing: no rule-book link when identity.rulebookUrl is empty', (await page.locator('a[data-action=rulebook]').count()) === 0);
  }
  if (VARIANTS.length) {
    check('landing: Playtest rules collapsed, no note', (await page.locator('#rules-panel').count()) === 1 && !(await page.$eval('#rules-panel', (d) => d.open)) && !(await page.isVisible('#rules-note')));
    await page.evaluate(() => { document.getElementById('rules-panel').open = true; });
    const players = await checkedCount(page);
    const visible = VARIANTS.filter((v) => !v.onlyFor || v.onlyFor.includes(players)).length;
    check(`landing: one visible switch per VARIANTS row that applies at ${players} players`, (await page.locator('.rule:visible').count()) === visible);
    const v0 = (SWITCH && VARIANTS.find((v) => v.name === SWITCH.name)) || VARIANTS[0];
    const other = SWITCH && SWITCH.name === v0.name ? SWITCH.value : v0.values.find((x) => x !== v0.default);
    await page.check(`input[name=players][value="${v0.onlyFor ? v0.onlyFor[0] : players}"]`);
    await page.selectOption(`select[name="rule-${v0.name}"]`, other);
    const rules = rulesWith(v0.name, other);
    const code = G.engine.rulesCode(G.engine.resolveVariants(rules), v0.onlyFor ? v0.onlyFor[0] : players);
    const want = typeof G.ui.rulesText === 'function' ? `Playtest rules are on (${rulesWordsFor(rules, code)})` : `Non-standard rules are on (${code})`;
    const note = (await page.isVisible('#rules-note')) ? (await page.textContent('#rules-note')) : '';
    check('landing: a non-standard switch shows the visible note, in the game\'s words or with its code', note.startsWith(want), `${note.slice(0, 80)} | wanted ${want}`);
    await page.click('[data-action=reset-rules]');
    check('landing: Standard rules resets and clears the note', !(await page.isVisible('#rules-note')) && (await page.inputValue(`select[name="rule-${v0.name}"]`)) === v0.default);
  } else {
    check('landing: a game with no switches has no Playtest panel and no rules note', (await page.locator('#rules-panel, #rules-note, .rule').count()) === 0);
    info('this game has no Playtest switches (VARIANTS is empty): the switch checks are skipped');
  }
  check('landing: a radio per player count the game offers, and no other', (await page.locator('input[name=players]').count()) === COUNTS.length && (await page.$$eval('input[name=players]', (e) => e.map((x) => Number(x.value)))).every((v) => COUNTS.includes(v)));
  for (const n of COUNTS) {
    await page.check(`input[name=players][value="${n}"]`);
    const shown = SOLO && typeof G.setup.seatFieldsHtml !== 'function' ? 0 : n; // one seat with no fields of the game's own: no seat box at all
    check(`landing: ${n} players shows ${shown} seats`, (await page.locator('.seatform:visible').count()) === shown);
  }
  // kit 2.1.2: one player count is plain text, several are a segmented control
  const segSpan = await page.$eval('.players .seg span', (e) => { const c = getComputedStyle(e); return { border: parseFloat(c.borderTopWidth), bg: c.backgroundColor }; });
  if (SOLO) info('one seat: the Players fieldset is hidden (checked above), so its look is not checked');
  else if (COUNTS.length === 1) check('landing: a game with one player count shows it as plain text (no border, no fill, the radio out of the tab order)', (await page.locator('.players--fixed').count()) === 1 && segSpan.border === 0 && /rgba\(0, 0, 0, 0\)|transparent/.test(segSpan.bg) && (await page.getAttribute('input[name=players]', 'tabindex')) === '-1', JSON.stringify(segSpan));
  else check('landing: a game with several player counts keeps the segmented control (a bordered choice per count)', (await page.locator('.players--fixed').count()) === 0 && segSpan.border > 0, JSON.stringify(segSpan));
  if (!tokensLeft) check('landing: og:url is the published address', (await page.$eval('meta[property="og:url"]', (m) => m.content)) === G.identity.publishUrl);
  check('landing: the favicon is declared and loads', (await (await page.request.get(`${BASE}assets/favicon.png`)).status()) === 200 && (await page.getAttribute('link[rel=icon]', 'href')) === 'assets/favicon.png');
  check('landing: a bug button is on the body', (await page.locator('body > #bug-button').count()) === 1);
  await shot(page, 'landing-1280');
  await page.click('[data-action=open-rules]');
  const how = plain(G.setup.howToPlayHtml({ ...G.engine.DEFAULT_RULES })).slice(0, 80);
  const dlg = (await page.textContent('.dialog')).replace(/\s+/g, ' ');
  check('landing: the How to play dialog opens and holds the game\'s How to play', (await page.locator('.dialog').count()) === 1 && dlg.includes(how), how);
  await page.keyboard.press('Escape');
  check('landing: Escape closes the dialog', (await page.locator('.dialog').count()) === 0);
  await page.close();
}

// ---------- human v Easy, to the end ----------
if (part('human')) {
  const n = MAIN_N;
  const page = await newPage();
  await setup(page, { players: n, names: ['Harbour'], types: types(n, 'human', 'easy') });
  await waitForTurn(page);
  check(`${n}p: the hand holds support.handSize(${n}) cards`, (await page.locator('.hand .card').count()) === support.handSize(n));
  check(`${n}p: the hand box has the hint line and the note (the markup contract)`, (await page.locator('#preview').count()) === 1 && (await page.locator('#note').count()) === 1);
  await shot(page, 'start-1280');
  {
    const first = page.locator('.hand .card.is-legal').first();
    const id = await first.getAttribute('data-card');
    const had = await copiesOf(page, id);
    await first.click();
    check(`${n}p: playing a card takes it out of the hand`, await cardGone(page, id, had), id);
  }
  // the first deal end must show its Continue (#continue) within a minute; without it nothing below can run
  const pre = newStats();
  const t0 = Date.now();
  let continueSeen = false;
  while (Date.now() - t0 < 60000 && !(await page.locator('.end--game').count())) {
    if (await page.locator('#continue').count()) { continueSeen = true; break; }
    await humanStep(page, pre);
  }
  // kit 2.2: a one-seat game of one deal may go straight to its game-end frame, with no deal-end frame before it
  const oneDeal = !continueSeen && SOLO && minDeals(n) === 1 && (await page.locator('.end--game').count()) === 1;
  if (oneDeal) info(`one seat, one ${WORD}: the game went straight to its end frame, with no ${WORD}-end frame`);
  check(`${n}p: the first ${WORD} end shows its Continue button (#continue)`, continueSeen || oneDeal, `${pre.plays} cards played, no #continue after ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  if (!continueSeen && !oneDeal) await page.close(); // nothing below can run without it
  else {
    const s = await playHuman(page);
    s.plays += pre.plays; s.illegalTried += pre.illegalTried; s.tooltipMatches += pre.tooltipMatches;
    // (the first card was clicked above and is not in the count: at one seat, with one deal, the count is one short of a hand)
    check(`${n}p: human plays and the game ends`, s.plays >= support.handSize(n) - (SOLO ? 1 : 0) && (await page.locator('.end--game').count()) === 1, JSON.stringify(s));
    check(`${n}p: every ${WORD} end showed its Continue (${minDeals(n) - 1} at least)`, s.summaries >= minDeals(n) - 1, `${s.summaries}`);
    if (SOLO && s.illegalTried === 0) info('one seat: no card was ever blocked in this game, so there was no refusal to read');
    else check(`${n}p: illegal cards explain themselves (tooltip equals the note)`, s.illegalTried > 0 && s.tooltipMatches === s.illegalTried, `${s.tooltipMatches}/${s.illegalTried}`);
    if (SOLO) check(`${n}p: end screen has a headline and no ranking list`, (await page.textContent('#end-title')).trim().length > 0 && await ranked(page, n));
    else check(`${n}p: end screen ranks everyone with seat badges and a winner`, (await page.locator('.ranking .rank').count()) === n && (await page.locator('.ranking .badge').count()) === n && (await page.locator('.rank.is-winner').count()) >= 1);
    check(`${n}p: the end frame says which rules were played only when the game has Playtest rules`, (await page.locator('.end--game .end__rules').count()) === (VARIANTS.length > 0 ? 1 : 0));
    if (SOLO) info('one seat: there is no name box, so there is no typed name to look for');
    else check(`${n}p: the typed name is used`, /Harbour/.test(await page.textContent('.ranking')));
    check(`${n}p: the end frame offers Play again, Change setup, Look at the table and Stats`, (await page.locator('.end--game [data-action=again], .end--game [data-action=new], .end--game [data-action=review], .end--game [data-action=open-stats]').count()) === 4);
    await shot(page, 'end-1280');
    check(`${n}p: no horizontal scroll at the end`, (await overflow(page)) <= 0);
    await page.click('.end--game [data-action=again]');
    await waitForTurn(page);
    check('play again starts a new game with the same setup', (await page.locator('.end--game').count()) === 0 && (await page.locator('.hand .card').count()) === support.handSize(n) && (SOLO || /Harbour/.test(await page.textContent('#app'))));
    await page.close();
  }
}

// ---------- every registered level, at the player counts ----------
if (part('levels') && SOLO) {
  // one seat: a human game never meets a bot, so each level plays the one seat itself
  for (const level of realLevels) {
    const page = await newPage();
    await setup(page, { players: MIN_N, types: [level], q: 'seed=21' });
    await page.waitForSelector('.end--game', { timeout: 120000 });
    check(`${level} bot in the one seat: the game ends, with no ranking and no hand on show`, await ranked(page, MIN_N) && (await page.locator('.hand .card').count()) === 0);
    await page.close();
  }
}
if (part('levels') && !SOLO) {
  const others = COUNTS.filter((n) => n !== MAIN_N);
  for (const level of realLevels) {
    const counts = level === 'easy' ? others : [...new Set([others[0], others[others.length - 1]])].filter((n) => n !== undefined);
    for (const n of counts) {
      const page = await newPage();
      await setup(page, { players: n, types: types(n, 'human', level), q: 'seed=21' });
      await page.waitForSelector('.hand .card.is-legal', { timeout: 30000 });
      const s = await playHuman(page);
      check(`${n}p v ${level}: the game ends with a ranking of ${n}`, (await page.locator('.end--game').count()) === 1 && (await page.locator('.rank').count()) === n, JSON.stringify(s));
      check(`${n}p v ${level}: the human played their share of the cards (${support.handSize(n)} a ${WORD}, ${minDeals(n)} ${WORD}s at least)`, s.plays >= (support.handSize(n) * minDeals(n)) / 2, JSON.stringify(s));
      await page.close();
    }
  }
}

// ---------- bots: bot v bot, with and without Workers; the Worker blocked under Hard ----------
if (part('bots')) {
  {
    const n = MID_N;
    const page = await newPage();
    await setup(page, { players: n, types: ['easy', levels.includes('medium') ? 'medium' : 'easy', 'easy', 'easy', 'easy'].slice(0, n), q: 'seed=3' });
    await page.waitForSelector('.end--game', { timeout: 120000 });
    check('bot v bot: finishes by itself', await ranked(page, n));
    check('bot v bot: no hand is shown', (await page.locator('.hand .card').count()) === 0);
    check('bot v bot: the Worker was used', (await page.evaluate(() => document.body.dataset.botMode)) === 'worker');
    await page.close();
    const p2 = await newPage(1280, 900, {}, () => { delete window.Worker; });
    await setup(p2, { players: n, types: types(n, 'easy'), q: 'seed=4' });
    await p2.waitForSelector('.end--game', { timeout: 120000 });
    check('no Worker: falls back to synchronous bots and still finishes', (await p2.evaluate(() => document.body.dataset.botMode)) === 'sync');
    await p2.close();
  }
  {
    const page = await newPage();
    await page.goto(`${BASE}?botdelay=30&seed=8`);
    await page.waitForSelector('#setup-form');
    const players = await checkedCount(page);
    await page.click('#watch');
    await page.waitForSelector('.end--game', { timeout: 150000 });
    check('Watch the bots: every seat becomes a bot and a whole game plays from the setup page', await ranked(page, players) && (await page.locator('.hand .card').count()) === 0 && (await page.locator('.ranking .badge--human').count()) === 0);
    await page.close();
  }
  // Hard with the Worker blocked (the Hard bot's `fallback` answers on the main thread, so the page never stalls)
  if (levels.includes('hard')) {
    const hard = G.bots.getBot('hard');
    const n = MAX_N;
    check('bot-driver: the Hard bot names a registered fallback (a blocked Worker must not freeze the page)', !!hard.fallback && (() => { try { G.bots.getBot(hard.fallback); return true; } catch { return false; } })(), String(hard.fallback));
    const page = await newPage(1280, 900, {}, () => {
      delete window.Worker;
      window.__gap = 0;
      document.addEventListener('DOMContentLoaded', () => { let last = performance.now(); setInterval(() => { const t = performance.now(); window.__gap = Math.max(window.__gap, t - last - 50); last = t; }, 50); });
    });
    await setup(page, { players: n, types: types(n, 'hard'), q: 'seed=5', delay: 0 });
    const finished = await finishBots(page, 170000).then(() => true, () => false);
    const gap = await page.evaluate(() => window.__gap);
    check(`Worker blocked, ${n} Hard bots: the game finishes in synchronous mode`, finished && await ranked(page, n) && (await page.evaluate(() => document.body.dataset.botMode)) === 'sync', finished ? '' : 'the game did not finish in time');
    check(`Worker blocked, ${n} Hard bots: the page never froze (longest main-thread gap under 250 ms)`, gap < 250, `${gap.toFixed(0)} ms`);
    await page.close();
    // In the page itself: with the Worker blocked a Hard decision is the fallback bot's, at once (the Node twin is tests/kit/bot-driver.mjs).
    const p2 = await newPage(1280, 900, {}, () => { delete window.Worker; });
    await p2.goto(`${BASE}?seed=1`);
    await p2.waitForSelector('#setup-form');
    const r = await p2.evaluate(async (args) => {
      const { createController } = await import(`${args.base}src/kit/controller.js`);
      const { createBotDecider } = await import(`${args.base}src/kit/bot-driver.js`);
      const { game } = await import(`${args.base}src/kit/adapter.js`);
      const ctl = createController({ seats: Array.from({ length: args.n }, () => ({ type: 'hard' })), seed: 9 });
      const task = ctl.botTask();
      const decider = createBotDecider();
      const t0 = performance.now();
      const got = await decider.decide(task);
      const ms = performance.now() - t0;
      const hardBot = game().bots.getBot('hard');
      const fb = hardBot.fallback ? game().bots.getBot(hardBot.fallback) : hardBot; // with no fallback the page answers as Hard itself
      const want = fb.chooseAction(task.view, { s: task.rng.s }, { expired: () => false });
      return { mode: decider.mode, ms, same: !!got && JSON.stringify(got.action) === JSON.stringify(want) };
    }, { base: BASE, n });
    check('Worker blocked, in the page: a Hard decision is answered at once (under 500 ms), by the fallback bot, on the main thread', r.mode === 'sync' && r.same && r.ms < 500 && !!hard.fallback, JSON.stringify(r));
    await p2.close();
  } else info('this game does not offer a Hard bot: the Worker-blocked Hard checks are skipped');
  // How long the bot Worker takes to start (it loads the whole port graph): measured with an Easy decision, cold and warm.
  {
    const page = await newPage();
    await page.goto(`${BASE}?seed=1`);
    await page.waitForSelector('#setup-form');
    const m = await page.evaluate(async (args) => {
      const { createController } = await import(`${args.base}src/kit/controller.js`);
      const { createBotDecider } = await import(`${args.base}src/kit/bot-driver.js`);
      const ctl = createController({ seats: Array.from({ length: args.n }, () => ({ type: 'easy' })), seed: 5 });
      const decider = createBotDecider();
      const t0 = performance.now();
      const first = await decider.decide(ctl.botTask());
      const t1 = performance.now();
      const second = await decider.decide(ctl.botTask());
      const t2 = performance.now();
      return { mode: decider.mode, cold: t1 - t0, warm: t2 - t1, ok: !!(first && first.action && second && second.action) };
    }, { base: BASE, n: MIN_N });
    check('worker start: the bot Worker answers two Easy decisions in worker mode', m.mode === 'worker' && m.ok, JSON.stringify(m));
    info(`the bot Worker started and answered its first decision in ${m.cold.toFixed(0)} ms (a warm one takes ${m.warm.toFixed(0)} ms), so starting it costs about ${(m.cold - m.warm).toFixed(0)} ms (cold Chromium, local server)`);
    await page.close();
  }
}

// ---------- pass and play: two humans, the cover, the report button ----------
if (part('pass') && SOLO) info('one seat: nobody to pass the device to, so the pass-and-play checks are skipped');
if (part('pass') && !SOLO) {
  const n = MID_N;
  const page = await newPage();
  await setup(page, { players: n, types: ['human', 'human', 'easy', 'easy', 'easy'].slice(0, n), names: ['North', 'East'], q: 'seed=5' });
  await page.waitForSelector('.cover', { timeout: 30000 });
  check('pass-and-play: a cover comes first and the body is marked covered', (await page.getAttribute('body', 'data-covered')) === '1' && /Pass to (North|East)/.test(await page.textContent('.cover')));
  check('pass-and-play: nothing of the game is in the DOM under the cover (no hand, table, log, seat), and the cover is the whole screen', (await page.locator(K.UNDER_COVER).count()) === 0 && (await page.locator('#app > :not(.cover)').count()) === 0);
  check('pass-and-play: the bug button is hidden and Ctrl+Shift+B does nothing while the cover is up', !(await page.isVisible('#bug-button')) && await (async () => { await page.keyboard.press('Control+Shift+B'); await page.waitForTimeout(150); return (await page.locator('.bug').count()) === 0 && (await page.locator('.dialog').count()) === 0; })());
  await shot(page, 'cover-1280');
  const s = newStats();
  const deadline = Date.now() + 150000;
  let afterSummary = false; let summaries = 0; let coveredAfter = 0; let bareAfter = 0;
  while (Date.now() < deadline) {
    const step = await humanStep(page, s);
    if (step === 'end') break;
    if (step === 'wait' || step === 'retry') continue;
    if (afterSummary) { if (step === 'cover') coveredAfter++; else bareAfter++; } // the first human step after a deal's end
    afterSummary = step === 'summary';
    if (afterSummary) summaries++;
  }
  // GF14: the last deal end is followed by the end screen, not a cover, so one fewer cover than deal ends is expected.
  check(`pass-and-play: after each ${WORD} end the next human to act gets a cover, even the one who played last`, summaries >= 2 && bareAfter === 0 && coveredAfter >= summaries - 1, `${summaries} ${WORD} ends, ${coveredAfter} then a cover, ${bareAfter} then a bare hand`);
  check('pass-and-play: the game ends, with a cover before each human turn and no leak behind it', (await page.locator('.end--game').count()) === 1 && s.covers > support.handSize(n) && s.coverLeaks === 0, JSON.stringify(s));
  check('pass-and-play: after the cover the report button is back and the shortcut works', await (async () => {
    await page.click('.end--game [data-action=again]');
    await page.waitForSelector('.cover');
    await page.click('.cover .btn--primary');
    await page.waitForSelector('.hand .card');
    if (!(await page.isVisible('#bug-button'))) return false;
    await page.keyboard.press('Control+Shift+B');
    const open = await page.waitForSelector('#bug-form', { timeout: 3000 }).then(() => true, () => false);
    await page.keyboard.press('Escape');
    return open;
  })());
  await page.close();
}

// ---------- a game under a Playtest switch, and GF15 ----------
if (part('switches')) {
  if (!SWITCH) info('support.SWITCH is null: no Playtest switch to play under, and GF15 (the rules flag must not squeeze the table) is skipped');
  else {
    const v = VARIANTS.find((x) => x.name === SWITCH.name);
    const n = v && v.onlyFor ? v.onlyFor[0] : MAIN_N;
    const code = switchCode();
    const words = rulesWordsFor(rulesWith(SWITCH.name, SWITCH.value), code);
    const page = await newPage();
    await setup(page, { players: n, types: types(n, 'human', 'easy'), rules: { [SWITCH.name]: SWITCH.value }, q: 'seed=7' });
    await waitForTurn(page);
    const flag = await page.textContent('.rules-flag');
    check('switch: the game screen flags the Playtest rules, in the game\'s words or with the code, and says it is not the standard game', /Playtest rules/.test(flag) && flag.includes(words) && /Not the standard game/.test(flag), flag);
    const s = await playHuman(page);
    check('switch: the game ends and the end frame names the rules', (await page.locator('.end--game').count()) === 1 && (await page.textContent('.end__rules')).includes(words), JSON.stringify(s));
    await page.close();
    // GF15: at desktop widths the flag spans both columns, so the table is as wide with a switch on as with none.
    for (const width of [1440, 1024]) {
      const main = {};
      for (const label of ['standard', 'switch']) {
        const p = await newPage(width, 1000);
        await setup(p, { players: n, types: types(n, 'human', 'easy'), rules: label === 'switch' ? { [SWITCH.name]: SWITCH.value } : {}, q: 'seed=7' });
        await waitForTurn(p);
        await p.waitForTimeout(300);
        main[label] = await p.evaluate(() => { const e = document.querySelector('.col--main'); return e ? Math.round(e.getBoundingClientRect().width) : null; });
        if (label === 'switch' && width === 1440) await shot(p, 'switch-1440');
        await p.close();
      }
      check(`GF15 ${width}px: .col--main is as wide with a Playtest switch on as with none`, main.standard > 300 && main.standard === main.switch, JSON.stringify(main));
    }
  }
}

// ---------- phase mode, in a browser ----------
if (part('phase')) {
  const own = G.dealEndMode === 'phase';
  const siteRoot = own ? ROOT : makePhaseSiteCopy(ROOT);
  const site = own ? { base: BASE, close: () => {} } : await serveRepo(siteRoot);
  const phaseProblems = [];
  const PK = pageKit({ browser, base: site.base, problems: phaseProblems, shots: SHOTS, label: 'phase ' });
  info(own ? 'this game ends its deals in an engine phase: its own page is the phase-mode page' : 'this game ends its deals in a modal: the same page runs on a scratch copy whose port is wrapped by tests/kit/phase-port.mjs');
  const n = MID_N;
  const play = async (page, limitMs = 150000) => {
    const s = { cards: 0, covers: 0, rests: 0, restBad: 0, afterRestCover: 0, afterRestBare: 0 };
    let after = false;
    const deadline = Date.now() + limitMs;
    while (Date.now() < deadline) {
      if (await page.locator('.end--game').count()) return s;
      if (await page.locator('.cover').count()) {
        if (after) { s.afterRestCover++; after = false; }
        s.covers++;
        await PK.tryClick(page.locator('.cover .btn--primary'));
        continue;
      }
      if (await page.locator('#continue').count()) {
        s.rests++;
        const ok = (await page.locator(`.overlay[data-overlay=${WORD}] .end--${WORD} #continue[data-action=continue]`).count()) === 1
          && (await page.getAttribute('body', 'data-busy')) === '0' && (await page.locator('.hand .card.is-legal').count()) === 0;
        if (!ok) s.restBad++;
        if (await PK.tryClick(page.locator('#continue'))) after = true;
        continue;
      }
      if (typeof support.humanStep === 'function' && await support.humanStep(page, PK.newStats())) continue;
      const legal = page.locator('.hand .card.is-legal');
      if (await legal.count()) {
        if (after) { s.afterRestBare++; after = false; }
        if (await PK.tryClick(legal.first())) s.cards++;
        continue;
      }
      await page.waitForTimeout(25);
    }
    return s;
  };
  {
    const page = await PK.newPage();
    await PK.setup(page, { players: n, types: types(n, 'human', 'easy'), q: 'seed=31', delay: 20 });
    const s = await play(page);
    check(`phase mode, 1 human v bots: the game ends`, (await page.locator('.end--game').count()) === 1, JSON.stringify(s));
    check(`phase mode: every ${WORD} end rests with the kit frame and #continue, nothing playable under it`, s.rests >= minDeals(n) - 1 && s.restBad === 0, JSON.stringify(s));
    check('phase mode: one human needs no cover', s.covers === 0, JSON.stringify(s));
    await page.close();
  }
  if (SOLO) info('one seat: the two-human phase-mode checks are skipped');
  else {
    const page = await PK.newPage();
    await PK.setup(page, { players: n, types: ['human', 'human', 'easy', 'easy', 'easy'].slice(0, n), q: 'seed=32', delay: 20 });
    const s = await play(page);
    check('phase mode, 2 humans: the game ends', (await page.locator('.end--game').count()) === 1, JSON.stringify(s));
    check(`phase mode, 2 humans: after each Continue the next human to act gets a cover (GF14)`, s.rests >= minDeals(n) - 1 && s.afterRestBare === 0 && s.afterRestCover >= s.rests - 1, JSON.stringify(s));
    await page.close();
  }
  {
    const page = await PK.newPage();
    await PK.setup(page, { players: n, types: types(n, 'easy'), q: 'seed=33', delay: 20 });
    let notes = 0; let continues = 0;
    const deadline = Date.now() + 120000;
    while (Date.now() < deadline && !(await page.locator('.end--game').count())) {
      if (await page.locator('.end__note').filter({ hasText: 'is dealt in a moment' }).count()) notes++;
      if (await page.locator('#continue').count()) continues++;
      await page.waitForTimeout(15);
    }
    check('phase mode, all bots: the game ends by itself', (await page.locator('.end--game').count()) === 1);
    // the wrapper never rests after the last deal, so a one-seat game of one deal has no rest to show
    if (SOLO && !own && minDeals(n) === 1) { info(`one seat, one ${WORD}: no ${WORD} end rests, so there is no all-bot note to read`); check(`phase mode, all bots: no Continue is offered`, continues === 0, `${continues}`); }
    else check(`phase mode, all bots: the ${WORD} end says the next ${WORD} comes in a moment and offers no Continue`, notes > 0 && continues === 0, `${notes} notes, ${continues} Continue buttons seen`);
    await page.close();
  }
  check('phase mode: the console is clean', phaseProblems.length === 0, phaseProblems.slice(0, 4).join(' || '));
  site.close();
}

// ---------- kit 2.1: setup extras, a per-turn option with engine.cardAction, ui.onFrame (on a scratch copy) ----------
if (part('options')) {
  // The game's port is wrapped by tests/kit/options-port.mjs, which adds the four optional fields whatever the game sets, and
  // records what the page did with them in window.__kitProbe. Without the fields, every other part of this suite is the proof.
  const siteRoot = makeOptionsSiteCopy(ROOT);
  const site = await serveRepo(siteRoot);
  const optProblems = [];
  const PK = pageKit({ browser, base: site.base, problems: optProblems, shots: SHOTS, label: 'options ' });
  const n = MIN_N;
  const probeOf = (page) => page.evaluate(() => globalThis.__kitProbe || { syncs: 0, frames: 0, frameRoots: [], starts: [], optionPlays: 0, previews: [] });
  const optionBtn = (page) => page.locator('[data-action="option"][data-option="kit-probe"]');
  /** Waits for the human's next card decision with the option button drawn (covers and Continues are passed). */
  const nextTurn = async (page, limitMs = 60000) => {
    const deadline = Date.now() + limitMs;
    while (Date.now() < deadline) {
      if (await page.locator('.end--game').count()) return false;
      if ((await optionBtn(page).count()) && (await page.locator('.hand .card.is-legal').count())) return true;
      if (await page.locator('.cover').count()) { await PK.tryClick(page.locator('.cover .btn--primary')); continue; }
      if (await page.locator('#continue').count()) { await PK.tryClick(page.locator('#continue')); continue; }
      if (typeof support.humanStep === 'function' && await support.humanStep(page, PK.newStats())) continue;
      await page.waitForTimeout(30);
    }
    return false;
  };
  const page = await PK.newPage();
  await PK.setup(page, { players: n, types: types(n, 'human', 'easy'), q: 'seed=51', delay: 20, start: false });
  const inSeats = await page.$$eval('fieldset.seatform', (fs) => fs.map((f) => !!f.querySelector('select[name^="kit-probe-seat"]')));
  check('options: setup.seatFieldsHtml is drawn inside every seat\'s fieldset', inSeats.length === G.identity.maxSeats && inSeats.every(Boolean), JSON.stringify(inSeats));
  check(`options: a seat hidden at ${n} players hides its extra field with it`, (await page.locator('select[name^="kit-probe-seat"]:visible').count()) === n);
  // kit 2.1.1: a game with its own extraFieldsHtml has its fields first (the wrapper adds the probe after them), so the probe is found by walking
  // back over the game's own siblings to the seats; a game with none must have the probe directly after the seats, exactly as before.
  const ownFields = typeof G.setup.extraFieldsHtml === 'function';
  check(`options: setup.extraFieldsHtml is drawn right after the seats${ownFields ? ' (after the own extra fields of the game)' : ''}`, await page.$eval('#kit-probe-fields', (e, walk) => {
    let prev = e.previousElementSibling;
    while (walk && prev && !prev.classList.contains('setup__seats')) prev = prev.previousElementSibling;
    return !!prev && prev.classList.contains('setup__seats');
  }, ownFields));
  const syncs0 = (await probeOf(page)).syncs;
  await page.selectOption('select[name="kit-probe-mode"]', 'down');
  await page.selectOption('select[name="kit-probe-seat0"]', 'down');
  check('options: a change to an extra field runs setup.syncExtras, and no rules note or variant event follows', (await probeOf(page)).syncs >= syncs0 + 2
    && (await page.locator('#rules-note:visible').count()) === 0 && !(await PK.events(page)).some((e) => e[1] === 'variant_changed'));
  await page.click('#start');
  const reached = await nextTurn(page);
  check('options: the human reaches a card decision with the option button drawn', reached);
  if (reached) {
    const p1 = await probeOf(page);
    const started = p1.starts[p1.starts.length - 1];
    check('options: engine.startGame got the extras read from the form (setup.readExtras)', !!started && started.probe && started.probe.mode === 'down' && started.probe.seats[0] === 'down' && (SOLO || started.probe.seats[1] === 'up'), JSON.stringify(started));
    check('options: ui.onFrame runs after the game screen renders, given #app and the view-model', p1.frames > 0 && p1.frameRoots.length > 0 && p1.frameRoots.every((r) => r === 'app:board'), JSON.stringify(p1.frameRoots));
    check('options: the option starts off on the player\'s turn', (await optionBtn(page).getAttribute('aria-pressed')) === 'false');
    const framesBefore = p1.frames;
    await optionBtn(page).focus();
    await page.keyboard.press('Enter');
    await page.waitForTimeout(50);
    const p2 = await probeOf(page);
    check('options: pressing it turns it on (the page redraws from ui.options), and keyboard focus stays on it',
      (await optionBtn(page).getAttribute('aria-pressed')) === 'true' && await page.evaluate(() => !!document.activeElement && document.activeElement.dataset.option === 'kit-probe') && p2.frames > framesBefore);
    const last = p2.previews.slice(-1)[0];
    check('options: the hints are worked out for the action the click would now send (the option is in it)', !!last && last.args === 3 && last.probe === true, JSON.stringify(last));
    const plays0 = p2.optionPlays;
    await PK.tryPress(page, page.locator('.hand .card.is-legal').first());
    let plays1 = plays0;
    for (let k = 0; k < 100 && plays1 === plays0; k++) { await page.waitForTimeout(30); plays1 = (await probeOf(page)).optionPlays; }
    check('options: a card clicked with the option on sends engine.cardAction\'s action, and the engine gets it', plays1 === plays0 + 1, `${plays0} -> ${plays1}`);
    const again = await nextTurn(page);
    if (again) {
      check('options: the option is off again at the next decision (it is for one decision)', (await optionBtn(page).getAttribute('aria-pressed')) === 'false');
      await PK.tryPress(page, page.locator('.hand .card.is-legal').first());
      await page.waitForTimeout(300);
      check('options: a card clicked with the option off sends the plain action', (await probeOf(page)).optionPlays === plays1);
    } else info('options: the game ended before a second decision; the option-off checks are skipped');
    page.once('dialog', (d) => d.accept());
    await PK.tryClick(page.locator('[data-action=quit]'));
    await page.waitForSelector('#setup-form');
    check('options: Change setup keeps the extra fields as they were', (await page.inputValue('select[name="kit-probe-mode"]')) === 'down' && (await page.inputValue('select[name="kit-probe-seat0"]')) === 'down');
    const starts = (await probeOf(page)).starts.length;
    await page.click('#watch');
    await page.waitForTimeout(300);
    const p3 = await probeOf(page);
    check('options: Watch the bots starts with the extras too', p3.starts.length === starts + 1 && p3.starts[starts].probe && p3.starts[starts].probe.mode === 'down', JSON.stringify(p3.starts[starts]));
  }
  await page.close();
  check('options: the console is clean', optProblems.length === 0, optProblems.slice(0, 4).join(' || '));
  site.close();
  try { fs.rmSync(siteRoot, { recursive: true, force: true }); } catch { /* a temp folder: the system clears it */ }
}

// ---------- kit 2.2: two free bot actions in a row (on a scratch copy) ----------
if (part('free')) {
  // Every bot takes two actions that change nothing its task's stamp is made of before each decision. A page that keeps the
  // answered question for that stamp never asks the next one, and the watched game stands still. The Worker is watched so
  // that no second question is ever sent while one is out.
  const siteRoot = makeFreeSiteCopy(ROOT);
  const site = await serveRepo(siteRoot);
  const freeProblems = [];
  const PK = pageKit({ browser, base: site.base, problems: freeProblems, shots: SHOTS, label: 'free ' });
  const n = MIN_N;
  const page = await PK.newPage(1280, 900, {}, () => {
    window.__asked = 0; window.__out = 0; window.__most = 0;
    const Real = window.Worker;
    window.Worker = class extends Real {
      constructor(...a) { super(...a); this.addEventListener('message', () => { window.__out--; }); }
      postMessage(m) { window.__asked++; window.__out++; window.__most = Math.max(window.__most, window.__out); return super.postMessage(m); }
    };
  });
  await PK.setup(page, { players: n, types: types(n, 'easy'), q: 'seed=61', delay: 10 });
  const ended = await PK.finishBots(page, 120000).then(() => true, () => false);
  const seen = await page.evaluate(() => ({ ...(globalThis.__kitFree || { free: 0, pairs: 0 }), asked: window.__asked, most: window.__most, mode: document.body.dataset.botMode }));
  check('free actions: a bot that takes two in a row (the same stamp) is asked again, and the watched game reaches its end', ended && seen.pairs > 3 && seen.free >= 2 * seen.pairs, JSON.stringify(seen));
  check('free actions: the Worker never has two questions at once', seen.mode === 'worker' && seen.asked > seen.free && seen.most === 1, JSON.stringify(seen));
  await page.close();
  check('free actions: the console is clean', freeProblems.length === 0, freeProblems.slice(0, 4).join(' || '));
  site.close();
  try { fs.rmSync(siteRoot, { recursive: true, force: true }); } catch { /* a temp folder: the system clears it */ }
}

// ---------- motion ----------
if (part('motion')) {
  const page = await newPage(1280, 900);
  await setup(page, { q: 'seed=11', delay: 800 });
  await waitForTurn(page);
  check('motion: cards transition by default', parseFloat(await page.$eval('.hand .card', (e) => getComputedStyle(e).transitionDuration)) > 0);
  await page.close();
  const rm = await newPage(1280, 900, { reducedMotion: 'reduce' });
  await setup(rm, { q: 'seed=11', delay: 800 });
  await waitForTurn(rm);
  check('motion: prefers-reduced-motion turns the transitions off', parseFloat(await rm.$eval('.hand .card', (e) => getComputedStyle(e).transitionDuration)) === 0);
  await rm.close();
}

// ---------- responsive ----------
if (part('responsive')) {
  // three whole games, one per width, each at a different player count where the game has three (the middle count at 1024 px)
  const fullGame = new Set([`390:${MAIN_N}`, `1024:${MID_N}`, `1440:${MIN_N}`]);
  for (const [w, h] of [[1440, 900], [1024, 800], [390, 844]]) {
    for (const n of COUNTS) {
      const page = await newPage(w, h, w < 700 ? { hasTouch: true, isMobile: true } : {});
      await page.goto(`${BASE}?seed=1`);
      await page.waitForSelector('#setup-form');
      if (n === COUNTS[0]) {
        check(`responsive ${w}px: landing has no horizontal scroll`, (await overflow(page)) <= 0);
        await shot(page, `landing-${w}`);
      }
      await setup(page, { players: n, types: types(n, 'human', 'easy').map((t, i) => (i === 1 && levels.includes('medium') ? 'medium' : t)), q: 'seed=9' });
      await waitForTurn(page);
      check(`responsive ${w}px ${n}p: first screen has no horizontal scroll`, (await overflow(page)) <= 0);
      if (n === MAIN_N) await shot(page, `start-${w}`);
      const stats = newStats();
      for (let i = 0; i < 30 && stats.plays < 6; i++) await humanStep(page, stats);
      check(`responsive ${w}px ${n}p: mid-game has no horizontal scroll`, (await overflow(page)) <= 0);
      await shot(page, `play-${n}p-${w}`);
      if (fullGame.has(`${w}:${n}`)) {
        const s = await playHuman(page);
        check(`responsive ${w}px ${n}p: the whole game plays and ends without sideways scroll`, (await page.locator('.end--game').count()) === 1 && (await overflow(page)) <= 0, JSON.stringify(s));
        if (n === MAIN_N) await shot(page, `end-${w}`);
      }
      await page.close();
    }
  }
}

// ---------- keyboard ----------
if (part('keyboard')) {
  {
    const page = await newPage();
    await setup(page, { q: 'seed=11' });
    await waitForTurn(page);
    await page.focus('.hand .card.is-legal');
    check('keyboard: focusing a card shows its hint', (await page.textContent('#preview')).length > 10);
    await page.keyboard.press('ArrowRight');
    check('keyboard: arrow keys move along the hand', await page.evaluate(() => document.activeElement.classList.contains('card')));
    await page.keyboard.press('Home');
    const first = await page.evaluate(() => document.activeElement.dataset.card);
    await page.keyboard.press('End');
    const last = await page.evaluate(() => document.activeElement.dataset.card);
    check('keyboard: Home and End move to the first and last card', !!first && !!last && first !== last);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
    check('keyboard: Enter on a focused card plays it or explains why not', (await page.locator('#note').count()) === 1);
    await page.close();
  }
  // keyboard only, through a whole game: focus follows it (the Continue, the hand, the final result)
  {
    const n = MID_N;
    const page = await newPage();
    await setup(page, { players: n, types: types(n, 'human', 'easy'), q: 'seed=5', delay: 0 });
    await waitForTurn(page);
    const inHand = () => page.evaluate(() => !!document.activeElement && !!document.activeElement.closest('.hand'));
    const where = () => page.evaluate(() => { const a = document.activeElement; return a ? `${a.tagName.toLowerCase()}${a.id ? `#${a.id}` : ''}${a.className && typeof a.className === 'string' ? `.${a.className.trim().split(/\s+/)[0]}` : ''}` : 'nothing'; });
    let focusAfter = null; let focusOn = null; let rounds = 0;
    let played = 0; // cards played by pressing Enter on a focused card
    let enters = 0; // the same, never reset (`played` restarts after a one-seat game's own decision)
    let last = 'the start'; // what the player did last, to say what the focus survived
    const lost = []; // each time focus was not in the hand when a card was due: where it was, and after which action
    for (let i = 0; i < 600 && !(await page.locator('.end--game').count()); i++) {
      // a one-seat game's own decision is made by support.humanStep (a click), after which focus is put back by the test
      if (SOLO && typeof support.humanStep === 'function' && !(await page.locator('.hand .card.is-legal, #continue, .end--game').count()) && await support.humanStep(page, {})) { played = 0; continue; }
      if (await waitForTurn(page, '.hand .card.is-legal, #continue, .end--game', 15000)) played = 0; // the test's click moved the focus
      if (await page.locator('.end--game').count()) break;
      if (await page.locator('#continue').count()) {
        if (rounds === 0) focusOn = await page.evaluate(() => !!document.activeElement && document.activeElement.id === 'continue');
        await page.keyboard.press('Enter');
        rounds++;
        last = `Continue number ${rounds}`;
        // (a one-seat game of one deal has no hand to come back to: its Continue leads to the final result)
        if (rounds === 1 && !(SOLO && minDeals(n) === 1)) { const made = await waitForTurn(page, '.hand .card.is-legal', 15000); await page.waitForTimeout(100); focusAfter = made ? true : await inHand(); } // (a click by the test moves the focus itself)
        if (SOLO && minDeals(n) === 1) await page.waitForSelector('.end--game', { timeout: 15000 });
        continue;
      }
      // a card is due. Focus must already be in the hand (the page puts it back after each card and after each Continue);
      // the very first card of the run is the one place it has not been put there yet. Count a miss, then refocus so the run goes on.
      if (!(await inHand())) {
        if (played > 0) lost.push(`after ${last}: focus was on ${await where()}`);
        await page.focus('.hand .card.is-legal');
      }
      const id = await page.evaluate(() => document.activeElement.dataset.card);
      const had = await copiesOf(page, id);
      await page.keyboard.press('Enter');
      played++;
      enters++;
      last = `card number ${played}`;
      await page.waitForFunction(([i, b]) => [...document.querySelectorAll('.hand .card')].filter((e) => e.dataset.card === i).length < b || document.querySelector('.cover, #continue, .end--game'), [id, had], { timeout: 10000 }).catch(() => {});
    }
    await page.waitForSelector('.end--game', { timeout: 15000 });
    await page.waitForTimeout(100);
    if (SOLO && rounds === 0) info(`one seat: no ${WORD}-end frame came before the final result, so there was no Continue to focus`);
    else if (SOLO && minDeals(n) === 1) check(`keyboard: the ${WORD} end's Continue takes focus (one seat, one ${WORD}: the final result follows it)`, focusOn === true, `${focusOn}`);
    else check(`keyboard: the ${WORD} end's Continue takes focus, focus returns to the hand after it`, focusOn === true && focusAfter === true, `${focusOn} ${focusAfter}`);
    check('keyboard: the final result takes focus, on Play again', await page.evaluate(() => !!document.activeElement && !!document.activeElement.closest('.end--game') && document.activeElement.dataset.action === 'again'), await page.evaluate(() => `${document.activeElement && document.activeElement.tagName}.${document.activeElement && document.activeElement.className}`));
    await page.keyboard.press('Tab');
    check(`keyboard: at least ${support.handSize(n)} cards (a whole ${WORD}) were played by Enter alone`, enters >= support.handSize(n), `${enters} cards`);
    check('keyboard: focus was in the hand every time a card was due, after every card and every Continue (not refocused by the test)', lost.length === 0, `${lost.length} misses over ${enters} cards: ${lost.slice(0, 4).join('; ')}`);
    check('keyboard: Tab at the end stays inside the final result', await page.evaluate(() => !!document.activeElement.closest('.end--game')));
    await page.close();
  }
}

// ---------- touch, and the report button on a phone ----------
if (part('touch')) {
  const n = MIN_N;
  const page = await newPage(390, 844, { hasTouch: true, isMobile: true });
  await setup(page, { players: n, types: types(n, 'human', 'easy'), q: 'seed=9', delay: 40 });
  await waitForTurn(page);
  check('390px: the whole hand is inside the screen, with no sideways scroll', (await overflow(page)) <= 0 && await page.evaluate(() => [...document.querySelectorAll('.hand .card')].every((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= window.innerWidth; })));
  // the floating report button must not cover a card of the hand, wherever the page is scrolled to
  for (const where of ['hand', 'top', 'bottom']) {
    await page.evaluate((p) => { if (p === 'hand') document.querySelector('.hand').scrollIntoView({ block: 'center' }); else window.scrollTo(0, p === 'top' ? 0 : document.documentElement.scrollHeight); }, where);
    const covered = await page.evaluate(() => {
      const b = document.getElementById('bug-button').getBoundingClientRect();
      return [...document.querySelectorAll('.hand .card')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.bottom > 0 && r.top < window.innerHeight && !(r.right <= b.left || r.left >= b.right || r.bottom <= b.top || r.top >= b.bottom); }).length;
    });
    check(`390px: the report button covers no card of the hand (page scrolled to the ${where})`, covered === 0, `${covered}`);
  }
  await page.locator('.hand').scrollIntoViewIfNeeded();
  await shot(page, 'hand-390', true);
  // touch: the first tap selects and shows the hint, the second plays
  const first = page.locator('.hand .card.is-legal').first();
  const card = await first.getAttribute('data-card');
  const before = await page.locator('.hand .card').count();
  await first.tap();
  await page.waitForTimeout(60);
  check('touch: a first tap selects the card and shows its hint (no hover needed), without playing it', (await page.locator(`.hand .card.is-selected[data-card="${card}"]`).count()) === 1 && (await page.locator('.hand .card').count()) === before && (await page.textContent('#preview')).length > 10);
  const had = await copiesOf(page, card);
  await page.locator(`.hand .card[data-card="${card}"]`).tap();
  check('touch: a second tap plays it', await cardGone(page, card, had), card);
  const s = await playHuman(page, 120000);
  check(`390px: the whole ${n}-player game plays to the end with no sideways scroll`, (await page.locator('.end--game').count()) === 1 && (await overflow(page)) <= 0, JSON.stringify(s));
  await page.close();
}

// ---------- dialogs by keyboard, and the game opens at the top ----------
if (part('dialog')) {
  const page = await newPage();
  await page.goto(`${BASE}?seed=1`);
  await page.waitForSelector('#setup-form');
  await page.focus('#topnav-links [data-action=open-stats]');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.dialog');
  check('dialog: the Stats dialog opens from the keyboard and takes focus', await page.evaluate(() => !!document.activeElement.closest('.dialog')));
  check('dialog: the page behind it is inert', await page.evaluate(() => document.getElementById('app').inert === true));
  for (let i = 0; i < 6; i++) await page.keyboard.press('Tab');
  check('dialog: Tab stays inside the dialog', await page.evaluate(() => !!document.activeElement.closest('.dialog')));
  await page.keyboard.press('Escape');
  check('dialog: Escape closes it, the page is live again and focus returns to the opener', (await page.locator('.dialog').count()) === 0 && await page.evaluate(() => document.getElementById('app').inert === false && document.activeElement.matches('[data-action=open-stats]')));
  await page.click('[data-action=open-rules]');
  await page.keyboard.press('Tab');
  check('dialog: a dialog keeps focus inside it', await page.evaluate(() => !!document.activeElement.closest('.dialog')));
  await page.keyboard.press('Escape');
  // opens at the top: a long setup page is scrolled down to Start, and the game must not open half way down
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.click('#start');
  await page.waitForSelector('.hand .card, .cover');
  await page.waitForTimeout(100);
  check('top: the game opens at the top of the page, not where "Start game" was', (await page.evaluate(() => window.scrollY)) === 0);
  await page.close();
}

check('console is clean (no errors, warnings, failed requests)', problems.length === 0, problems.slice(0, 5).join(' || '));

await browser.close();
close();
console.log(`screenshots: ${SHOTS}`);
const kitOk = done();
const gameOk = runGameSuites('ui', support, TESTS);
if (!gameOk || !kitOk) process.exitCode = 1;
