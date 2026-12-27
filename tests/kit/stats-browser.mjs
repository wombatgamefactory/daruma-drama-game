// stats-browser.mjs - the kit's stats, analytics and bug-report checks in the real page (headless Chromium). Kit suite:
// never edited in a game. It reaches the game only through the port (adapter.js game()) and tests/game-support.mjs, and
// it checks every stored name against the LITERALS in support.STORED_NAMES, never against the port (a test that reads
// the port cannot catch a moved key).
//
//   games        the empty state, two all-bot games (the second under support.SWITCH when the game has one), the stats screen
//                split by rules code, the filter by keyboard, the stored records, the CSV and JSON downloads, the gtag events
//                read back from dataLayer (third-party scripts blocked), the Clear button with its confirm
//   real host    a non-local host name: the consent loader first, then the Google tag; whitelisted parameters only
//   localhost    nothing third-party is requested, and the events still queue locally
//   bug          the report button and Ctrl+Shift+B, the file name, the JSON, the archive, abandonment (game_abandoned once)
//   shared       pass-and-play: no report under the cover; a report holds only the seat on show
//   storage      localStorage blocked; no gtag at all
//   widths       the stats screen at 1440 and 390 px with 24 seeded games: no sideways scroll, each table in its own box
// What is the game's own (its record fields, its CSV columns, its section of the screen) is in the game's own file,
// support.GAME_BROWSER_SUITES.stats, which this suite runs when it has finished.
// A game with one seat (kit 2.2): no win rates, player counts, ties or shared screen; those checks are skipped with an info line.
// Flags: --require, --part=a,b, --kit-only. Screenshots go to the folder named by SHOT_DIR when it is set.
// Run: node tests/kit/stats-browser.mjs [--require] [--part=games,bug] [--kit-only]

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { suite } from './lib.mjs';
import { requireChromium, serveRepo, partFilter, runGameSuites } from './browser-lib.mjs';
import * as support from '../game-support.mjs';
import { allowedParams, EVENT_NAMES } from '../../src/kit/analytics.js';
import { createStatsStore, createRecorder, storeKey } from '../../src/kit/stats-store.js';
import { createController } from '../../src/kit/controller.js';
import { statsHtml } from '../../src/kit/stats-view.js';
import { pageKit, G, COUNTS, MIN_N, MAIN_N, MID_N, SWITCH, VARIANTS, WORD, rulesWith, switchCode, SOLO } from './page-kit.mjs';
import { dealsOk, dealsText, minDeals } from './deals.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TESTS = path.join(ROOT, 'tests');
const SHOT_DIR = process.env.SHOT_DIR ? path.resolve(process.env.SHOT_DIR) : null;
const { check, done } = suite('stats-browser');
const part = partFilter();
const info = (s) => console.log(`  info: ${s}`);

const STORED = support.STORED_NAMES;
const ALLOWED_PARAMS = allowedParams();
const TOKEN = /^[A-Za-z0-9_,.+-]{1,60}$/;
const CODE2 = SWITCH ? switchCode() : 'std';
const SW_VARIANT = SWITCH ? VARIANTS.find((v) => v.name === SWITCH.name) : null;
const N1 = MAIN_N;
const N2 = SWITCH && SW_VARIANT && SW_VARIANT.onlyFor ? SW_VARIANT.onlyFor[0] : (MID_N !== MAIN_N ? MID_N : MIN_N);
const SW_RULES = SWITCH ? { [SWITCH.name]: SWITCH.value } : {};
// The deals of the two games in 'games': a game of fixed length plays exactly dealsPerGame(n); one of variable length
// (support.dealsRange) is read back from the two stored records below, once each is checked to lie within the range.
let D1 = minDeals(N1);
let D2 = minDeals(N2);

const chromium = await requireChromium('stats-browser');
const { base: BASE, close } = await serveRepo(ROOT);
const PORT = new URL(BASE).port;
const browser = await chromium.launch();
const pageErrors = [];
const K = pageKit({ browser, base: BASE, problems: [] });
const { tryClick, setup, humanStep, newStats, finishBots, events } = K;
const types = (n, first, rest = first) => Array.from({ length: n }, (_, i) => (i === 0 ? first : rest));

// index.html defines the real gtag (it pushes onto window.dataLayer), which would overwrite any stub, so the events
// are read back from dataLayer. The third-party scripts (consent banner, GA) are blocked.
async function newPage(init, viewport = { width: 1280, height: 900 }) {
  const ctx = await browser.newContext({ viewport, acceptDownloads: true });
  if (init) await ctx.addInitScript(init);
  await ctx.route(/cdn-cookieyes\.com|googletagmanager\.com|google-analytics\.com/, (r) => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) pageErrors.push(`console: ${m.text()}`); });
  return page;
}
const start = (page, o = {}) => setup(page, { q: `seed=${o.seed || 31}`, delay: 0, ...o, types: o.types || types(o.players || N1, 'easy') });
async function openStats(page, from) {
  await page.click(`${from} [data-action=open-stats]`);
  await page.waitForSelector('.dialog .st');
}
/** A few human decisions (cards, deal-end Continues) so the game has progress worth abandoning or reporting. */
async function playSome(page, count) {
  const s = newStats();
  for (let guard = 0; guard < 900 && s.plays < count; guard++) await humanStep(page, s);
  return s.plays;
}
const handOnScreen = (page) => page.$$eval('.hand .card', (cs) => cs.map((c) => c.dataset.card));

// ---------- empty state, then two games (the second under a switch), stats, exports, analytics ----------
if (part('games')) {
  const page = await newPage();
  await page.goto(`${BASE}?botdelay=0&seed=31`);
  await page.waitForSelector('#setup-form');
  check('landing: a Stats link is in the top nav', (await page.locator('#topnav-links [data-action=open-stats]').count()) === 1);
  await openStats(page, '.landing');
  check('empty: shows the empty state', /No games recorded yet/.test(await page.textContent('.dialog .st')));
  check('empty: export buttons disabled', await page.$eval('[data-action=export-csv]', (b) => b.disabled) && await page.$eval('[data-action=export-json]', (b) => b.disabled));
  await page.keyboard.press('Escape');

  await start(page, { players: N1, reload: false });
  await finishBots(page);
  check('end screen: a Stats button is among the end buttons', (await page.locator('#end-buttons [data-action=open-stats]').count()) === 1);
  await page.click('.end [data-action=new]');
  await page.waitForSelector('#setup-form');
  await start(page, { players: N2, rules: SW_RULES, reload: false });
  await finishBots(page);
  await openStats(page, '.end');
  const lead = await page.textContent('.dialog .st__lead');
  check('stats from the end screen: 2 games played', /^\s*2\s+games played/.test(lead), lead);
  const codes = await page.$$eval('.st__table tbody th', (ths) => ths.map((t) => t.textContent.trim()));
  const sections = await page.$$eval('.st h3', (hs) => hs.map((h) => h.textContent));
  if (SOLO) {
    // (the kit's own headings are named: the game's section may have headings of its own)
    const gone = ['Win rate by seat type', 'Human against each bot level', 'Win rate by seat position', 'Scores by player count', 'Ties and the tiebreak'];
    check('stats: one seat: none of the kit\'s win-rate, player-count or tie sections; the game\'s own section, and By rules only with Playtest rules',
      gone.every((t) => !sections.includes(t)) && (!G.stats.section || sections.includes(G.stats.section.title)) && sections.includes('By rules') === (VARIANTS.length > 0), sections.join(' | '));
    if (SWITCH) check('stats: both rules codes are listed in the by-rules table, standard first', codes.includes('Standard rules') && codes.includes(CODE2) && codes.indexOf('Standard rules') < codes.indexOf(CODE2), codes.join(' | '));
  } else if (SWITCH) {
    check('stats: both rules codes are listed in the by-rules table, standard first', codes.includes('Standard rules') && codes.includes(CODE2) && codes.indexOf('Standard rules') < codes.indexOf(CODE2), codes.join(' | ')); // an exact row for the code: the table shows the bare rules code
    check('stats: all the kit\'s sections present, and the game\'s own', ['Win rate by seat type', 'Win rate by seat position', 'Scores by player count', 'Ties and the tiebreak', 'By rules', ...(G.stats.section ? [G.stats.section.title] : [])].every((s) => sections.includes(s)), sections.join(' | '));
  } else {
    check('stats: all the kit\'s sections present, and the game\'s own', ['Win rate by seat type', 'Win rate by seat position', 'Scores by player count', 'Ties and the tiebreak', ...(G.stats.section ? [G.stats.section.title] : [])].every((s) => sections.includes(s)), sections.join(' | '));
    info('this game has no Playtest switches: both games are played under the standard rules, and the by-rules table is not required');
  }
  const dlgText = await page.textContent('.dialog');
  if (SOLO) info('one seat: there is no scores-by-player-count table');
  else check(`stats: scores by player count has ${N2} and ${N1} players`, dlgText.includes(`${N2} players`) && dlgText.includes(`${N1} players`));
  check('stats: small sample flagged', (await page.locator('.st__small').count()) > 0);
  if (SWITCH) {
    await page.selectOption('[data-action=stats-filter]', CODE2);
    // the lead names the code that was chosen, so the filter picked the right one of the two games (each code has one game here)
    const escapeRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    check('stats: filtering by rules code shows just that game, and the lead names the code', new RegExp(`^\\s*1\\s+game played under ${escapeRe(CODE2)}\\b`).test(await page.textContent('.dialog .st__lead')), await page.textContent('.dialog .st__lead'));
    check('stats: after a filter change by the keyboard path, focus stays on the filter', await page.evaluate(() => document.activeElement && document.activeElement.matches('[data-action=stats-filter]')));
    await page.selectOption('[data-action=stats-filter]', 'all');
    check('stats: filter back to all', /^\s*2\s+games played/.test(await page.textContent('.dialog .st__lead')));
  }

  const stored = await K.storedGames(page, STORED.storeKey); // [] when the page wrote nothing under the literal key
  check('store: two records, the first standard and the second under the switch (or standard)', stored.length === 2 && stored[0].rules_code === 'std' && stored[1].rules_code === CODE2 && stored[0].players === N1 && stored[1].players === N2 && (!SWITCH || stored[1].rules[SWITCH.name] === SWITCH.value));
  check('store: each record counts its deals under stats.keys.deals, with one score list per deal', stored.every((g) => dealsOk(g.players, g[G.stats.keys.deals]) && g[G.stats.keys.scores].length === g[G.stats.keys.deals]));
  if (stored.length === 2) { D1 = stored[0][G.stats.keys.deals]; D2 = stored[1][G.stats.keys.deals]; }
  check('store: no name is stored for bots or for untouched default seat names', stored.every((g) => g.seats.every((s) => !('name' in s))));

  // exports
  const [csvDl] = await Promise.all([page.waitForEvent('download'), page.click('[data-action=export-csv]')]);
  check('export: csv file name from names.exportPrefix', new RegExp(`^${STORED.exportPrefix}-stats-\\d{4}-\\d{2}-\\d{2}\\.csv$`).test(csvDl.suggestedFilename()), csvDl.suggestedFilename());
  const csvText = fs.readFileSync(await csvDl.path(), 'utf8');
  const csv = csvText.trim().split('\n');
  check('export: csv has a header and one row per game, LF only', csv.length === 3 && csv[0].startsWith('date,id,seed,players,rules_code') && !csvText.includes('\r'), String(csv.length));
  check('export: csv rows carry the rules codes', csv[1].includes(',std,') && csv[2].includes(`,${CODE2},`));
  check('export: every csv row has as many fields as the header', csv.every((r) => r.split(',').length === csv[0].split(',').length));
  const [jsonDl] = await Promise.all([page.waitForEvent('download'), page.click('[data-action=export-json]')]);
  const json = JSON.parse(fs.readFileSync(await jsonDl.path(), 'utf8'));
  check('export: json is valid, holds both records identical to the store, and names the game', json.games.length === 2 && JSON.stringify(json.games) === JSON.stringify(stored) && /\.json$/.test(jsonDl.suggestedFilename()) && json.game === STORED.exportPrefix);
  check('analytics: nothing from Google is loaded on 127.0.0.1 (no consent or tag script added)', (await page.locator('script[src*="googletagmanager"], script[src*="cdn-cookieyes"]').count()) === 0);
  await page.keyboard.press('Escape');

  // analytics: setup-page events, then everything seen so far
  await page.click('.end [data-action=new]');
  await page.waitForSelector('#setup-form');
  if (SWITCH) {
    await page.evaluate(() => { document.getElementById('rules-panel').open = true; });
    await page.selectOption(`select[name="rule-${SWITCH.name}"]`, SWITCH.value);
    await page.click('[data-action=reset-rules]');
  }
  await page.click('.landing [data-action=open-rules]');
  await page.keyboard.press('Escape');
  const calls = await events(page);
  const names = calls.map((c) => c[1]);
  for (const n of ['game_start', 'hand_end', 'game_end', 'stats_viewed', 'stats_exported', 'rules_opened', ...(SWITCH ? ['variant_changed'] : [])]) check(`analytics: ${n} fired in the page`, names.includes(n));
  check(`analytics: two games started, two ended, one hand_end per ${WORD} (${D1} + ${D2})`, names.filter((n) => n === 'game_start').length === 2 && names.filter((n) => n === 'game_end').length === 2 && names.filter((n) => n === 'hand_end').length === D1 + D2, `${names.filter((n) => n === 'hand_end').length}`);
  check('analytics: every event name is known', names.every((n) => EVENT_NAMES.includes(n)));
  const keys = new Set(calls.flatMap((c) => Object.keys(c[2] || {})));
  check('analytics: page params within the whitelist', [...keys].every((k) => ALLOWED_PARAMS.includes(k)), [...keys].join(','));
  check('analytics: values are numbers or short tokens', calls.every((c) => Object.values(c[2] || {}).every((v) => typeof v === 'number' || TOKEN.test(v))));
  check('analytics: stats_exported fired for csv and json', names.filter((n) => n === 'stats_exported').length === 2);
  const ge = calls.filter((c) => c[1] === 'game_end').map((c) => c[2]);
  if (SOLO) check('analytics: one seat: game_end carries the score, rules_code and counts, and no winner, margin, tiebreak or rank',
    ge.length === 2 && ge[0].rules_code === 'std' && ge[1].rules_code === CODE2 && ge[0].player_count === 1 && ge[0].hands === D1 && ge[1].hands === D2
    && ge.every((g) => g.game_name === STORED.analyticsName && Number.isInteger(g.winning_score) && !['winner_seat_type', 'winning_margin', 'tiebreak_used', 'human_rank'].some((k) => k in g) && g.human_players === 0 && g.bot_levels.startsWith('easy')), JSON.stringify(ge));
  else check('analytics: game_end carries the result summary, rules_code and counts, with game_name from names.analyticsName',
    ge.length === 2 && ge[0].rules_code === 'std' && ge[1].rules_code === CODE2 && ge[0].player_count === N1 && ge[0].hands === D1 && ge[1].hands === D2
    && ge.every((g) => g.game_name === STORED.analyticsName && Number.isInteger(g.winning_score) && Number.isInteger(g.winning_margin) && /^(easy|shared)$/.test(g.winner_seat_type) && /^(yes|no)$/.test(g.tiebreak_used) && g.human_players === 0 && g.human_rank === undefined && g.bot_levels.startsWith('easy')), JSON.stringify(ge));
  check('analytics: game_end matches the stored record', stored.length === 2 && ge[0].winning_score === stored[0].winning_score && (SOLO || ge[0].winning_margin === stored[0].margin) && ge[1].winning_score === stored[1].winning_score);
  const he = calls.filter((c) => c[1] === 'hand_end').map((c) => c[2]);
  check(`analytics: hand_end numbers the ${WORD}s 1 to ${D1}, then 1 to ${D2}`, JSON.stringify(he.map((h) => h.hand_number)) === JSON.stringify([...Array.from({ length: D1 }, (_, i) => i + 1), ...Array.from({ length: D2 }, (_, i) => i + 1)]), JSON.stringify(he.map((h) => h.hand_number)));
  if (SWITCH) {
    const ve = calls.filter((c) => c[1] === 'variant_changed').map((c) => c[2]);
    check('analytics: variant_changed for the switch and for the reset', ve.length >= 2 && ve.some((v) => v.rules_code === CODE2) && ve[ve.length - 1].rules_code === 'std' && ve.every((v) => Object.keys(v).sort().join() === 'game_name,player_count,rules_code'), JSON.stringify(ve));
  } else info('no Playtest switches: the variant_changed checks are skipped');
  check('analytics: nothing sent says who won by name, or carries a name or a seed', !new RegExp(`bot \\d|Player|You|seed|${[...G.identity.defaultNames, 'Harbour', 'North', 'East'].join('|')}`).test(JSON.stringify(calls)));

  // the clear button, with a confirm
  await openStats(page, '.landing');
  page.once('dialog', (d) => d.dismiss());
  await page.click('[data-action=clear-stats]');
  check('clear: dismissing the confirm keeps the data', (await page.locator('.dialog .st__table').count()) > 0);
  page.once('dialog', (d) => d.accept());
  await page.click('[data-action=clear-stats]');
  await page.waitForSelector('.st__empty');
  check('clear: accepting empties the store', (await page.evaluate((k) => localStorage.getItem(k), STORED.storeKey)) === null);
  await page.close();
}

// ---------- a non-local host name: the consent banner, then the tag; events with whitelisted parameters ----------
if (part('real host')) {
  const tag = (/G-[A-Z0-9]+/.exec(fs.readFileSync(path.join(ROOT, 'tests/kit/fixtures/consent-block.html'), 'utf8')) || [''])[0];
  const b2 = await chromium.launch({ args: ['--host-resolver-rules=MAP game.example.test 127.0.0.1'] });
  const ctx = await b2.newContext({ viewport: { width: 1280, height: 900 } });
  const seen = [];
  await ctx.route(/cdn-cookieyes\.com/, (r) => { seen.push('cookieyes'); r.fulfill({ status: 200, contentType: 'text/javascript', body: 'window.__consent = "granted";' }); });
  await ctx.route(/googletagmanager\.com/, (r) => { seen.push(`gtag:${/id=(G-[A-Z0-9]+)/.exec(r.request().url())[1]}`); r.fulfill({ status: 200, contentType: 'text/javascript', body: 'window.__tagLoaded = window.__consent === "granted";' }); });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.goto(`http://game.example.test:${PORT}/?botdelay=0&seed=71`);
  await page.waitForSelector('#setup-form');
  await page.waitForTimeout(400);
  check('real host: CookieYes is requested first, then the Google tag for the shared property', tag !== '' && seen.join(',') === `cookieyes,gtag:${tag}`, seen.join(','));
  check('real host: the tag loaded only after the consent script had run', await page.evaluate(() => window.__tagLoaded === true));
  check('real host: the tag is configured in dataLayer', await page.evaluate((t) => (window.dataLayer || []).some((a) => a[0] === 'config' && a[1] === t), tag));
  await start(page, { players: MIN_N, types: types(MIN_N, 'easy'), reload: false });
  await finishBots(page);
  const calls = await events(page);
  const names = calls.map((c) => c[1]);
  const handEnds = names.filter((n) => n === 'hand_end').length;
  const geHands = (calls.find((c) => c[1] === 'game_end') || [])[2];
  check(`real host: game_start, one hand_end per ${WORD} (${dealsText(MIN_N)}) and game_end fired`, names.filter((n) => n === 'game_start').length === 1 && dealsOk(MIN_N, handEnds) && (!geHands || geHands.hands === undefined || geHands.hands === handEnds) && names.filter((n) => n === 'game_end').length === 1, names.join(','));
  check('real host: every parameter is whitelisted and a number or short token, and game_name is names.analyticsName', calls.every((c) => Object.entries(c[2] || {}).every(([k, v]) => ALLOWED_PARAMS.includes(k) && (typeof v === 'number' || TOKEN.test(v))) && c[2].game_name === STORED.analyticsName));
  check('real host: no name, seed or sentence is sent', !new RegExp(`seed|${[...G.identity.defaultNames, 'Harbour'].join('|')}`).test(JSON.stringify(calls)));
  await page.close();
  await b2.close();
}

// ---------- localhost and 127.0.0.1: nothing is requested, nothing is sent ----------
if (part('localhost')) {
  for (const host of ['127.0.0.1', 'localhost']) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    const third = [];
    page.on('request', (r) => { if (!/^(http:\/\/(127\.0\.0\.1|localhost):\d+\/|data:|blob:)/.test(r.url())) third.push(r.url()); });
    page.on('pageerror', (e) => pageErrors.push(e.message));
    await page.goto(`http://${host}:${PORT}/?botdelay=0&seed=72`);
    await page.waitForSelector('#setup-form');
    await start(page, { players: MIN_N, types: types(MIN_N, 'easy'), reload: false });
    await finishBots(page);
    await page.waitForTimeout(200);
    check(`${host}: no third-party request and no consent or tag script`, third.length === 0 && (await page.locator('script[src*="googletagmanager"], script[src*="cdn-cookieyes"]').count()) === 0, third.join(' '));
    check(`${host}: the game still queues its events locally (no hit leaves)`, (await events(page)).length > 0);
    await ctx.close();
  }
}

// ---------- human game: bug reporter, abandonment ----------
if (part('bug')) {
  const page = await newPage();
  await start(page, { players: N1, types: types(N1, 'human', 'easy'), seed: 41 });
  check('bug: button on body, on the game screen', (await page.locator('body > #bug-button').count()) === 1);
  const played = await playSome(page, 5);
  check('bug: human played some decisions', played >= 5, String(played));
  check('bug: button still there after re-renders', (await page.locator('body > #bug-button').count()) === 1);
  check('bug: button visible while a hand is on show', await page.isVisible('#bug-button'));
  await page.keyboard.press('Control+Shift+B');
  await page.waitForSelector('#bug-form');
  await page.fill('#bug-form [name=title]', 'Card would not play');
  await page.fill('#bug-form [name=happened]', 'clicked and nothing');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#bug-form button[type=submit]')]);
  const text = fs.readFileSync(await dl.path(), 'utf8');
  const rep = JSON.parse(text);
  check('bug: file name from names.reportIdPrefix, the date, an id and the title', new RegExp(`^${STORED.reportIdPrefix}-\\d{8}-\\d{6}-[a-z0-9]+-card-would-not-play\\.json$`).test(dl.suggestedFilename()), dl.suggestedFilename());
  check('bug: valid JSON that round-trips', JSON.stringify(JSON.parse(JSON.stringify(rep))) === JSON.stringify(rep) && text.trim().startsWith('{'));
  // kit 2.2: with bugReport.seatView a one-person report is the seat's view, with no seed
  const seatOnly = !!G.bugReport.seatView;
  const modeOk = seatOnly ? rep.gameMode === 'seat-view' && rep.game && rep.controller.seed === null && !/[?&]seed=/.test(rep.environment.url) : rep.gameMode === 'full' && rep.game && rep.game.kind === 'game' && rep.controller.seed === 41;
  check('bug: report has build, rules, state, diagnostics, controller and the player\'s words', rep.schemaVersion === 1 && rep.build.game === G.identity.slug && rep.controller.rulesCode === 'std' && modeOk && rep.diagnostics && Array.isArray(rep.diagnostics.cards) && Array.isArray(rep.diagnostics.legalActions) && rep.player.title === 'Card would not play' && rep.player.whatHappened === 'clicked and nothing');
  if (SOLO) check('bug: one seat: the action log covers the human\'s plays', rep.actionLog.length >= 5 && rep.actionLog.some((a) => a.seatType === 'human'), String(rep.actionLog.length));
  else check('bug: the action log covers human and bot plays', rep.actionLog.length >= 8 && new Set(rep.actionLog.map((a) => a.seatType)).size >= 2);
  check('bug: mailto link shown with the contact address', (await page.locator('.bug a[href^="mailto:info@wombatgamefactory.com?"]').count()) === 1);
  const archived = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)), STORED.archiveKey);
  check('bug: a copy is archived locally (under names.archiveKey) and equals the download', archived.length === 1 && JSON.stringify(archived[0]) === JSON.stringify(rep));
  await page.click('.bug .btn--primary');
  check('bug: modal closes', (await page.locator('.bug').count()) === 0);
  await page.keyboard.press('Control+Shift+B');
  await page.waitForSelector('.bug__past');
  await page.click('.bug__past summary');
  const [dl2] = await Promise.all([page.waitForEvent('download'), page.click('.bug__past [data-bug=redownload]')]);
  check('bug: past report re-downloads identically', JSON.stringify(JSON.parse(fs.readFileSync(await dl2.path(), 'utf8'))) === JSON.stringify(rep));
  await page.keyboard.press('Escape');
  check('bug: Escape closes the modal', (await page.locator('.bug').count()) === 0);

  // leaving a running game through Setup counts as abandoning it (once)
  const before = (await events(page)).filter((c) => c[1] === 'game_abandoned').length;
  if (await page.locator('#continue').count()) await page.click('#continue'); // a deal end may be up
  page.once('dialog', (d) => d.accept());
  await page.click('[data-action=quit]');
  await page.waitForSelector('#setup-form');
  const abandoned = (await events(page)).filter((c) => c[1] === 'game_abandoned');
  check('analytics: game_abandoned fires once when leaving a running game', before === 0 && abandoned.length === 1, `${before} -> ${abandoned.length}`);
  const ab = abandoned[0] ? abandoned[0][2] : {};
  // a game's own parameters (G.analytics.params) are its game_end results: none may ride on an abandoned game, except the setup parameters its
  // analytics.startParams adds by design to every event of a game (kit 2.1.2): the ones this game's own game_start event carried
  const startEvent = (await events(page)).find((c) => c[1] === 'game_start');
  const setupNames = startEvent ? Object.keys(startEvent[2]).filter((k) => G.analytics.params.includes(k)) : [];
  if (setupNames.length) info(`game_abandoned: the setup parameters of analytics.startParams (${setupNames.join(', ')}) are allowed on it`);
  check('analytics: game_abandoned carries usage and progress, not results (no result key, and none of the port\'s own analytics.params)', Object.keys(ab).every((k) => ALLOWED_PARAMS.includes(k) && !/winn|rank|tiebreak/.test(k) && (!G.analytics.params.includes(k) || setupNames.includes(k))) && ab.tricks >= 1 && ab.hands >= 0 && ab.human_players === 1 && ab.bot_players === N1 - 1 && ab.player_count === N1, JSON.stringify(ab));
  check('store: an abandoned game is not recorded', (await page.evaluate((k) => localStorage.getItem(k), STORED.storeKey)) === null);
  await page.close();
}

// ---------- pass-and-play: no bug report while the cover is up; a report holds only the seat's own view ----------
if (part('shared') && SOLO) info('one seat: there is no shared screen, so the pass-and-play report checks are skipped');
if (part('shared') && !SOLO) {
  const n = MID_N;
  const page = await newPage();
  await start(page, { players: n, types: ['human', 'human', 'easy', 'easy', 'easy'].slice(0, n), seed: 61 });
  await page.waitForSelector('.cover', { timeout: 30000 });
  check('cover: body is marked covered', (await page.getAttribute('body', 'data-covered')) === '1');
  check('cover: the bug button is not available', !(await page.isVisible('#bug-button')));
  await page.keyboard.press('Control+Shift+B');
  await page.waitForTimeout(200);
  check('cover: Ctrl+Shift+B opens nothing (no hands in a report)', (await page.locator('.bug').count()) === 0);
  await page.click('.cover .btn--primary');
  await page.waitForSelector('.hand .card');
  check('cover: after revealing, the button is back and the shortcut works', (await page.isVisible('#bug-button')) && (await (async () => { await page.keyboard.press('Control+Shift+B'); return page.waitForSelector('#bug-form', { timeout: 3000 }).then(() => true, () => false); })()));
  check('cover: the report form says it holds only this player\'s view', /never another player/.test(await page.textContent('.bug__lead')));
  const mine = await handOnScreen(page).catch(() => []);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+Shift+B');
  await page.waitForSelector('#bug-form');
  const mine2 = await handOnScreen(page);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#bug-form button[type=submit]')]);
  const rep = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
  const s = JSON.stringify(rep);
  check('shared-screen report: seat view only, no seed, no hands, no rng', rep.gameMode === 'seat-view' && rep.controller.seed === null && rep.game.kind === 'view' && !('hands' in rep.game) && !('rng' in rep.game) && !/"seed":\s*\d/.test(s) && !/[?&]seed=/.test(rep.environment.url), `${rep.gameMode} ${rep.controller.seed} ${Object.keys(rep.game).join(',')}`);
  check('shared-screen report: the hand is the one on screen, and the diagnostics are for it', mine.length > 0 && JSON.stringify([...rep.game.hand].sort()) === JSON.stringify([...mine2].sort()) && JSON.stringify(rep.diagnostics.cards.map((c) => c.card).sort()) === JSON.stringify([...mine2].sort()));
  await page.click('.bug .btn--primary');
  await page.close();
}

// ---------- localStorage blocked, and no gtag at all ----------
if (part('storage')) {
  {
    const page = await newPage(() => {
      const boom = () => { throw new Error('storage blocked'); };
      Object.defineProperty(window, 'localStorage', { get: boom, configurable: true });
    });
    await start(page, { players: MID_N, seed: 51, types: types(MID_N, 'easy') });
    await finishBots(page);
    check('blocked storage: game reached the end panel', (await page.locator('.end--game').count()) === 1);
    await openStats(page, '.end');
    check('blocked storage: stats screen shows the empty state', /No games recorded yet/.test(await page.textContent('.dialog .st')));
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+Shift+B');
    await page.waitForSelector('#bug-form');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#bug-form button[type=submit]')]);
    check('blocked storage: bug report still downloads', JSON.parse(fs.readFileSync(await dl.path(), 'utf8')).schemaVersion === 1);
    await page.close();
  }
  {
    const page = await newPage(() => { document.addEventListener('DOMContentLoaded', () => { window.gtag = undefined; }); });
    await start(page, { players: MID_N, seed: 52, types: types(MID_N, 'easy') });
    await finishBots(page);
    check('no gtag: game completes', (await page.locator('.end--game').count()) === 1);
    await openStats(page, '.end');
    check('no gtag: the game is still recorded locally', /^\s*1\s+game played/.test(await page.textContent('.dialog .st__lead')));
    await page.close();
  }
}

// ---------- the stats screen at 1440 and 390 px, with a spread of games in the store ----------
if (part('widths')) {
  // records from the real engine and the real recorder, put into localStorage before the page loads
  const fake = new Map();
  const store = createStatsStore(() => ({ getItem: (k) => (fake.has(k) ? fake.get(k) : null), setItem: (k, v) => fake.set(k, v), removeItem: (k) => fake.delete(k) }));
  const rec = createRecorder(store, (() => { let t = Date.UTC(2026, 10, 20, 18, 0, 0); return () => (t += 61_000); })());
  const plan = [];
  const offered = G.bots.botLevels().filter((l) => l.offered !== false).map((l) => l.id);
  const BOTS = ['easy', 'medium', 'hard'].filter((l) => offered.includes(l)); // the levels this game has
  const SW = SWITCH ? [{}, {}, {}, SW_RULES] : [{}];
  for (let i = 0; i < 24; i++) {
    const n = COUNTS[i % COUNTS.length];
    const kinds = ['human', ...Array.from({ length: n - 1 }, (_, j) => BOTS[(i + j) % BOTS.length])];
    const rules = SW[i % SW.length];
    plan.push({ n, kinds, rules: SWITCH && SW_VARIANT && SW_VARIANT.onlyFor && rules === SW_RULES && !SW_VARIANT.onlyFor.includes(n) ? {} : rules, seed: 500 + i });
  }
  for (const p of plan) {
    const ctl = createController({ seats: p.kinds.map((k) => ({ type: k === 'human' ? BOTS[Math.min(1, BOTS.length - 1)] : k })), seed: p.seed, rules: p.rules });
    ctl.runBots();
    rec.gameStart();
    rec.gameEnd({ state: ctl.state, seats: p.kinds.map((k) => ({ type: k, name: '' })), seed: p.seed });
  }
  const seeded = fake.get(storeKey());
  const codesSeeded = new Set(JSON.parse(seeded).games.map((g) => g.rules_code));
  for (const [w, h] of [[1440, 1500], [390, 3200]]) {
    const page = await newPage(null, { width: w, height: h });
    // the key the page reads is the LITERAL in support.STORED_NAMES: a port whose key moved shows an empty screen here
    await page.addInitScript((a) => { try { if (!sessionStorage.getItem('seeded')) { localStorage.setItem(a.key, a.raw); sessionStorage.setItem('seeded', '1'); } } catch { /* none */ } }, { key: STORED.storeKey, raw: seeded });
    await page.goto(`${BASE}?botdelay=0&seed=9`);
    await page.waitForSelector('#setup-form');
    await openStats(page, '.landing');
    const lead = await page.textContent('.dialog .st__lead');
    check(`${w}px: the stats screen shows the 24 seeded games`, /^\s*24\s+games played/.test(lead), lead);
    const m = await page.evaluate(() => {
      const d = document.querySelector('.dialog');
      return {
        page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        dialog: d.scrollWidth - d.clientWidth,
        tables: [...document.querySelectorAll('.st__scroll')].map((s) => ({ scrolls: s.scrollWidth > s.clientWidth, inside: s.getBoundingClientRect().right <= document.documentElement.clientWidth + 1 })),
        outside: [...document.querySelectorAll('.dialog *')].filter((e) => !e.closest('.st__scroll') && e.getBoundingClientRect().right > document.documentElement.clientWidth + 1).length,
      };
    });
    check(`${w}px: no horizontal page scroll, and the dialog does not overflow sideways`, m.page <= 0 && m.dialog <= 0, JSON.stringify(m));
    // every table the stats screen builds (the kit's five: seat type, human v level, seat position, scores by player count, by rules; and any the game's own
    // section builds) is counted from the same markup, rendered here in Node over the seeded games, so a table that vanished is a failure
    const wantTables = (statsHtml({ games: JSON.parse(seeded).games }, 'all').match(/<table/g) || []).length;
    check(`${w}px: every table (${wantTables}) sits inside its own box, and nothing else sticks out`, wantTables >= (SOLO ? 0 : 5) && m.tables.length === wantTables && m.tables.every((t) => t.inside) && m.outside === 0, `${m.tables.length} boxes, wanted ${wantTables}: ${JSON.stringify(m)}`);
    if (w === 390 && SOLO) info('one seat: no wide table, so nothing has to scroll in its box');
    if (w === 390 && !SOLO) check('390px: the wide tables scroll inside their own box', m.tables.some((t) => t.scrolls), JSON.stringify(m.tables));
    if (SWITCH) check(`${w}px: the by-rules table lists every rules code that was played (${codesSeeded.size})`, (await page.$$eval('.st__table tbody th', (t) => t.map((x) => x.textContent.trim()))).filter((x) => x === 'Standard rules' || x.includes(CODE2)).length === codesSeeded.size);
    if (SHOT_DIR) {
      fs.mkdirSync(SHOT_DIR, { recursive: true });
      await page.screenshot({ path: path.join(SHOT_DIR, `stats-${w}.png`) }).catch((e) => console.log(`  (screenshot failed: ${String(e.message).slice(0, 80)})`));
    }
    await page.close();
  }
}

check('no uncaught page errors', pageErrors.length === 0, pageErrors.join(' | '));
await browser.close();
close();
const kitOk = done();
const gameOk = runGameSuites('stats', support, TESTS);
if (!gameOk || !kitOk) process.exitCode = 1;
