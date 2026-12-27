// qa-run.mjs - the kit's browser QA over the whole page, run from a sub-path the way GitHub Pages serves it. Kit suite:
// never edited in a game. It reaches the game only through the port (adapter.js game()) and tests/game-support.mjs.
//
// 1. Copies the files that would be published into <system temp>/<slug>-qa/site/<slug>-game/ and serves <temp>/site on a
//    CASE-SENSITIVE static server (a request must match a real file name exactly, like Pages): tests/kit/qa/qa-lib.mjs.
// 2. Drives the page in headless Chromium: the paths and weight, the landing page from the sub-path, the consent banner and
//    analytics on a real-looking host name, every width, every bot level at the player counts, all-bot games, pass-and-play
//    (a hand never behind the cover), every Playtest switch value, the stats screen and its exports, the bug reporter, the
//    rules dialog and rule-book link, reduced motion, keyboard play, leaving a game (reload, Back, a new setup, Play again,
//    the speed control), the checklist (disabled controls say why, a hover never moves the page, paced bots, the report
//    button through 80 re-renders, blocked storage), accessibility basics and a clean console.
// 3. Prints PASS/FAIL per check, writes screenshots to <temp>/<slug>-qa/shots/ and a JSON summary beside them. Exit 1 on a
//    failure. The game's own scenarios are in the game's own file (support.GAME_BROWSER_SUITES.qa), run when this has finished.
//
// A game with one seat (kit 2.2): pass-and-play and bot pacing are skipped with a note, each bot level plays the one seat
// itself in the all-bot games, and the end frame is checked for having no ranking.
//
// Needs Playwright (not a dependency of this repo; see tests/kit/browser-lib.mjs).
// Run: node tests/kit/qa/qa-run.mjs [--only=<scenario substring>] [--widths=390,1440] [--kit-only]   (QA_TAG=<tag> keeps two runs apart)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createQa, OBSERVER, playBrowserGame } from './qa-lib.mjs';
import { runGameSuites } from '../browser-lib.mjs';
import * as support from '../../game-support.mjs';
import { dealsOk, dealsText, minDeals } from '../deals.mjs';
import { G, COUNTS, MIN_N, MAX_N, MAIN_N, MID_N, WORD, SWITCH, VARIANTS, plain, rulesWordsFor, SOLO, ranked, waitForTurn, copiesOf } from '../page-kit.mjs';

const TESTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const STORED = support.STORED_NAMES;
const qa = await createQa();
const { check, note, shot, scenario, newPage, tryClick, overflow, events, storedGames, open, configure, begin, newStats, humanStep, playHuman, finish, BASE, ORIGIN, WIDTHS, problems, requestLog, site } = qa;
const { served, SUB } = site;
const ROOT = site.ROOT;
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const tokensLeft = /\{\{[A-Z_]+\}\}/.test(html);
const types = (n, first, rest = first) => Array.from({ length: n }, (_, i) => (i === 0 ? first : rest));
const levelsAll = G.bots.botLevels().filter((l) => l.offered !== false).map((l) => l.id);
const rulesFor = (v, value) => ({ [v.name]: value });
const rulesCodeOf = (v, value, n) => G.engine.rulesCode(G.engine.resolveVariants({ ...G.engine.DEFAULT_RULES, ...rulesFor(v, value) }), n);

// ============================================================================================
await scenario('Static: every referenced path is an exact-case match; lower-case names; sizes', async () => {
  const refs = [];
  const textFiles = [...served].filter((f) => /\.(html|css|js)$/.test(f) && !f.includes('/tests/'));
  for (const f of textFiles) {
    const text = fs.readFileSync(path.join(site.SITE, f), 'utf8');
    for (const m of text.matchAll(/["'(=]\s*((?:\.{1,2}\/)?[A-Za-z0-9_][A-Za-z0-9_./-]*\.(?:js|css|png|webp|jpg|json|pdf|md|svg))\b/g)) refs.push({ from: f, ref: m[1] });
  }
  const lower = new Map([...served].map((f) => [f.toLowerCase(), f]));
  const bad = [];
  for (const { from, ref } of refs) {
    const cands = [path.posix.normalize(path.posix.join(path.posix.dirname(from), ref)), path.posix.normalize(`${SUB}/${ref}`)];
    if (cands.some((c) => served.has(c))) continue;
    const near = cands.map((c) => lower.get(c.toLowerCase())).find(Boolean);
    if (near) bad.push(`${from} -> ${ref} (is ${near})`);
  }
  check(`every reference that resolves is an exact-case match (${refs.length} references)`, bad.length === 0, bad.slice(0, 3).join('; '));
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/manifest.json'), 'utf8'));
  check('manifest has no absolute or Windows paths', manifest.assets.every((a) => !/^([A-Za-z]:|[\\/])/.test(a.file) && !/\\/.test(a.file)));
  check('manifest files marked real or placeholder are served', manifest.assets.filter((a) => a.status !== 'missing').every((a) => served.has(`${SUB}/assets/${a.file}`)));
  {
    const page = await newPage();
    const dead = [];
    for (const a of manifest.assets.filter((x) => x.status !== 'missing')) {
      const r = await page.request.get(`${BASE}assets/${a.file}`);
      if (r.status() !== 200) dead.push(`${a.file} ${r.status()}`);
    }
    check('every manifest image answers 200 from the sub-path', dead.length === 0, dead.slice(0, 3).join(', '));
    await page.close();
  }
  // README.md, KIT-CHANGELOG.md and PORTING.md keep their capitals; every other published file is lower case
  check('names are lower-case with no spaces (the capitalised document names aside)', [...served].every((f) => !/\s/.test(f) && (/^[^/]+\/[A-Z][A-Z0-9-]*\.md$/.test(f) || f === f.toLowerCase())), [...served].filter((f) => /\s/.test(f) || (f !== f.toLowerCase() && !/^[^/]+\/[A-Z][A-Z0-9-]*\.md$/.test(f))).slice(0, 3).join(', '));
  const big = [...served].filter((f) => fs.statSync(path.join(site.SITE, f)).size > 500 * 1024 && !(G.identity.rulebookUrl && f === `${SUB}/${G.identity.rulebookUrl}`) && !/\/rules\/[a-z0-9-]+\.pdf$/.test(f) && !((support.SWEEP && support.SWEEP.extraSizeAllow) || []).some((x) => f === `${SUB}/${x}`));
  check('no file over 500 KB except the printed rule book', big.length === 0, big.join(', '));
});

await scenario('Landing from the sub-path', async () => {
  for (const w of [1440, 390]) {
    const page = await newPage(w, 900);
    qa.imageBytes.clear();
    await open(page);
    await page.waitForLoadState('networkidle');
    const kb = [...qa.imageBytes.values()].reduce((a, b) => a + b, 0) / 1024;
    check(`first paint at ${w}px: images under 2 MB`, kb < 2048, `${kb.toFixed(0)} KB`);
    await shot(page, `landing-${w}`);
    await page.close();
  }
  const page = await newPage();
  await open(page);
  check('title is the game name', (await page.title()) === G.identity.name);
  check('meta description is present and not empty', (await page.getAttribute('meta[name=description]', 'content')).length > 10);
  check('hook is the tagline', (await page.textContent('.hero__hook')) === G.identity.tagline);
  if (tokensLeft) note('index.html still has unfilled tokens: the og, canonical and og:image checks are skipped');
  else {
    // only these four must be https (og:type, og:title ... are not addresses); og:url and canonical are the published address
    const sel = ['meta[property="og:url"]', 'meta[property="og:image"]', 'meta[name="twitter:image"]', 'link[rel=canonical]'];
    const found = await page.$$eval(sel.join(', '), (els) => els.map((e) => ({ k: e.getAttribute('property') || e.getAttribute('name') || e.getAttribute('rel'), v: e.content || e.href })));
    check('og:url, og:image, twitter:image and canonical are all there and absolute https', found.length === 4 && found.every((x) => /^https:\/\//.test(x.v)), JSON.stringify(found));
    check('og:url and canonical equal the published address, and the og:image file is in the repo', found.filter((x) => /^(og:url|canonical)$/.test(x.k)).every((x) => x.v === G.identity.publishUrl) && served.has(`${SUB}/${(found.find((x) => x.k === 'og:image') || { v: '' }).v.replace(G.identity.publishUrl, '')}`), JSON.stringify(found));
  }
  if (G.identity.rulebookUrl) {
    const href = await page.getAttribute('a[data-action=rulebook]', 'href');
    const r = await page.request.get(BASE + href);
    check('rule book link answers 200', href === G.identity.rulebookUrl && r.status() === 200, `${href} ${r.status()}`);
    check('rule book link opens in a new tab with noopener', (await page.getAttribute('a[data-action=rulebook]', 'target')) === '_blank' && /noopener/.test(await page.getAttribute('a[data-action=rulebook]', 'rel')));
    const rulesFiles = [...served].filter((f) => f.startsWith(`${SUB}/rules/`));
    check('rules/ holds only the file the page links to', rulesFiles.length === 1 && rulesFiles[0] === `${SUB}/${G.identity.rulebookUrl}`, rulesFiles.join(', '));
  } else {
    check('no rule-book link on the page and nothing under rules/ (identity.rulebookUrl is empty)', (await page.locator('a[data-action=rulebook]').count()) === 0 && ![...served].some((f) => f.startsWith(`${SUB}/rules/`) && /\.pdf$/.test(f)));
  }
  check('the favicon loads', (await (await page.request.get(`${BASE}assets/favicon.png`)).status()) === 200);
  const text = await page.textContent('body');
  check('no stray personal name or address on screen', !/@/.test(text) && !new RegExp(`\\b${'De' + 'an'}\\b(?! ${'Mor' + 'ris'})`).test(text));
  // the designer credit is the kit's (src/kit/landing.js footer); a kit change that lost it would otherwise go unnoticed
  check('the footer shows the designer credit line, once', ((await page.textContent('.footer')).match(new RegExp(`Game design: ${'De' + 'an'} ${'Mor' + 'ris'}`, 'g')) || []).length === 1, await page.textContent('.footer'));
  check('the origin root is not the game (404)', (await page.request.get(`${ORIGIN}/`)).status() === 404);
  await page.close();
});

await scenario('Consent banner and analytics on a real host name', async () => {
  const b2 = await qa.chromium.launch({ args: ['--host-resolver-rules=MAP game.example.test 127.0.0.1'] });
  const ctx = await b2.newContext({ viewport: { width: 1280, height: 900 } });
  const seen = [];
  await ctx.route(/cdn-cookieyes\.com|googletagmanager\.com/, (route) => { seen.push(route.request().url()); route.fulfill({ status: 200, contentType: 'text/javascript', body: '/* stub */' }); });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => problems.push(`[${qa.current()}] pageerror: ${e.message}`));
  await page.goto(`http://game.example.test:${site.PORT}/${SUB}/?seed=1`);
  await page.waitForSelector('#setup-form');
  await page.waitForTimeout(300);
  check('CookieYes is requested first, then the Google tag', seen.length === 2 && /cdn-cookieyes\.com/.test(seen[0]) && /googletagmanager\.com\/gtag\/js\?id=G-/.test(seen[1]), seen.join(' | '));
  check('the Google tag is configured in dataLayer', (await page.evaluate(() => (window.dataLayer || []).some((a) => a[0] === 'config' && /^G-/.test(a[1])))));
  await b2.close();
  const page2 = await newPage();
  const third = [];
  page2.on('request', (r) => { if (!r.url().startsWith(ORIGIN)) third.push(r.url()); });
  await open(page2);
  check('nothing third-party loads on 127.0.0.1', third.length === 0, third.join(' '));
  await page2.close();
});

await scenario('Responsive landing at every width, every seat, rules panel open', async () => {
  for (const w of WIDTHS) {
    const page = await newPage(w, 900, w < 700 ? { hasTouch: true, isMobile: true } : {});
    await open(page);
    await page.check(`input[name=players][value="${MAX_N}"]`);
    await page.evaluate(() => { const p = document.getElementById('rules-panel'); if (p) p.open = true; });
    check(`${w}px: no sideways scroll`, (await overflow(page)) <= 0);
    const out = await page.evaluate((vw) => [...document.querySelectorAll('main *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > vw + 1 || r.left < -1); }).length, w);
    check(`${w}px: nothing outside the viewport`, out === 0, `${out} elements`);
    await shot(page, `landing-${MAX_N}-seats-${w}`);
    await page.close();
  }
});

await scenario('Human v bots to the end (every level, the player counts)', async () => {
  const plan = SOLO ? { easy: COUNTS } : { easy: COUNTS, medium: [...new Set([MIN_N, MAIN_N])], hard: COUNTS };
  if (SOLO) note('one seat: a human game has no bot in it, so one human game here; every level plays the seat in "All-bot games"');
  for (const [level, counts] of Object.entries(plan)) {
    if (!levelsAll.includes(level)) continue;
    for (const n of counts) {
      const page = await newPage(1280, 900);
      await begin(page, { players: n, types: types(n, 'human', level), names: ['Harbour'] }, `seed=${n}&botdelay=0`);
      await waitForTurn(page);
      if (level === 'hard') {
        await page.evaluate(() => { window.__gap = 0; let last = performance.now(); setInterval(() => { const t = performance.now(); window.__gap = Math.max(window.__gap, t - last - 50); last = t; }, 50); });
      }
      const s = await playHuman(page);
      check(`${level} ${n}p: the game ends with a ranking of ${n}`, (await page.locator('.end--game').count()) === 1 && await ranked(page, n), JSON.stringify(s));
      if (level === 'hard') {
        const gap = await page.evaluate(() => window.__gap);
        check(`hard ${n}p: the page never froze (longest main-thread gap under 250 ms)`, gap < 250, `${gap.toFixed(0)} ms`);
        check(`hard ${n}p: decisions came from the Worker`, (await page.evaluate(() => document.body.dataset.botMode)) === 'worker');
      }
      const stored = await storedGames(page, STORED.storeKey);
      check(`${level} ${n}p: the finished game was recorded once`, stored.length === 1 && stored[0].players === n);
      if (n === MAIN_N || (level === 'hard' && n === MAX_N)) await shot(page, `${level}-${n}p-end`);
      await page.close();
    }
  }
});

await scenario('All-bot games at every seat count', async () => {
  const mixes = (n) => Array.from({ length: n }, (_, i) => ['easy', 'medium', 'hard', 'easy', 'medium'][i % 5]).map((l) => (levelsAll.includes(l) ? l : 'easy'));
  // one seat: every level offered plays it in turn
  const tables = SOLO ? levelsAll.map((l) => [MIN_N, [l]]) : COUNTS.map((n) => [n, mixes(n)]);
  for (const [n, mix] of tables) {
    const page = await newPage();
    await begin(page, { players: n, types: mix }, `seed=${n + 20}&botdelay=0`);
    await finish(page);
    check(`${n} bots: finishes by itself with a ranking`, await ranked(page, n));
    check(`${n} bots: no hand is shown`, (await page.locator('.hand .card').count()) === 0);
    const stored = (await storedGames(page, STORED.storeKey))[0];
    check(`${n} bots: recorded with ${dealsText(n)} ${WORD}s and no human seat`, dealsOk(n, stored[G.stats.keys.deals]) && stored.seats.every((s) => s.type === 'bot'), JSON.stringify(stored.seats));
    if (n === MAIN_N) await shot(page, 'bots-end');
    await page.close();
  }
});

await scenario('Pass-and-play', async () => {
  if (SOLO) { note('one seat: nobody to pass the device to, so the pass-and-play checks are skipped'); return; }
  // [players, humans, width]: two humans at the fewest seats, two at the middle count on a phone, three at the most seats, and every seat human at the
  // middle count on a phone (touch: two taps a card)
  const plan = [[MIN_N, Math.min(2, MIN_N), 1280], [MID_N, Math.min(2, MID_N), 390], [MAX_N, Math.min(3, MAX_N), 1280], [MID_N, MID_N, 390]];
  for (const [n, humans, w] of plan) {
    const page = await newPage(w, 900, w < 700 ? { hasTouch: true, isMobile: true } : {});
    await page.addInitScript(OBSERVER);
    await begin(page, { players: n, types: Array.from({ length: n }, (_, i) => (i < humans ? 'human' : 'easy')), names: ['North', 'East', 'South'] }, `seed=${n + 40}&botdelay=0`);
    await page.waitForSelector('.cover', { timeout: 30000 });
    if (w < 700) await shot(page, `cover-${n}p-${w}`);
    const cover = await page.$eval('.cover', (e) => { const r = e.getBoundingClientRect(); return [r.width, r.height, innerWidth, innerHeight]; });
    check(`${humans} humans in ${n}p: the cover fills the viewport`, cover[0] >= cover[2] - 1 && cover[1] >= cover[3] - 1);
    const words = ['Pass the device', 'It is your turn to play. Everyone else look away.'];
    const coverText = (await page.textContent('.cover')).replace(/\s+/g, ' ');
    const rest = coverText.replace(/Pass to .*? show my hand/, '').replace(new RegExp(words.map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g'), '');
    check(`${humans} humans in ${n}p: the cover names no cards, scores or totals`, !/\d|pts|Total/.test(rest.trim()) && rest.trim().length < 12, rest);
    // while a cover is up the report button is hidden and its shortcut opens nothing (a cover must not leak the screen through a report)
    check(`${humans} humans in ${n}p at ${w}px: the report button is hidden under the cover and Ctrl+Shift+B does nothing`, await (async () => {
      const shown = await page.$eval('#bug-button', (b) => getComputedStyle(b).display !== 'none');
      await page.keyboard.press('Control+Shift+B');
      await page.waitForTimeout(150);
      return !shown && (await page.locator('#bug-form').count()) === 0 && (await page.locator('.cover').count()) === 1;
    })());
    check(`${humans} humans in ${n}p at ${w}px: the DOM under the cover holds no hand, table, seat or log`, await page.evaluate(() => !document.querySelector('.hand, .hand .card, .cardimg, .table, .seat, .trick, .log__list')));
    const s = await playHuman(page, 150000);
    check(`${humans} humans in ${n}p: the game ends`, (await page.locator('.end--game').count()) === 1, JSON.stringify(s));
    // A cover is due before a human decision whenever the human to act is not the one whose hand was last shown. Every seat plays one card in every trick
    // and the trick count of a deal is handSize(n), so within a trick any two humans acting one after the other are different seats: at least (humans - 1)
    // covers per trick, and at least handSize(n) tricks in each of at least minDeals(n) deals (dealsPerGame(n), or the low end of dealsRange(n)). (Only the first human of a trick can be the same seat as the last
    // human of the one before, when that seat leads again.) A cover missing before some decisions would fall below this; a seat that never got one could not act
    // at all. The bound holds because `begin` leaves "Play forced cards for me" off, so every card is a click.
    const minCovers = (humans - 1) * support.handSize(n) * minDeals(n);
    check(`${humans} humans in ${n}p: a cover before every human decision (at least ${minCovers}), never a leak`, s.covers >= minCovers && s.leaks === 0 && (await page.evaluate(() => window.__snaps.filter((x) => x.o.leak).length)) === 0, JSON.stringify(s));
    check(`${humans} humans in ${n}p: the report form never opened behind a cover`, (await page.evaluate(() => window.__snaps.filter((x) => x.o.bugFormBehindCover).length)) === 0);
    check(`${humans} humans in ${n}p: the observer never saw the page without a coherent screen`, (await page.evaluate(() => window.__snaps.every((x) => !x.o.bodyBad))));
    await page.close();
  }
  // a whole game played by clicks of random legal cards through the shared harness: a hand never shows behind a cover
  {
    const n = MID_N;
    const page = await newPage(1440, 1000, {}, OBSERVER);
    const out = await playBrowserGame(page, BASE, { players: n, types: ['human', 'human', 'easy', 'easy', 'easy'].slice(0, n), names: ['North', 'East'], seed: 7001 });
    check('random play through the shared harness: the game ends, nothing leaks behind a cover, nothing reads undefined or NaN', !out.error && out.leaks === 0 && out.snaps.every((x) => !x.bodyBad) && out.snaps.length > 20, `${out.error || ''} ${out.snaps.length} snapshots, ${out.leaks} leaks`);
    await page.close();
  }
});

await scenario('Every non-standard rules value', async () => {
  if (!VARIANTS.length) { note('this game has no Playtest switches: nothing to play under'); check('no Playtest switches, so no rules value to play under', true); return; }
  for (const def of VARIANTS) {
    for (const value of def.values.filter((x) => x !== def.default)) {
      const page = await newPage();
      const n = def.onlyFor ? def.onlyFor[0] : MAIN_N;
      await begin(page, { players: n, types: types(n, 'easy'), rules: rulesFor(def, value) }, 'seed=61&botdelay=0');
      await page.waitForSelector('.rules-flag, .end--game', { timeout: 30000 });
      await finish(page);
      const code = rulesCodeOf(def, value, n);
      const words = rulesWordsFor({ ...G.engine.DEFAULT_RULES, ...rulesFor(def, value) }, code);
      check(`${def.name}=${value}: the end panel names the rules`, (await page.textContent('.end__rules')).includes(words));
      const stored = (await storedGames(page, STORED.storeKey))[0];
      check(`${def.name}=${value}: the stored rules code matches`, stored.rules_code === code && stored.rules[def.name] === value, JSON.stringify([stored.rules_code, code]));
      await page.close();
    }
  }
});

await scenario('Stats screen and exports', async () => {
  const page = await newPage();
  await open(page);
  await page.click('.landing [data-action=open-stats]');
  check('empty state first', /No games recorded yet/.test(await page.textContent('.dialog .st')));
  await page.keyboard.press('Escape');
  const v0 = VARIANTS[0];
  for (let i = 0; i < 3; i++) {
    const n = i % 2 ? MIN_N : MAIN_N;
    await configure(page, { players: n, types: types(n, 'easy').map((t, j) => (j === 2 && levelsAll.includes('medium') ? 'medium' : t)), rules: i === 2 && v0 && (!v0.onlyFor || v0.onlyFor.includes(n)) ? rulesFor(v0, v0.values.find((x) => x !== v0.default)) : {} });
    await page.click('#start');
    await finish(page);
    if (i < 2) { await page.click('.end [data-action=new]'); await page.waitForSelector('#setup-form'); }
  }
  await page.click('.end [data-action=open-stats]');
  await page.waitForSelector('.dialog .st');
  check('three games listed', /^\s*3\s+games played/.test(await page.textContent('.dialog .st__lead')));
  const stored = await storedGames(page, STORED.storeKey);
  const [csvDl] = await Promise.all([page.waitForEvent('download'), page.click('[data-action=export-csv]')]);
  const csvText = fs.readFileSync(await csvDl.path(), 'utf8');
  const rows = csvText.trim().split('\n');
  check('CSV: LF only, a row per game, every row the same field count', rows.length === 4 && !csvText.includes('\r') && rows.every((r) => r.split(',').length === rows[0].split(',').length));
  const [jsonDl] = await Promise.all([page.waitForEvent('download'), page.click('[data-action=export-json]')]);
  check('JSON equals the store', JSON.stringify(JSON.parse(fs.readFileSync(await jsonDl.path(), 'utf8')).games) === JSON.stringify(stored));
  await page.keyboard.press('Escape');
  await page.close();
  const phone = await newPage(390, 844, { hasTouch: true, isMobile: true });
  await phone.addInitScript((a) => { try { localStorage.setItem(a.k, JSON.stringify({ v: 1, games: a.games })); } catch { /* ignore */ } }, { k: STORED.storeKey, games: stored });
  await open(phone);
  await phone.click('.landing [data-action=open-stats]');
  await phone.waitForSelector('.dialog .st');
  check('390px: the stats dialog has no sideways scroll and its tables sit in scroll boxes', (await overflow(phone)) <= 0 && (await phone.locator('.st__scroll .st__table').count()) >= (SOLO ? (VARIANTS.length ? 1 : 0) : 4));
  check('390px: the dialog buttons are tall enough to tap', await phone.$$eval('.dialog__buttons .btn', (bs) => bs.every((b) => b.getBoundingClientRect().height >= 34)));
  await shot(phone, 'stats-390');
  await phone.close();
});

await scenario('Bug reporter', async () => {
  const page = await newPage();
  await open(page);
  await page.keyboard.press('Control+Shift+B');
  await page.waitForSelector('#bug-form');
  const [dl0] = await Promise.all([page.waitForEvent('download'), page.click('#bug-form button[type=submit]')]);
  check('landing page: a report downloads as valid JSON', JSON.parse(fs.readFileSync(await dl0.path(), 'utf8')).schemaVersion === 1);
  const mail = await page.$eval('.bug a[href^="mailto:"]', (a) => a.getAttribute('href'));
  check('the mailto names only the public contact address', mail.startsWith('mailto:info@wombatgamefactory.com?') && (mail.match(/@/g) || []).length === 1);
  await page.keyboard.press('Escape');
  await configure(page, { players: MID_N });
  await page.click('#start');
  await waitForTurn(page);
  await playHuman(page, 20000, (s) => s.plays >= 3);
  await page.keyboard.press('Control+Shift+B');
  await page.waitForSelector('#bug-form');
  await shot(page, 'bug-modal');
  const [dl1] = await Promise.all([page.waitForEvent('download'), page.click('#bug-form button[type=submit]')]);
  const rep = JSON.parse(fs.readFileSync(await dl1.path(), 'utf8'));
  const held = G.bugReport.seatView ? rep.gameMode === 'seat-view' && rep.controller.seed === null : rep.game && rep.game.kind === 'game'; // kit 2.2
  check('mid-game: the report holds the state and the action log', rep.game && held && rep.actionLog.length >= 3);
  // the report carries the user agent, the page address and the player's typed text, which is where a stray address or path would come from
  const leak = /@|[A-Za-z]:\x5c|\/Users\//; // an address, a drive-letter path (\x5c is a backslash) or a home-folder path
  const body = JSON.stringify(rep).replace(/info@wombatgamefactory\.com/g, '');
  check('the mid-game report holds no email address, no drive-letter path and no home-folder path (the public address aside)', !leak.test(body), (body.match(new RegExp(`.{0,20}(${leak.source}).{0,20}`)) || [''])[0]);
  await page.keyboard.press('Escape');
  await playHuman(page);
  await page.keyboard.press('Control+Shift+B');
  await page.waitForSelector('#bug-form');
  const [dl2] = await Promise.all([page.waitForEvent('download'), page.click('#bug-form button[type=submit]')]);
  check('end screen: a report downloads, with the game over', JSON.parse(fs.readFileSync(await dl2.path(), 'utf8')).game.phase === 'over');
  await page.keyboard.press('Escape');
  await page.close();
  for (const w of WIDTHS) {
    const p = await newPage(w, 900, w < 700 ? { hasTouch: true, isMobile: true } : {});
    await begin(p, { players: MAIN_N });
    await waitForTurn(p);
    await p.evaluate(() => document.querySelector('.hand').scrollIntoView({ block: 'center' }));
    const overlap = await p.evaluate(() => {
      const b = document.getElementById('bug-button').getBoundingClientRect();
      return [...document.querySelectorAll('.hand .card')].filter((c) => { const r = c.getBoundingClientRect(); return !(r.right < b.left || r.left > b.right || r.bottom < b.top || r.top > b.bottom); }).length;
    });
    check(`${w}px: with the hand scrolled into view the bug button never covers a card`, overlap === 0, `${overlap}`);
    await p.close();
  }
});

await scenario('Rules dialog and rule book link', async () => {
  const how = plain(G.setup.howToPlayHtml({ ...G.engine.DEFAULT_RULES })).slice(0, 60);
  for (const w of [1280, 390, 360]) {
    const page = await newPage(w, 800, w < 700 ? { hasTouch: true, isMobile: true } : {});
    await open(page);
    await page.click('.landing [data-action=open-rules]');
    check(`${w}px: the dialog opens with the game's How to play, has the rule book link when there is one, and fits`, (await page.locator('.dialog').count()) === 1 && (await page.textContent('.dialog')).replace(/\s+/g, ' ').includes(how) && (await page.locator('.dialog a[data-action=rulebook]').count()) === (G.identity.rulebookUrl ? 1 : 0) && (await overflow(page)) <= 0);
    if (w === 390) await shot(page, 'rules-390');
    const n = (await events(page)).filter((c) => c[1] === 'rules_opened').length;
    check(`${w}px: rules_opened was queued`, n === 1, `${n}`);
    await page.close();
  }
});

await scenario('Responsive sweep: three player counts at every width', async () => {
  const counts = [...new Set([MIN_N, MAIN_N, MAX_N])];
  for (const w of WIDTHS) {
    for (const n of counts) {
      const page = await newPage(w, 844, w < 700 ? { hasTouch: true, isMobile: true } : {});
      await begin(page, { players: n, types: types(n, 'human', 'easy').map((t, i) => (i === 1 && levelsAll.includes('medium') ? 'medium' : t)) }, 'seed=9&botdelay=0');
      await waitForTurn(page);
      const first = await page.$$eval('.hand .card', (cs) => cs.map((c) => c.getBoundingClientRect().width));
      check(`${w}px ${n}p: first screen fits and hand cards are at least 36 px wide`, (await overflow(page)) <= 0 && Math.min(...first) >= 36, `min ${Math.min(...first).toFixed(0)}`);
      if (n === MAIN_N) await shot(page, `start-${n}p-${w}`);
      let sawSummary = false;
      for (let i = 0; i < 400 && !sawSummary; i++) { await humanStep(page, newStats()); if (await page.locator('#continue').count()) sawSummary = true; }
      if (sawSummary) {
        check(`${w}px ${n}p: the ${WORD} end fits`, (await overflow(page)) <= 0);
        if (n === MAIN_N) await shot(page, `${WORD}-end-${n}p-${w}`);
        await tryClick(page.locator('#continue'));
      }
      const s = await playHuman(page);
      check(`${w}px ${n}p: the end panel shows and nothing scrolls sideways`, (await page.locator('.end--game').count()) === 1 && (await overflow(page)) <= 0, JSON.stringify(s));
      if (n === MAIN_N) await shot(page, `end-${n}p-${w}`);
      await page.close();
    }
  }
});

await scenario('Reduced motion', async () => {
  const dflt = await newPage();
  await begin(dflt, { players: MID_N }, 'seed=11&botdelay=800');
  await waitForTurn(dflt);
  check('by default cards transition', parseFloat(await dflt.$eval('.hand .card', (e) => getComputedStyle(e).transitionDuration)) > 0);
  await dflt.close();
  const rm = await newPage(1280, 900, { reducedMotion: 'reduce' });
  await begin(rm, { players: MID_N }, 'seed=11&botdelay=800');
  await waitForTurn(rm);
  check('with reduced motion the transitions and animations are off', parseFloat(await rm.$eval('.hand .card', (e) => getComputedStyle(e).transitionDuration)) === 0 && (await rm.$eval('.hand .card', (e) => getComputedStyle(e).animationName)) === 'none');
  await rm.close();
});

await scenario('Keyboard play', async () => {
  const page = await newPage();
  await begin(page, { players: MID_N, auto: false });
  await waitForTurn(page);
  await page.focus('.hand .card.is-legal');
  await page.keyboard.press('Home');
  const first = await page.evaluate(() => document.activeElement.dataset.card);
  await page.keyboard.press('End');
  const last = await page.evaluate(() => document.activeElement.dataset.card);
  check('Home and End move to the first and last card', !!first && !!last && first !== last);
  const blocked = page.locator('.hand .card.is-blocked');
  if (await blocked.count()) {
    await blocked.first().focus();
    await page.keyboard.press('Enter');
    check('Enter on a dimmed card explains why it cannot be played', (await page.textContent('#note')).length > 10);
  } else check('Enter on a dimmed card explains why it cannot be played (no dimmed card this deal)', true);
  await page.focus('.hand .card.is-legal');
  const id = await page.evaluate(() => document.activeElement.dataset.card);
  const had = await copiesOf(page, id);
  await page.keyboard.press('Enter');
  const gone = await page.waitForFunction(([i, b]) => [...document.querySelectorAll('.hand .card')].filter((e) => e.dataset.card === i).length < b || document.querySelector('.cover, #continue, .end--game'), [id, had], { timeout: 10000 }).then(() => true, () => false);
  check('Enter on a legal card plays it', gone, id);
  await page.click('[data-action=open-rules]');
  await page.keyboard.press('Tab');
  check('a dialog keeps focus inside it', await page.evaluate(() => !!document.activeElement.closest('.dialog')));
  await page.keyboard.press('Escape');
  await page.close();
});

await scenario('Leaving a game, reload, Back, changing the setup, Play again, speed', async () => {
  const page = await newPage();
  await begin(page, { players: MID_N }, 'seed=71&botdelay=0');
  await waitForTurn(page);
  await playHuman(page, 20000, (s) => s.plays >= 3);
  page.once('dialog', (d) => d.dismiss());
  await page.click('[data-action=quit]');
  check('Cancel keeps the game', (await page.locator('.hand').count()) === 1 && (await page.locator('#setup-form').count()) === 0);
  if (await page.locator('#continue').count()) await page.click('#continue');
  page.once('dialog', (d) => d.accept());
  await page.click('[data-action=quit]');
  await page.waitForSelector('#setup-form');
  const ab = (await events(page)).filter((c) => c[1] === 'game_abandoned').length;
  check('game_abandoned fires once', ab === 1, `${ab}`);
  check('an abandoned game is not recorded in the stats', (await page.evaluate((k) => localStorage.getItem(k), STORED.storeKey)) === null);
  // changing the setup: leave, pick another count and start again
  check(`after leaving, the setup form keeps the last choices (${MID_N} players)`, (await page.$eval('input[name=players]:checked', (e) => e.value)) === String(MID_N));
  const other = MID_N === MIN_N ? MAX_N : MIN_N;
  await page.check(`input[name=players][value="${other}"]`);
  await page.click('#start');
  await waitForTurn(page);
  check(`changed to ${other} players: a new game with ${support.handSize(other)} cards each`, (await page.locator('.hand .card').count()) === support.handSize(other));
  // the speed control cycles
  const sp = page.locator('[data-action=speed]');
  const labels = [await sp.textContent()];
  for (let i = 0; i < 3; i++) { await sp.click(); labels.push(await sp.textContent()); }
  check('the speed button cycles Normal, Fast, Instant and back', JSON.stringify(labels.map((x) => x.replace('Speed: ', ''))) === JSON.stringify(['Normal', 'Fast', 'Instant', 'Normal']), labels.join('|'));
  // reload mid-game. A one-seat setup page has no seat avatar to load ahead of the game, so there the images are waited for:
  // leaving the page while one is on its way would be logged as a failed request
  const loaded = () => (SOLO ? page.waitForFunction(() => [...document.images].every((i) => i.complete)) : null);
  await loaded();
  await page.reload();
  await page.waitForSelector('#setup-form');
  check('a reload mid-game returns to the setup page without an error (the game is not resumed)', (await page.locator('.hand').count()) === 0);
  // Back
  await page.click('#start');
  await waitForTurn(page);
  await loaded();
  await page.goBack().catch(() => {});
  await page.waitForTimeout(300);
  note(`Back in the middle of a game goes to ${page.url() === 'about:blank' ? 'a blank page (it leaves the game, which is lost)' : page.url()}`);
  await page.close();
  // Play again after the end of a game: same setup, next seed
  const p2 = await newPage();
  await begin(p2, { players: MID_N, types: types(MID_N, 'easy').map((t, i) => (i === 1 && levelsAll.includes('medium') ? 'medium' : t)) }, 'seed=80&botdelay=0');
  await finish(p2);
  const firstSeed = (await storedGames(p2, STORED.storeKey))[0].seed;
  await p2.click('.end [data-action=again]');
  await finish(p2);
  const games = await storedGames(p2, STORED.storeKey);
  check('Play again starts another game with the same setup and the next seed', games.length === 2 && games[1].players === MID_N && String(Number(firstSeed) + 1) === String(games[1].seed) && JSON.stringify(games[1].seats.map((s) => s.level)) === JSON.stringify(games[0].seats.map((s) => s.level)), JSON.stringify(games.map((g) => g.seed)));
  await p2.close();
});

await scenario('Checklist: disabled controls explain themselves; a hover never moves the page; bots are paced; the report button survives re-renders; storage can be blocked', async () => {
  // empty stats: the export and clear buttons are disabled and say why
  const empty = await newPage();
  await open(empty);
  await empty.click('.landing [data-action=open-stats]');
  await empty.waitForSelector('.dialog .st');
  const dis = await empty.$$eval('.dialog button:disabled', (bs) => bs.map((b) => [b.textContent.trim(), b.title]));
  check('empty stats: Export CSV, Export JSON and Clear are disabled, each with a reason in its tooltip', dis.length === 3 && dis.every(([, t]) => /No games recorded yet/.test(t)), JSON.stringify(dis));
  await empty.close();
  // the setup page: a disabled control is only a bot level the game does not offer, and it says so
  const land = await newPage();
  await open(land);
  const bad = await land.$$eval('button:disabled, input:disabled, select:disabled, option:disabled', (els) => els.filter((e) => !(e.title || e.getAttribute('aria-label') || /not available/.test(e.textContent))).length);
  check('setup page: nothing is disabled without a reason', bad === 0, `${bad}`);
  await land.close();
  // hovering a card shows its hint; the line has a fixed height, so the page never jumps under the pointer
  for (const w of [390, 600, 800, 1024, 1440]) {
    const hp = await newPage(w, 900, w < 700 ? { hasTouch: true, isMobile: true } : {});
    await begin(hp, { players: MAX_N }, 'seed=2&botdelay=0');
    await waitForTurn(hp);
    const hover = async (label) => {
      await hp.mouse.move(2, 2);
      await hp.waitForFunction(() => [...document.images].every((i) => i.complete), null, { timeout: 8000 }).catch(() => {});
      await hp.evaluate(() => document.fonts && document.fonts.ready).catch(() => {});
      await hp.waitForTimeout(400);
      const rest = await hp.evaluate(() => document.documentElement.scrollHeight);
      const cards = hp.locator('.hand .card.is-legal');
      const n = await cards.count();
      const seenH = new Set();
      let longest = 0;
      for (let i = 0; i < n; i++) {
        await cards.nth(i).scrollIntoViewIfNeeded();
        const b = await cards.nth(i).boundingBox();
        await hp.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
        const r = await hp.evaluate(() => ({ h: document.documentElement.scrollHeight, len: document.querySelector('#preview').textContent.length }));
        seenH.add(r.h);
        longest = Math.max(longest, r.len);
      }
      await hp.mouse.move(2, 2);
      const rest2 = await hp.evaluate(() => document.documentElement.scrollHeight);
      check(`${w}px ${label}: hovering each of the ${n} playable cards (longest hint ${longest} characters) never changes the page height (${rest} px at rest)`, seenH.size === 1 && [...seenH][0] === rest && rest2 === rest, `${[...seenH].join(',')} v ${rest} / ${rest2}`);
    };
    await hover('leading');
    const hs = newStats();
    while (hs.plays < 4) await humanStep(hp, hs);
    // (a one-seat game may ask for a decision of its own first: support.humanStep makes it)
    for (let i = 0; i < 400 && !(await hp.locator('.hand .card.is-legal').count()); i++) {
      if (!(SOLO && typeof support.humanStep === 'function' && await support.humanStep(hp, hs))) await hp.waitForTimeout(25);
    }
    await hover('following');
    await hp.close();
  }
  // a game with paced bots: the bots answer one redraw at a time, a dimmed card gives a reason, the report button stays
  const page = await newPage();
  // kit 2.1.1: the human sits third (seat 3) when there is one, else last, so a two-seat game has a human and one bot. `botReplies` is how many separate
  // bot redraws the page must show after the human's card: 2 for three or more seats (as before: three bursts, counting the click's own, and 500 ms),
  // 1 for a duel, where one bot can only answer once before the human is up again.
  const humanAt = Math.min(2, MAIN_N - 1);
  const botReplies = Math.min(2, MAIN_N - 1);
  if (botReplies < 2) note(`bot pacing: ${MAIN_N} seats leave one bot, so the page must show ${1 + botReplies} separate redraws over ${250 * botReplies} ms (3 over 500 ms with three or more seats)`);
  await begin(page, { players: MAIN_N, types: Array.from({ length: MAIN_N }, (_, i) => (i === humanAt ? 'human' : 'easy')) }, 'seed=12&botdelay=250');
  if (!SOLO) await page.waitForSelector('.hand .card', { timeout: 20000 });
  await waitForTurn(page);
  await page.evaluate(() => { window.__t = []; const t0 = performance.now(); new MutationObserver(() => window.__t.push(Math.round(performance.now() - t0))).observe(document.getElementById('app'), { childList: true, subtree: true }); });
  await tryClick(page.locator('.hand .card.is-legal').first());
  if (page.__touch) await tryClick(page.locator('.hand .card.is-selected'), { timeout: 1500 });
  await page.waitForFunction(() => !document.querySelector('.hand .card.is-legal'), null, { timeout: 5000 }).catch(() => {});
  await waitForTurn(page, '.hand .card.is-legal, #continue, .overlay');
  const times = await page.evaluate(() => window.__t);
  const bursts = times.reduce((n, t, i) => n + (i === 0 || t - times[i - 1] > 80 ? 1 : 0), 0);
  if (SOLO) note('one seat: no bot replies to a human, so the bot-pacing check is skipped');
  else check('bot turns are visibly paced: their replies came as separate redraws spread over time (not all at once)', bursts >= 1 + botReplies && times[times.length - 1] >= 250 * botReplies, `${bursts} bursts, last redraw at ${times[times.length - 1]} ms`);
  await waitForTurn(page);
  const blockedTitles = await page.$$eval('.hand .card.is-blocked', (cs) => cs.map((c) => c.title));
  check('your turn: every dimmed card has a reason in its tooltip', blockedTitles.every((t) => t.length > 10), JSON.stringify(blockedTitles.slice(0, 2)));
  const disabledNoTitle = await page.$$eval('button:disabled, [aria-disabled=true]', (els) => els.filter((e) => !(e.title || e.getAttribute('aria-label'))).length);
  check('in a game: every disabled or dimmed control has a tooltip or label', disabledNoTitle === 0, `${disabledNoTitle}`);
  const st = newStats();
  let bugGone = 0;
  for (let i = 0; i < 80; i++) { await humanStep(page, st); if (!(await page.isVisible('#bug-button'))) bugGone++; }
  check('the report button stays on screen through 80 re-rendering steps of play', bugGone === 0, `${bugGone}`);
  await page.close();
  // storage blocked: the game plays to the end and the stats screen says there is nothing
  const blockedPage = await newPage(1280, 900, {}, () => { Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } }); });
  await begin(blockedPage, { players: MIN_N, types: types(MIN_N, 'easy') }, 'seed=5&botdelay=0');
  await finish(blockedPage);
  check('with localStorage blocked a game still plays to the end and shows its ranking', await ranked(blockedPage, MIN_N));
  await blockedPage.click('.end [data-action=open-stats]');
  await blockedPage.waitForSelector('.dialog .st');
  check('with localStorage blocked the stats screen shows the empty state, not an error', /No games recorded yet/.test(await blockedPage.textContent('.dialog .st')));
  await blockedPage.close();
});

await scenario('Accessibility basics: names and contrast', async () => {
  const page = await newPage(1280, 900);
  await begin(page, { players: MAIN_N }, 'seed=2&botdelay=0');
  await waitForTurn(page);
  const lacking = await page.evaluate(() => {
    const name = (e) => (e.getAttribute('aria-label') || '').trim() || (e.getAttribute('aria-labelledby') ? (document.getElementById(e.getAttribute('aria-labelledby')) || {}).textContent : '') || (e.labels && e.labels[0] ? e.labels[0].textContent : '') || e.textContent.trim() || e.getAttribute('title') || (e.querySelector('img[alt]:not([alt=""])') || { alt: '' }).alt || '';
    return [...document.querySelectorAll('button, a[href], input, select, textarea, [role=button]')].filter((e) => !e.hidden && e.getClientRects().length && !name(e).trim()).map((e) => `${e.tagName}.${e.className}`);
  });
  check('every visible button, link and field has a name', lacking.length === 0, lacking.join(', '));
  const badImg = await page.evaluate(() => [...document.querySelectorAll('img')].filter((i) => !i.hasAttribute('alt')).length);
  check('every image has an alt attribute (empty for decoration)', badImg === 0, `${badImg}`);
  const contrast = await page.evaluate(() => {
    const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const parse = (s) => { const m = s.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(',').map(Number); return { c: p.slice(0, 3), a: p.length > 3 ? p[3] : 1 }; };
    // The colours behind an element: the nearest opaque background colour, or - when a gradient sits in front of it first - every
    // colour stop of that gradient (the worst stop decides, so a light text on a dark gradient is not read as light on the page).
    const bgs = (e) => {
      for (let x = e; x; x = x.parentElement) {
        const cs = getComputedStyle(x);
        const p = parse(cs.backgroundColor);
        if (p && p.a > 0.9) return [p.c];
        const stops = /gradient\(/.test(cs.backgroundImage) ? [...cs.backgroundImage.matchAll(/rgba?\([^)]+\)/g)].map((m) => parse(m[0])).filter((q) => q && q.a > 0.9).map((q) => q.c) : [];
        if (stops.length) return stops;
      }
      return [[255, 255, 255]];
    };
    const out = [];
    for (const e of document.querySelectorAll('body *')) {
      if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 1)) continue;
      const cs = getComputedStyle(e);
      if (cs.visibility === 'hidden' || cs.display === 'none' || e.getClientRects().length === 0) continue;
      const fg = parse(cs.color); if (!fg) continue;
      const L1 = lum(fg.c);
      const ratio = Math.min(...bgs(e).map((b) => { const L2 = lum(b); return (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05); }));
      out.push({ ratio: Math.round(ratio * 100) / 100, px: parseFloat(cs.fontSize), cls: `${e.tagName.toLowerCase()}.${String(e.className).split(' ')[0]}`, text: e.textContent.trim().slice(0, 24) });
    }
    return out;
  });
  const low = contrast.filter((x) => x.ratio < 4.5 && x.px < 18).sort((a, b) => a.ratio - b.ratio);
  check('no small text (under 18 px) is below 3:1 contrast on its own background', low.every((x) => x.ratio >= 3), JSON.stringify(low.filter((x) => x.ratio < 3).slice(0, 5)));
  if (low.length) note(`small text under 4.5:1 on the game screen: ${low.length} of ${contrast.length} text elements; lowest ${JSON.stringify(low.slice(0, 3))}`);
  await page.close();
});

// ============================================================================================
await scenario('Console and server log', async () => {
  check('no console errors or warnings, no failed requests, no HTTP 4xx across the whole run', problems.length === 0, problems.slice(0, 4).join(' || '));
  const missing = requestLog.filter((r) => r.status === 404 && r.url !== '/');
  check('the server log has no 404 (the origin root aside)', missing.length === 0, missing.slice(0, 3).map((r) => r.url).join(' '));
});

const ok = await qa.report('qa-run');
const gameOk = runGameSuites('qa', support, TESTS);
if (!gameOk || !ok) process.exitCode = 1;
