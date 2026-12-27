// stats-game-browser.mjs - what is this game's own in the stored record, the stats screen and the analytics events of
// the real page. The shared checks (the store, exports, events, bug report, blocked storage) are in
// tests/kit/stats-browser.mjs, which runs this file when it has finished (tests/game-support.mjs GAME_BROWSER_SUITES).
// Needs Playwright; prints SKIPPED without it, or exits 1 with --require. Run: node tests/stats-game-browser.mjs [--require]

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { suite } from './lib.mjs';
import { requireChromium, serveRepo } from './kit/browser-lib.mjs';
import { pageKit } from './kit/page-kit.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { check, done } = suite('stats-game-browser');

const chromium = await requireChromium('stats-game-browser');
const { base: BASE, close } = await serveRepo(ROOT);
const browser = await chromium.launch();
const problems = [];
const K = pageKit({ browser, base: BASE, problems });
const { newPage, setup } = K;
const events = (page) => page.evaluate(() => (window.dataLayer || []).map((a) => Array.from(a)).filter((a) => a[0] === 'event'));

{
  const ctxPage = await newPage(1280, 900);
  await ctxPage.context().route(/cdn-cookieyes\.com|googletagmanager\.com|google-analytics\.com/, (r) => r.abort());
  const page = ctxPage;
  await setup(page, { players: 2, types: ['easy', 'easy'], q: 'seed=71', delay: 0 });
  await page.waitForSelector('.end--game', { timeout: 90000 });
  await page.click('.end [data-action=open-stats]');
  await page.waitForSelector('.dialog .st');
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('daruma-stats-v1')).games);
  const g = stored[0];
  check('2p store: one record, 4 hands of 2 scores, 40 tricks, standard rules', stored.length === 1 && g.players === 2 && g.hands === 4 && g.hand_scores.length === 4 && g.hand_scores.every((h) => h.length === 2) && g.tricks === 40 && g.seats.length === 2 && g.rules_code === 'std' && Array.isArray(g.rise_sizes) && g.lost_cards.length === 2, JSON.stringify(g).slice(0, 200));
  const text = await page.textContent('.dialog');
  check('2p stats: a "2 players" row, the tiebreak sentence and no NaN', /2 players/.test(text) && /fewest cards on their line/.test(text.replace(/the fewest cards on their line/, 'the fewest cards on their line')) && !/NaN|undefined/.test(text));
  const calls = await events(page);
  const ge = calls.filter((c) => c[1] === 'game_end').map((c) => c[2]);
  const gs = calls.filter((c) => c[1] === 'game_start').map((c) => c[2]);
  check('2p analytics: game_start sends player_count 2, no humans, two bots and standard rules', gs.length === 1 && gs[0].player_count === 2 && gs[0].human_players === 0 && gs[0].bot_players === 2 && gs[0].rules_code === 'std', JSON.stringify(gs));
  const he = calls.filter((c) => c[1] === 'hand_end').map((c) => c[2]);
  check('2p analytics: four hand_end events of 10 tricks, then game_end with hands 4, tricks 40 and the trump share', he.length === 4 && he.every((h) => h.tricks === 10) && ge.length === 1 && ge[0].player_count === 2 && ge[0].hands === 4 && ge[0].tricks === 40 && ge[0].winning_score === g.winning_score && Number.isInteger(ge[0].trump_trick_pct) && ge[0].trump_trick_pct >= 0 && ge[0].trump_trick_pct <= 100 && ge[0].game_name === 'daruma-drama', JSON.stringify(ge));
  // a second game under other rules: the filter keeps the keyboard through two changes running
  await page.keyboard.press('Escape');
  await page.click('.end [data-action=new]');
  await page.waitForSelector('#setup-form');
  await page.evaluate(() => { document.getElementById('rules-panel').open = true; });
  await page.selectOption('select[name="rule-LINE_LIMIT"]', '2');
  await page.click('#start');
  await page.waitForSelector('.end--game', { timeout: 90000 });
  await page.click('.end [data-action=open-stats]');
  await page.waitForSelector('[data-action=stats-filter]');
  await page.focus('[data-action=stats-filter]');
  const state = () => page.evaluate(() => ({ focused: !!document.activeElement && document.activeElement.matches('[data-action=stats-filter]'), value: document.querySelector('[data-action=stats-filter]').value }));
  await page.keyboard.press('ArrowDown');
  const first = await state();
  await page.keyboard.press('ArrowDown');
  const second = await state();
  check('stats filter: two keyboard changes running, with focus kept each time', first.focused && first.value !== 'all' && second.focused && second.value !== first.value, JSON.stringify({ first, second }));
  await page.close();
}

// ---------- a game left half way: the bug report taken during it, and the event that says it was left ----------
{
  const page = await newPage(1280, 900);
  await page.context().route(/cdn-cookieyes\.com|googletagmanager\.com|google-analytics\.com/, (r) => r.abort());
  await setup(page, { players: 4, q: 'seed=11', delay: 0 });
  await page.waitForSelector('.hand .card.is-legal');
  await K.playHuman(page, 60000, { until: (s) => s.plays >= 6 });
  await page.waitForSelector('.hand .card.is-legal, #continue');
  await page.click('#bug-button');
  await page.waitForSelector('#bug-form');
  await page.fill('#bug-form [name=title]', 'mid-game');
  await page.fill('#bug-form [name=happened]', 'checking');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#bug-form button[type=submit]')]);
  const text = fs.readFileSync(await dl.path(), 'utf8');
  const report = JSON.parse(text);
  check('mid-game bug report: game and diagnostics are there, and no section came out as an "error"', !!report.game && !!report.diagnostics && !JSON.stringify(report).includes('"error"'), (JSON.stringify(report).match(/"error":"[^"]{0,120}/) || [''])[0]);
  await page.keyboard.press('Escape');
  if (await page.locator('#continue').count()) await page.click('#continue');
  page.once('dialog', (d) => d.accept());
  await page.click('[data-action=quit]');
  await page.waitForSelector('#setup-form');
  const left = (await events(page)).filter((c) => c[1] === 'game_abandoned').map((c) => c[2]);
  check('analytics: game_abandoned carries no trump share (a result, only for finished games)', left.length === 1 && !Object.keys(left[0]).some((k) => /trump/.test(k)), JSON.stringify(left));
  await page.close();
}

check('no page errors or console errors', problems.filter((p) => !/fonts\.|googletagmanager|cookieyes|Failed to load resource|request failed/.test(p)).length === 0, problems.slice(0, 3).join(' | '));
await browser.close();
close();
done();
