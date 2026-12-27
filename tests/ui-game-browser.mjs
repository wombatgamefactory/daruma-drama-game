// ui-game-browser.mjs - this game's own browser checks: the parts of the screen that are the game's (its seats, fall
// lines, trick, hands per game, discard pile, setup-page words and animations). The shell checks (landing, levels, bots,
// pass-and-play, switches, responsive, keyboard ...) are in tests/kit/ui-browser.mjs, which runs this file when it has
// finished (tests/game-support.mjs GAME_BROWSER_SUITES).
// Needs Playwright (see tests/kit/browser-lib.mjs); prints SKIPPED without it, or exits 1 with --require.
// Run: node tests/ui-game-browser.mjs [--require]

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { suite } from './lib.mjs';
import { requireChromium, serveRepo } from './kit/browser-lib.mjs';
import { pageKit } from './kit/page-kit.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = fs.mkdtempSync(path.join(os.tmpdir(), 'daruma-ui-game-shots-'));
const { check, done } = suite('ui-game-browser');

const chromium = await requireChromium('ui-game-browser');
const { base: BASE, close } = await serveRepo(ROOT);
const browser = await chromium.launch();
const problems = [];
const K = pageKit({ browser, base: BASE, problems, shots: SHOTS });
const { newPage, shot, tryClick, overflow, setup, playHuman } = K;

/** Plays the game out, counting the first falls the humans chose (a hand's first decision). */
async function playCounting(page, limitMs = 170000) {
  let falls = 0;
  let hints = 0;
  const s = await playHuman(page, limitMs, {
    beforePlay: async (p) => {
      if ((await p.locator('.handbox__title').textContent()).includes('first fall')) falls++;
      if (await p.locator('.hand .card__hint').count()) hints++;
      return null;
    },
  });
  return { ...s, falls, hints };
}
const logTricks = (page) => page.locator('.log__item--trick').count();

// ---------- the setup page's words ----------
{
  const page = await newPage();
  await page.goto(`${BASE}?seed=1`);
  await page.waitForSelector('#setup-form');
  check('landing: the tag line is the hook, above the sentences that explain it, and in that order in the page', (await page.textContent('.hero__hook')) === 'Losing earns you a trump of your own.' && await page.evaluate(() => {
    const hook = document.querySelector('.hero__hook'); const sub = document.querySelector('.hero__sub');
    return !!(hook.compareDocumentPosition(sub) & Node.DOCUMENT_POSITION_FOLLOWING) && hook.getBoundingClientRect().top < sub.getBoundingClientRect().top;
  }));
  check('landing: stat strip says 2-5 players, 30-40 minutes, ages 10+', /2-5[\s\S]*Players[\s\S]*30-40[\s\S]*Minutes[\s\S]*10\+[\s\S]*Ages/.test(await page.textContent('.stats')));
  check('landing: hero art loaded', await page.$eval('.hero__img', (i) => i.complete && i.naturalWidth > 100));
  check('landing: the How to play text says everybody deals once, twice each with two players', /Everybody deals once \(twice each with two players\), so a game is 3 to 5 hands/.test(await page.textContent('#how')));
  check('landing: the description metas say 2 to 5 players', /2 to 5 players/.test(await page.$eval('meta[name=description]', (m) => m.content)) && /2 to 5 players/.test(await page.$eval('meta[property="og:description"]', (m) => m.content)));
  // the one switch that exists only at three players (the 3-player deck): shown at 3, hidden at 2 and 4
  await page.evaluate(() => { document.getElementById('rules-panel').open = true; });
  const rows = () => page.evaluate(() => ({ three: [...document.querySelectorAll('.rule[data-only-for="3"]')].map((r) => r.offsetParent !== null), visible: [...document.querySelectorAll('.rule')].filter((r) => r.offsetParent !== null).length }));
  for (const [n, shown, visible] of [[3, true, 9], [2, false, 8], [4, false, 8]]) {
    await page.check(`input[name=players][value="${n}"]`);
    const r = await rows();
    check(`landing: at ${n} players the 3-player switch is ${shown ? 'shown' : 'hidden'} (${visible} switches)`, r.three.length === 1 && r.three[0] === shown && r.visible === visible, JSON.stringify(r));
  }
  await page.click('[data-action=open-rules]');
  check('landing: the How to play dialog teaches the first fall', (await page.locator('.dialog').count()) === 1 && /First fall/.test(await page.textContent('.dialog')) && (await page.locator('.dialog .how__steps > li').count()) === 6);
  await page.close();
}

// ---------- a computer's window: the trick, your own line and your hand are all in view at the start, with no scrolling ----------
for (const [w, h, n] of [[1440, 900, 4], [1440, 900, 5], [1280, 800, 4], [1280, 800, 2], [1100, 800, 4]]) {
  const page = await newPage(w, h);
  await setup(page, { players: n, q: 'seed=7', delay: 0 });
  await page.waitForSelector('.hand .card.is-legal');
  const m = await page.evaluate(() => {
    const box = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom) }; };
    return { scrolled: window.scrollY, height: window.innerHeight, centre: box('.area-centre'), me: box('.area-me'), hand: box('.hand'), handbox: box('.handbox') };
  });
  check(`${w} x ${h}, ${n} players: the trick, your own line and every card of your hand are in view without scrolling, and none covers another`,
    m.scrolled === 0 && m.centre.top >= 0 && m.centre.bottom <= m.me.top && m.me.bottom <= m.handbox.top + 1 && m.hand.bottom <= m.height, JSON.stringify(m));
  await page.close();
}

// ---------- 4 players: the seats, the first fall, the log ----------
{
  const page = await newPage();
  await setup(page, { players: 4, names: ['Jean'] });
  await page.waitForSelector('.hand .card.is-legal');
  check('4p: seats round the table with trump and bank readable for all', (await page.locator('.seat').count()) === 4 && (await page.locator('.seat .stat--trump').count()) === 4 && (await page.locator('.seat .stat--bank').count()) === 4);
  check('4p: the first fall is a clear step', /choose your first fall/i.test(await page.textContent('.handbox__title')) && /first fall/i.test(await page.textContent('#prompt')));
  check('4p: bots show as waiting before the human chooses', /Choosing a first fall/.test(await page.textContent('.table')));
  await shot(page, 'fall-1280');
  const s = await playCounting(page);
  check('4p: 4 first falls, at least 20 card plays, the game ends', s.falls === 4 && s.plays >= 4 + 4 * 5 && (await page.locator('.end--game').count()) === 1, JSON.stringify(s));
  check('4p: every hand end showed a summary (4)', s.summaries === 4, `${s.summaries}`);
  check('4p: legal cards carry a would-win hint', s.hints > 5, `${s.hints}`);
  check('4p: the typed name is used in the ranking', /Jean/.test(await page.textContent('.ranking')));
  check('4p: the log has one trick line per trick (40)', (await logTricks(page)) === 40, `${await logTricks(page)}`);
  await shot(page, 'end-1280');
  check('4p: no horizontal scroll at the end', (await overflow(page)) <= 0);
  await page.click('.end--game [data-action=again]');
  await page.waitForSelector('.hand .card.is-legal');
  check('play again starts a new game with the same seats and an empty log', (await page.locator('.seat').count()) === 4 && (await logTricks(page)) === 0);
  await page.close();
}

// ---------- Enter on a dimmed card explains and does not play ----------
{
  const page = await newPage();
  await setup(page, { players: 4, q: 'seed=11', delay: 0 });
  // every card is legal in a first fall and on a lead: play on until a follow leaves a card dimmed
  let found = false;
  for (let i = 0; i < 300 && !found; i++) {
    if (await page.locator('.end--game').count()) break;
    if (await page.locator('#continue').count()) { await tryClick(page.locator('#continue')); continue; }
    if (await page.locator('.hand .card.is-blocked').count() && await page.locator('.hand .card.is-legal').count()) { found = true; break; }
    const legal = page.locator('.hand .card.is-legal');
    if (await legal.count()) await tryClick(legal.first()); else await page.waitForTimeout(30);
  }
  check('dimmed card: reached a follow with a dimmed card in hand', found);
  if (found) {
    const card = page.locator('.hand .card.is-blocked').first();
    const reason = await card.getAttribute('title');
    const state = () => page.evaluate(() => ({ hand: [...document.querySelectorAll('.hand .card')].map((c) => c.dataset.card).join(), log: document.querySelectorAll('.log__item').length, note: document.getElementById('note').textContent }));
    await card.focus();
    const before = await state();
    await page.keyboard.press('Enter');
    await page.waitForTimeout(400);
    const after = await state();
    check('dimmed card: Enter shows why it cannot be played', before.note === '' && !!reason && after.note === reason, JSON.stringify({ reason, note: after.note }));
    check('dimmed card: Enter does not play it', after.hand === before.hand && after.log === before.log, JSON.stringify({ before, after }));
  }
  await page.close();
}

// ---------- 2, 3 and 5 players: hands, cards and tricks ----------
for (const [n, cards, hands, tricks] of [[2, 11, 4, 10], [3, 11, 3, 10], [5, 9, 5, 8]]) {
  const page = await newPage();
  await setup(page, { players: n, types: ['human', 'easy', 'easy', 'easy', 'easy'].slice(0, n), q: `seed=${n + 10}` });
  await page.waitForSelector('.hand .card.is-legal');
  check(`${n}p: ${n} seats with trump and bank, ${cards} cards in hand`, (await page.locator('.seat').count()) === n && (await page.locator('.seat .stat--trump').count()) === n && (await page.locator('.seat .stat--bank').count()) === n && (await page.locator('.hand .card').count()) === cards && (await page.getAttribute('.table', 'data-n')) === String(n));
  check(`${n}p: the status line says Hand 1 of ${hands} and the score pad has ${hands} rows`, new RegExp(`Hand 1 of ${hands}`).test(await page.textContent('.status__line')) && (await page.locator('.side .pad tbody tr').count()) === hands);
  const s = await playCounting(page);
  check(`${n}p: ${hands} first falls, ${hands} hand summaries, the game ends`, s.falls === hands && s.summaries === hands && (await page.locator('.end--game').count()) === 1, JSON.stringify(s));
  check(`${n}p: the end screen ranks everyone and its pad has ${hands} hands`, (await page.locator('.ranking .rank').count()) === n && (await page.locator('.ranking .badge').count()) === n && (await page.locator('.rank.is-winner').count()) >= 1 && (await page.locator('.pad--end tbody tr').count()) === hands);
  check(`${n}p: the log has ${hands * tricks} trick lines`, (await logTricks(page)) === hands * tricks, `${await logTricks(page)}`);
  await page.close();
}

// ---------- pass and play: the first fall in secret ----------
for (const [label, players, types, names, humans, hands] of [
  ['2 humans', 2, ['human', 'human'], ['Jean', 'Alan'], 2, 4],
  ['3 humans and a bot', 4, ['human', 'human', 'easy', 'human'], ['Jean', 'Alan', '', 'Charles'], 3, 4],
]) {
  const page = await newPage();
  await setup(page, { players, types, names, q: 'seed=2' });
  await page.waitForSelector('.cover');
  check(`${label}: the cover offers nothing but the button that reveals the hand`, (await page.locator('.cover button').count()) === 1 && (await page.locator('.cover [data-action=reveal]').count()) === 1);
  const s = await playCounting(page);
  check(`${label}: every human chooses every first fall behind a cover (${humans * hands}), and nothing leaks behind one`, s.falls === humans * hands && s.covers >= humans * hands * 5 && s.coverLeaks === 0 && (await page.locator('.rank').count()) === players, JSON.stringify(s));
  await page.close();
}

// ---------- first fall = the top card ----------
{
  const page = await newPage();
  await setup(page, { players: 3, types: ['human', 'easy', 'easy'], rules: { LINE_LIMIT: '2', LEFTOVER: 'minus1', FIRST_FALL: 'top' }, q: 'seed=6' });
  await page.waitForSelector('.hand .card.is-legal');
  check('variant: a visible flag names the rules', /line-2\+fall-top\+leftover-minus1/.test(await page.textContent('.rules-flag')));
  check('variant: first fall top means no first-fall step, trumps already set', !/first fall/i.test(await page.textContent('.handbox__title')) && (await page.locator('.seat .stat--trump:not(.trump--none)').count()) === 3);
  const s = await playCounting(page);
  check('variant: the game ends, with no first fall chosen, and the end screen names the rules', (await page.locator('.end--game').count()) === 1 && /line-2\+fall-top\+leftover-minus1/.test(await page.textContent('.end__rules')) && s.falls === 0);
  await page.close();
}

// ---------- the discard pile ----------
{
  const page = await newPage();
  await setup(page, { players: 4, q: 'seed=11' });
  await page.waitForSelector('.hand .card.is-legal');
  const panel = page.locator('details[data-panel=discards]');
  check('discards: the table says how big the pile is, and the panel at the side starts closed', (await page.textContent('.trick__meta')) === 'Discard pile: 0' && !(await panel.evaluate((d) => d.open)));
  await page.click('details[data-panel=discards] summary');
  await playHuman(page, 120000, { until: (s) => s.plays >= 5 });
  await page.waitForSelector('.hand .card.is-legal');
  const n = Number((await page.textContent('.trick__meta')).replace(/\D/g, ''));
  check('discards: after some tricks the opened panel stays open and lists exactly that many cards', n > 0 && await panel.evaluate((d) => d.open) && (await page.locator('details[data-panel=discards] .numchip').count()) === n, `${n}`);
  await shot(page, 'discards');
  await page.close();
}

// ---------- falling and rising are shown ----------
{
  const page = await newPage(1280, 900);
  await setup(page, { players: 4, q: 'seed=11', delay: 800 });
  await page.waitForSelector('.hand .card.is-legal');
  await page.locator('.hand .card.is-legal').first().click();
  let sawFall = false; let sawRise = false; let sawDecided = false;
  const t0 = Date.now();
  for (let i = 0; i < 12 && Date.now() - t0 < 60000;) {
    if (await page.locator('.fx-fall').count()) sawFall = true;
    if (await page.locator('.fx-rise').count()) sawRise = true;
    if (await page.locator('.tplay.is-winner').count()) sawDecided = true;
    const legal = page.locator('.hand .card.is-legal');
    if (await legal.count()) { await tryClick(legal.first()); i++; } else await page.waitForTimeout(40);
    if (sawFall && sawRise && sawDecided) break;
  }
  check('animation: the trick winner is marked, losers fall, the winner rises', sawFall && sawRise && sawDecided, `fall ${sawFall} rise ${sawRise} winner ${sawDecided}`);
  await page.close();
}

const real = problems.filter((p) => !/fonts\.(googleapis|gstatic)\.com/.test(p)); // web fonts are optional, with fallbacks
check('console is clean (no errors, warnings, failed requests)', real.length === 0, real.slice(0, 5).join(' || '));

await browser.close();
close();
console.log(`screenshots: ${SHOTS}`);
done();
