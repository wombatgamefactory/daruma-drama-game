// page-kit.mjs - the page-driving helpers the kit's browser suites share (ui-browser, stats-browser, qa/qa-run) and a
// game's own browser files may reuse. Kit file: never edited in a game. It reaches the game only through the port
// (adapter.js game()) and tests/game-support.mjs, and it needs Playwright only through the `browser` it is given.
//
//   pageKit({ browser, base, problems, shots })  -> { newPage, shot, tryClick, tryPress, setup, humanStep, playHuman,
//                                                      overflow, newStats, levelsOffered, ... }
//
// "Make the human's next move" is humanStep(): a cover is revealed, a deal end is continued (#continue), a decision the
// game owns is made by support.humanStep(page, stats) (null when there is none), and otherwise the first legal card is
// played. A one-seat game (kit 2.2: SOLO) uses ranked() and waitForTurn() below. Everything a game may need to add (its own marks at a lead, a different card) goes in through `opts.beforePlay`.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { game } from '../../src/kit/adapter.js';
import * as support from '../game-support.mjs';
import { copyTree } from './browser-lib.mjs';

export const G = game();

/** The player counts the game offers, the smallest, the largest, and the one the setup page opens on. */
export const COUNTS = G.identity.playerCounts;
export const MIN_N = Math.min(...COUNTS);
export const MAX_N = Math.max(...COUNTS);
/** The count of the main human-v-bots game: 4 when offered (the page's own default), else the largest. */
export const MAIN_N = COUNTS.includes(4) ? 4 : MAX_N;
/** A count between the smallest and largest (3 when offered), for the bot-v-bot and pass-and-play games. */
export const MID_N = COUNTS.includes(3) ? 3 : COUNTS[Math.floor(COUNTS.length / 2)];
/** The deal word, capitalised ("hand" -> "Hand"), for check names. */
export const WORD = G.deal.word;
/** A Playtest switch to flip, or null. support.SWITCH wins; the first VARIANTS row is the fallback only for the landing checks. */
export const SWITCH = support.SWITCH || null;
export const VARIANTS = G.engine.VARIANTS;

/** The rules object a switch gives: the defaults with one value changed. */
export const rulesWith = (name, value) => ({ ...G.engine.DEFAULT_RULES, [name]: value });
/** The rules code of the switch support.SWITCH names. */
export function switchCode(sw = SWITCH) {
  if (!sw) return 'std';
  return G.engine.rulesCode(G.engine.resolveVariants(rulesWith(sw.name, sw.value)), MAIN_N);
}
/** The words the page uses for a non-standard setup: the game's ui.rulesText when it has one, else the rules code. */
export function rulesWordsFor(rules, code) {
  const text = typeof G.ui.rulesText === 'function' ? String(G.ui.rulesText(rules) || '') : '';
  return text ? text.replace(/\.$/, '') : code;
}

/** HTML to plain text, for comparing a builder's output with what the page shows. */
export const plain = (html) => String(html).replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** kit 2.2: a game with one seat. Its setup page keeps the seat's controls in the form but hidden. */
export const SOLO = G.identity.maxSeats === 1;
/** For selectOption on a control a one-seat setup page hides. Empty (the usual checks) for every other game. */
export const FORCE = SOLO ? { force: true } : {};

/** The game-end frame ranks `n` seats; a one-seat game's frame is up and has no ranking list. */
export async function ranked(page, n) {
  if (!SOLO) return (await page.locator('.rank').count()) === n;
  // (only the kit's own list, a child of the frame: a game may well call a card's rank "rank" in its score pad or on its table)
  return (await page.locator('.end--game').count()) === 1 && (await page.locator('.end--game > ol.ranking').count()) === 0;
}

/**
 * Waits for `selector` (a playable card unless told otherwise). A one-seat game may ask for a decision of its own first
 * (support.humanStep), with no bot to move the game on, so there the decisions are made while waiting.
 */
export async function waitForTurn(page, selector = '.hand .card.is-legal', timeout = 30000) {
  let made = 0; // returned: how many of the game's own decisions it took to get there
  if (SOLO && typeof support.humanStep === 'function') {
    const deadline = Date.now() + timeout;
    const stats = { plays: 0, covers: 0, summaries: 0, gameSteps: 0 };
    while (Date.now() < deadline && !(await page.locator(selector).count())) {
      if (await support.humanStep(page, stats)) made++; else await sleep(30);
    }
  }
  await page.waitForSelector(selector, { timeout });
  return made;
}

/**
 * How many cards with this id the hand holds, and a wait for there to be fewer than `had`: the sign that a card was played.
 * (The size of the hand is not: a game may refill it at once, as one whose hand is the open ends of its columns does.)
 */
export const copiesOf = (page, id) => page.evaluate((i) => [...document.querySelectorAll('.hand .card')].filter((e) => e.dataset.card === i).length, id);
export const cardGone = (page, id, had, timeout = 8000) => page.waitForFunction(([i, n]) => [...document.querySelectorAll('.hand .card')].filter((e) => e.dataset.card === i).length < n, [id, had], { timeout }).then(() => true, () => false);

/** A new, empty folder under the system temp folder (a fixed name would collide with the last run on Windows). */
export const tmpFolder = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

/**
 * A copy of the repo whose port is wrapped in the kit's phase-mode adapter (tests/kit/phase-port.mjs), for a game whose
 * deal end is a playback modal: the same page then runs with the deal end as a resting engine phase and a Continue action.
 * Returns the folder. The real port moves to src/game/port-real.js; nothing in `root` is touched.
 */
export function makePhaseSiteCopy(root) {
  return siteCopyWith(root, 'kit-phase-site-', 'phase-site-port.js');
}

/**
 * kit 2.1: a copy of the repo whose port is wrapped by tests/kit/options-port.mjs (setup extras, a per-turn option with
 * engine.cardAction, ui.onFrame), so the page's wiring of those optional fields is proved on any game. Returns the folder.
 */
export function makeOptionsSiteCopy(root) {
  return siteCopyWith(root, 'kit-options-site-', 'options-site-port.js');
}

/**
 * kit 2.1.1: a copy of the repo whose port is narrowed to two seats (tests/kit/fixtures/duel-site-port.js: playerCounts [2], maxSeats 2),
 * so the kit's tests can be run on a duel whatever the game offers. Returns the folder. Only for a game that offers 2 players.
 */
export function makeDuelSiteCopy(root) {
  return siteCopyWith(root, 'kit-duel-site-', 'duel-site-port.js', 'port-duel-base.js'); // not port-real.js: the options and phase copies are made from this one and use that name
}

/**
 * kit 2.1.3: a copy of the repo whose port adds one analytics.startParams parameter (tests/kit/fixtures/startparams-site-port.js), so the kit's
 * tests are run on a game whose events carry setup parameters whatever the game does. Returns the folder.
 */
export function makeStartParamsSiteCopy(root) {
  return siteCopyWith(root, 'kit-startparams-site-', 'startparams-site-port.js', 'port-startparams-base.js');
}

/**
 * kit 2.2: a copy of the repo whose port is narrowed to one seat by tests/kit/solo-port.mjs (fixtures/solo-site-port.js), so the
 * kit's tests are run on a solo game that can be lost. The demo's engine only. Returns the folder.
 */
export function makeSoloSiteCopy(root) {
  return siteCopyWith(root, 'kit-solo-site-', 'solo-site-port.js', 'port-solo-base.js');
}

/**
 * kit 2.2: a copy of the repo whose bots take two free actions before each decision (tests/kit/free-port.mjs), so the page is
 * asked the same question, by its stamp, three times running. Returns the folder.
 */
export function makeFreeSiteCopy(root) {
  return siteCopyWith(root, 'kit-free-site-', 'free-site-port.js');
}

function siteCopyWith(root, prefix, fixture, inner = 'port-real.js') {
  const dest = tmpFolder(prefix);
  copyTree(root, dest, { rename: (rel) => (rel === 'src/game/port.js' ? `src/game/${inner}` : rel) });
  // the wrapper port is a fixture (not a .mjs, so the purity scan does not read it as one of this suite's own imports)
  const wrapper = fs.readFileSync(new URL(`./fixtures/${fixture}`, import.meta.url), 'utf8');
  fs.writeFileSync(path.join(dest, 'src/game/port.js'), wrapper);
  return dest;
}

export function pageKit({ browser, base, problems = [], shots = null, label = '' }) {
  /** A new page in its own context. `opts` are Playwright context options; `init` an init script. */
  async function newPage(w = 1280, h = 900, opts = {}, init = null, b = browser) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, acceptDownloads: true, ...opts });
    if (init) await ctx.addInitScript(init);
    const page = await ctx.newPage();
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(`${label}[${w}] ${m.type()}: ${m.text()}`); });
    page.on('pageerror', (e) => problems.push(`${label}[${w}] pageerror: ${e.message}`));
    page.on('requestfailed', (r) => problems.push(`${label}[${w}] request failed: ${r.url()}`));
    page.on('response', (r) => { if (r.status() >= 400) problems.push(`${label}[${w}] HTTP ${r.status()} ${r.url()}`); });
    page.__touch = !!opts.hasTouch;
    page.__w = w;
    return page;
  }

  /** A screenshot is evidence for a human, never a pass/fail check: failing to take one must not end the run. */
  const shot = (page, name, full = true) => (shots
    ? page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: full }).catch((e) => console.log(`  (screenshot ${name} failed: ${String(e.message).slice(0, 80)})`))
    : Promise.resolve());

  /** A click that gives up after a few seconds and says so, instead of waiting out Playwright's 30 s default and throwing. */
  async function tryClick(locator, opts = {}) {
    try { await locator.click({ timeout: 5000, ...opts }); return true; } catch { return false; }
  }

  /** A real finger on a touch page (tap events), a mouse click elsewhere. */
  async function tryPress(page, locator, opts = {}) {
    if (!page.__touch) return tryClick(locator, opts);
    try { await locator.tap({ timeout: 5000, ...opts }); return true; } catch { return false; }
  }

  const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

  /** Which bot levels the seat menu offers, read from the setup page itself (not "human"). */
  async function levelsOffered(q = 'seed=1') {
    const page = await newPage();
    await page.goto(`${base}?${q}`);
    await page.waitForSelector('#setup-form');
    const levels = await page.$$eval(`select[name=type${SOLO ? 0 : 1}] option:not([disabled])`, (o) => o.map((x) => x.value).filter((v) => v !== 'human'));
    await page.close();
    return levels;
  }

  /** Types for `n` seats: `first` for seat 1, then `rest`. */
  const seatsOf = (n, first, rest = first) => Array.from({ length: n }, (_, i) => (i === 0 ? first : rest));

  /**
   * Opens the setup page and starts a game. `types` are the seat types by position; `names` typed names; `rules` the
   * switches { NAME: value }; `q` the URL query; `delay` the bot pause in ms; `forced` ticks "Play forced cards for me";
   * `reload: false` starts from the page already open.
   */
  async function setup(page, { players = MAIN_N, types = [], names = [], rules = {}, q = 'seed=11', delay = 40, forced = false, reload = true, start = true } = {}) {
    if (reload) await page.goto(`${base}?botdelay=${delay}&${q}`);
    await page.waitForSelector('#setup-form');
    await page.check(`input[name=players][value="${players}"]`);
    for (let i = 0; i < players; i++) {
      await page.selectOption(`select[name=type${i}]`, types[i] || (i === 0 ? 'human' : 'easy'), FORCE);
      if (names[i] && !SOLO) await page.fill(`input[name=name${i}]`, names[i]);
    }
    if (Object.keys(rules).length) {
      await page.evaluate(() => { const p = document.getElementById('rules-panel'); if (p) p.open = true; });
      for (const [k, v] of Object.entries(rules)) await page.selectOption(`select[name="rule-${k}"]`, String(v));
    }
    if (forced) await page.check('#autoPlayForced');
    if (start) await page.click('#start');
  }

  const newStats = () => ({ plays: 0, covers: 0, coverLeaks: 0, summaries: 0, illegalTried: 0, tooltipMatches: 0, gameSteps: 0 });

  /** What may not be in the page while a pass-and-play cover is up: the cover replaces the whole screen. */
  const UNDER_COVER = '.hand, .card, .cardimg, .table, .log__list, .seat';

  /**
   * One human decision, whatever it is. Returns what it did: 'end' (the game-end frame is up), 'cover', 'game' (the
   * game's own decision, support.humanStep), 'summary' (Continue at a deal end), 'card', 'retry' (a click that missed) or
   * 'wait'. The first few times a dimmed card is clicked first, to see that it explains itself (its tooltip equals #note).
   * `opts.beforePlay(page, stats, legal)` may return a card id to play instead of the first legal card (the game's own
   * marks at a lead go here).
   */
  async function humanStep(page, stats, opts = {}) {
    if (await page.locator('.end--game').count()) return 'end';
    if (await page.locator('.cover').count()) {
      stats.covers++;
      if (await page.locator(UNDER_COVER).count()) stats.coverLeaks++;
      await tryClick(page.locator('.cover .btn--primary'));
      return 'cover';
    }
    if (typeof support.humanStep === 'function' && await support.humanStep(page, stats)) { stats.gameSteps++; return 'game'; }
    if (await page.locator('#continue').count()) {
      if (opts.onSummary) await opts.onSummary(page, stats);
      if (await tryClick(page.locator('#continue'))) stats.summaries++;
      return 'summary';
    }
    const legal = page.locator('.hand .card.is-legal');
    if (await legal.count()) {
      const blocked = page.locator('.hand .card.is-blocked');
      if (stats.illegalTried < 4 && await blocked.count()) {
        const title = await blocked.first().getAttribute('title');
        if (await tryClick(blocked.first(), { force: true })) {
          stats.illegalTried++;
          const note = await page.textContent('#note');
          if (title && title === note) stats.tooltipMatches++;
        }
      }
      let card = null;
      if (opts.beforePlay) card = await opts.beforePlay(page, stats, legal);
      const target = card ? page.locator(`.hand .card[data-card="${card}"]`) : legal.first();
      stats.plays++;
      if (!(await tryPress(page, target))) { stats.plays--; return 'retry'; }
      if (page.__touch) await tryPress(page, page.locator('.hand .card.is-selected'), { timeout: 1500 });
      return 'card';
    }
    await page.waitForTimeout(30);
    return 'wait';
  }

  /** Plays human decisions until the game-end frame is up, `until(stats)` is true or the time is spent. */
  async function playHuman(page, limitMs = 170000, opts = {}) {
    const stats = newStats();
    const deadline = Date.now() + limitMs;
    while (Date.now() < deadline) {
      if ((await humanStep(page, stats, opts)) === 'end') break;
      if (opts.until && opts.until(stats)) break;
    }
    return stats;
  }

  /** An all-bot game: every deal end that rests for a click is continued, until the game-end frame is up. */
  async function finishBots(page, limitMs = 150000) {
    const t0 = Date.now();
    while (Date.now() - t0 < limitMs) {
      if (await page.locator('.end--game').count()) return;
      if (await page.locator('#continue').count()) { await tryClick(page.locator('#continue')); continue; }
      await page.waitForTimeout(25);
    }
    throw new Error('the game did not finish');
  }

  /** The locator text of the localStorage record list under `key` (the stats store), or []. */
  const storedGames = (page, key) => page.evaluate((k) => { try { return JSON.parse(localStorage.getItem(k) || '{"games":[]}').games; } catch { return null; } }, key);

  /** The gtag events the page queued, read back from dataLayer: [['event', name, params], ...]. */
  const events = (page) => page.evaluate(() => (window.dataLayer || []).map((a) => Array.from(a)).filter((a) => a[0] === 'event'));

  return { newPage, shot, tryClick, tryPress, overflow, levelsOffered, seatsOf, setup, newStats, humanStep, playHuman, finishBots, storedGames, events, UNDER_COVER, problems, base };
}
