// qa-lib.mjs - what the release QA scripts share (the kit's qa-run.mjs and a game's own qa/qa-game.mjs, or its own long
// checks). Kit file: never edited in a game. It reaches the game only through the port (adapter.js game()) and
// tests/game-support.mjs.
//
//   makeSite(tag)         copies the files that would be published into <system temp>/<slug>-qa[-tag]/site/<slug>-game/ and serves
//                         them on a CASE-SENSITIVE static server (a request must match a real file name exactly, as GitHub Pages
//                         does; the origin root is a 404). Returns { ORIGIN, BASE, SUB, served, requestLog, SHOTS, close, ... }.
//   createQa(tag)         the bookkeeping of a QA run on that site: check(), scenario(), newPage() (console, page errors, failed
//                         requests, HTTP 4xx and image bytes collected), shot(), the page helpers (open, begin, configure, humanStep,
//                         playHuman, finish), and finish-of-run reporting. --only=<substring> and --widths=a,b,c are read here.
//   OBSERVER              an init script: a MutationObserver that records a compact snapshot of the screen after every change in
//                         window.__snaps (screen, cover, hand, end frame, text that must never show). A game's own oracle adds its
//                         own fields by wrapping this script or writing its own.
//   playBrowserGame()     plays one whole game in a page with random legal clicks (a cover revealed, a Continue pressed) and
//                         returns { error, ms, snaps, leaks }; a game's oracle reads the snapshots.

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MIME, loadPlaywright, copyTree } from '../browser-lib.mjs';
import { game } from '../../../src/kit/adapter.js';
import * as support from '../../game-support.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const G = game();
/** kit 2.2: a one-seat game hides the seat's Player select and name box; the select is still set. */
const SOLO = G.identity.maxSeats === 1;
const FORCE = SOLO ? { force: true } : {};
export const SUB = `${G.identity.slug}-game`;

// ---------- the sub-path site ----------
export async function makeSite(tag = process.env.QA_TAG || '') {
  const TMP = path.join(os.tmpdir(), `${G.identity.slug}-qa${tag ? `-${tag}` : ''}`);
  const SITE = path.join(TMP, 'site');
  fs.rmSync(TMP, { recursive: true, force: true });
  fs.mkdirSync(path.join(TMP, 'shots'), { recursive: true });
  const served = new Set(copyTree(ROOT, path.join(SITE, SUB)).map((rel) => `${SUB}/${rel}`)); // exact-case relative paths under SITE
  const requestLog = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    if (rel.endsWith('/')) rel += 'index.html';
    if (!served.has(rel) && served.has(`${rel}/index.html`)) rel += '/index.html';
    const ok = served.has(rel);
    requestLog.push({ url: url.pathname, status: ok ? 200 : 404 });
    if (!ok) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(rel)] || 'application/octet-stream', 'cache-control': 'no-store' });
    fs.createReadStream(path.join(SITE, rel)).pipe(res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const PORT = server.address().port;
  const ORIGIN = `http://127.0.0.1:${PORT}`;
  return { TMP, SITE, SHOTS: path.join(TMP, 'shots'), served, requestLog, server, PORT, ORIGIN, BASE: `${ORIGIN}/${SUB}/`, SUB, ROOT, close: () => server.close() };
}

// ---------- in-page snapshotter ----------
export const OBSERVER = () => {
  window.__snaps = [];
  const q = (s, r = document) => r.querySelector(s);
  const qa = (s, r = document) => [...r.querySelectorAll(s)];
  const txt = (e) => (e ? e.textContent.replace(/\s+/g, ' ').trim() : null);
  const snap = () => {
    const o = {
      screen: document.body.dataset.screen, covered: document.body.dataset.covered, busy: document.body.dataset.busy,
      cover: !!q('.cover'),
      // a hand, table, log or seat behind the cover is a privacy leak
      leak: !!q('.cover') && !!q('.hand, .table, .log__list, .seat, .trick'),
      // the report form must never be open while a cover is up
      bugFormBehindCover: !!q('.cover') && !!q('#bug-form'),
      hand: qa('.hand .card').map((c) => ({ id: c.dataset.card, state: c.classList.contains('is-legal') ? 'legal' : c.classList.contains('is-blocked') ? 'blocked' : 'wait' })),
      deal: q('[data-overlay]') ? q('[data-overlay]').dataset.overlay : null,
      continue: !!q('#continue'),
      end: q('.end--game') ? { head: txt(q('#end-title')), rows: qa('.rank').length } : null,
      rulesFlag: txt(q('#rules-flag')),
      bodyBad: /undefined|NaN|\[object|null\b/.test(document.body.innerText),
    };
    const last = window.__snaps[window.__snaps.length - 1];
    const j = JSON.stringify(o);
    if (!last || last.j !== j) window.__snaps.push({ j, o, t: Math.round(performance.now()) });
  };
  window.__snap = snap;
  const start = () => { new MutationObserver(snap).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true }); snap(); };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function mulberry(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/**
 * Sets up and plays one game in `page` (made with the OBSERVER init script), humans clicking random legal cards (a
 * cover revealed, a Continue pressed, the game's own decisions through support.humanStep). Returns { error, ms, snaps,
 * leaks, plays }: `snaps` are the page's snapshots (a game's oracle feeds on them), `leaks` the snapshots that showed a
 * hand behind the cover. config: { players, types, names, rules, seed, delay, humanSeed, forced, limitMs, snapEvery }.
 */
export async function playBrowserGame(page, BASE, config) {
  const { players, types, rules = {}, seed, delay = 12, humanSeed = seed, forced = false, limitMs = 240000 } = config;
  const names = config.names || [];
  const t0 = Date.now();
  await page.goto(`${BASE}?botdelay=${delay}&seed=${seed}`);
  await page.waitForSelector('#setup-form');
  await page.check(`input[name=players][value="${players}"]`);
  for (let i = 0; i < players; i++) {
    await page.selectOption(`select[name=type${i}]`, types[i], FORCE);
    if (names[i] && !SOLO) await page.fill(`input[name=name${i}]`, names[i]);
  }
  if (Object.keys(rules).length) {
    await page.evaluate(() => { document.getElementById('rules-panel').open = true; });
    for (const [k, v] of Object.entries(rules)) await page.selectOption(`select[name="rule-${k}"]`, String(v));
  }
  if (forced) await page.check('#autoPlayForced');
  await page.evaluate(() => { window.__snaps.length = 0; });
  await page.click('#start');
  const rnd = mulberry(humanSeed * 7919 + 13);
  const humans = types.filter((t) => t === 'human').length;
  const deadline = Date.now() + limitMs;
  let plays = 0; let error = null;
  while (Date.now() < deadline) {
    if (await page.locator('.end--game').count()) break;
    if (await page.locator('.cover').count()) { await page.locator('.cover .btn--primary').click({ timeout: 4000 }).catch(() => {}); continue; }
    if (humans && typeof support.humanStep === 'function' && await support.humanStep(page, { plays: 0 })) continue;
    if (await page.locator('#continue').count()) { await page.locator('#continue').click({ timeout: 4000 }).catch(() => {}); continue; }
    const legal = page.locator('.hand .card.is-legal');
    if (humans && await legal.count()) {
      const ids = await legal.evaluateAll((els) => els.map((e) => e.dataset.card));
      const pick = ids[Math.floor(rnd() * ids.length)];
      if (await page.locator(`.hand .card[data-card="${pick}"]`).click({ timeout: 4000 }).then(() => true, () => false)) plays++;
    } else await sleep(15);
  }
  if (!(await page.locator('.end--game').count())) error = 'the game did not reach its end screen in time';
  await sleep(60);
  const snaps = await page.evaluate(() => window.__snaps.map((x) => x.o));
  return { error, ms: Date.now() - t0, snaps, leaks: snaps.filter((s) => s.leak).length, plays };
}

// ---------- the bookkeeping of one QA run ----------
export async function createQa(tag = process.env.QA_TAG || '') {
  const argv = process.argv;
  const ONLY = (argv.find((a) => a.startsWith('--only=')) || '').slice(7);
  const WIDTHS_ARG = (argv.find((a) => a.startsWith('--widths=')) || '').slice(9).split(',').filter(Boolean).map(Number);
  const WIDTHS = WIDTHS_ARG.length ? WIDTHS_ARG : [1440, 1280, 1024, 768, 390, 360];
  const chromium = await loadPlaywright();
  if (!chromium) { console.log('qa-run: Playwright not found'); process.exit(1); }
  const site = await makeSite(tag);
  const { BASE, ORIGIN, SHOTS, TMP, requestLog } = site;
  const browser = await chromium.launch();
  const results = []; // { scenario, name, pass, detail }
  const notes = [];
  const problems = []; // console errors/warnings, page errors, failed requests, HTTP >= 400
  const imageBytes = new Map();
  let current = null;

  function check(name, cond, detail = '') {
    const pass = !!cond;
    results.push({ scenario: current, name, pass, detail: String(detail || '') });
    console.log(`  ${pass ? 'PASS' : 'FAIL'} ${name}${detail && !pass ? ` -- ${detail}` : ''}`);
    return pass;
  }
  const note = (text) => { notes.push(text); console.log(`  note: ${text}`); };
  const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
  async function shot(page, name, opts = {}) {
    const file = path.join(SHOTS, `${slug(current || 'qa')}--${slug(name)}.png`);
    try { await page.screenshot({ path: file, ...opts }); } catch (e) { console.log(`  (screenshot failed: ${e.message})`); }
  }
  async function scenario(name, fn) {
    if (ONLY && !name.toLowerCase().includes(ONLY.toLowerCase())) return;
    current = name;
    console.log(`\n== ${name}`);
    const t0 = Date.now();
    try { await fn(); } catch (e) { check('scenario ran without throwing', false, e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e); }
    console.log(`   (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  }

  async function newPage(w = 1440, h = 900, opts = {}, init = null, b = browser) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, acceptDownloads: true, ...opts });
    if (init) await ctx.addInitScript(init);
    const page = await ctx.newPage();
    page.setDefaultTimeout(20000);
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(`[${current}] ${m.type()}: ${m.text()}`); });
    page.on('pageerror', (e) => problems.push(`[${current}] pageerror: ${e.message}`));
    page.on('requestfailed', (r) => problems.push(`[${current}] request failed: ${r.url()}`));
    page.on('response', async (r) => {
      if (r.status() >= 400) problems.push(`[${current}] HTTP ${r.status()} ${r.url()}`);
      const type = r.headers()['content-type'] || '';
      if (/^image\//.test(type)) { try { imageBytes.set(r.url(), (await r.body()).length); } catch { /* gone */ } }
    });
    page.__touch = !!opts.hasTouch;
    page.__w = w;
    return page;
  }
  const tryClick = (loc, opts = {}) => loc.click({ timeout: 5000, ...opts }).then(() => true, () => false);
  const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const events = (page) => page.evaluate(() => (window.dataLayer || []).map((a) => Array.from(a)).filter((a) => a[0] === 'event'));
  const storedGames = (page, key) => page.evaluate((k) => { try { return JSON.parse(localStorage.getItem(k) || '{"games":[]}').games; } catch { return null; } }, key);

  async function open(page, q = 'seed=1&botdelay=0') {
    await page.goto(`${BASE}?${q}`);
    await page.waitForSelector('#setup-form');
  }
  async function configure(page, { players = 4, types = [], names = [], rules = {}, auto = false } = {}) {
    await page.check(`input[name=players][value="${players}"]`);
    for (let i = 0; i < players; i++) {
      await page.selectOption(`select[name=type${i}]`, types[i] || (i === 0 ? 'human' : 'easy'), FORCE);
      if (names[i] && !SOLO) await page.fill(`input[name=name${i}]`, names[i]);
    }
    if (Object.keys(rules).length) {
      await page.evaluate(() => { const p = document.getElementById('rules-panel'); if (p) p.open = true; });
      for (const [k, v] of Object.entries(rules)) await page.selectOption(`select[name="rule-${k}"]`, v);
    }
    if (auto) await page.check('#autoPlayForced');
  }
  async function begin(page, o = {}, q = 'seed=1&botdelay=0') {
    await open(page, q);
    await configure(page, o);
    await page.click('#start');
  }
  const newStats = () => ({ plays: 0, covers: 0, summaries: 0, leaks: 0 });
  /** One human decision: a cover, a Continue, the game's own decision, or a card. Returns what it did. */
  async function humanStep(page, stats) {
    if (await page.locator('.end--game').count()) return 'end';
    if (await page.locator('.cover').count()) {
      stats.covers++;
      if (await page.locator('.hand, .card, .cardimg, .table, .log__list, .seat').count()) stats.leaks++;
      await tryClick(page.locator('.cover .btn--primary'));
      return 'cover';
    }
    if (typeof support.humanStep === 'function' && await support.humanStep(page, stats)) return 'game';
    if (await page.locator('#continue').count()) { if (await tryClick(page.locator('#continue'))) stats.summaries++; return 'summary'; }
    const legal = page.locator('.hand .card.is-legal');
    if (await legal.count()) {
      stats.plays++;
      if (!(await tryClick(legal.first()))) { stats.plays--; return 'retry'; }
      if (page.__touch) await tryClick(page.locator('.hand .card.is-selected'), { timeout: 1500 });
      return 'card';
    }
    await page.waitForTimeout(25);
    return 'wait';
  }
  async function playHuman(page, limitMs = 150000, until = null) {
    const stats = newStats();
    const deadline = Date.now() + limitMs;
    while (Date.now() < deadline) {
      if ((await humanStep(page, stats)) === 'end') break;
      if (until && until(stats)) break;
    }
    return stats;
  }
  const finish = (page) => page.waitForSelector('.end--game', { timeout: 120000 });

  /** Closes the browser and the server, writes qa-results.json, prints the totals and exits 1 on a failure. */
  async function report(label = 'qa-run') {
    await browser.close();
    site.close();
    const failed = results.filter((r) => !r.pass);
    fs.writeFileSync(path.join(TMP, `${label}-results.json`), `${JSON.stringify({ total: results.length, failed: failed.length, notes, results }, null, 1)}\n`);
    console.log(`\n${label}: ${results.length - failed.length} passed, ${failed.length} failed. Screenshots: ${SHOTS}`);
    if (failed.length) { for (const f of failed) console.log(`  FAIL [${f.scenario}] ${f.name}${f.detail ? ` -- ${f.detail}` : ''}`); process.exitCode = 1; }
    return failed.length === 0;
  }

  return {
    chromium, browser, site, BASE, ORIGIN, SHOTS, TMP, WIDTHS, ONLY, problems, requestLog, imageBytes, results, check, note, shot, scenario, newPage,
    tryClick, overflow, events, storedGames, open, configure, begin, newStats, humanStep, playHuman, finish, report, current: () => current,
  };
}
