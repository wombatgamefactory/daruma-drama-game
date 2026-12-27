// solo.mjs - kit 2.2: proves the kit and its own tests hold for a ONE-SEAT game that can be lost. Kit suite; never edited in a game.
//
// The demo is copied to a scratch folder with its port narrowed to one seat (fixtures/solo-site-port.js and solo-port.mjs:
// a target of tricks, "Try again", the game-end hook, bugReport.seatView), and there, in their own processes:
//   always             the kit's Node suites (port-contract, smoke, controller, bot-driver, stats-node, ui-node, options, duel,
//                      startparams) and this file with --inside: a loss, "Try again", the hook, the report and the stats
//   with --browser     ui-browser, stats-browser and qa-run (--kit-only), then this file's own browser scenario
// (the browser runs need Playwright; without it they print SKIPPED, or fail with --require; they run one after another, never
// in parallel). purity and kit-intact are about files, not seats, and the copy's port imports a test wrapper, so they are not run.
// The copy needs the demo's engine, so a game of its own skips it with a printed note: a one-seat game is its own proof (every
// other kit suite already runs at one seat), and a game with more seats has no one-seat path.
// Run: node tests/kit/solo.mjs [--browser] [--require]

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { suite } from './lib.mjs';
import { loadPlaywright, serveRepo } from './browser-lib.mjs';
import { G, makeSoloSiteCopy, pageKit, tmpFolder } from './page-kit.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { check, done } = suite('solo');
const info = (s) => console.log(`  info: ${s}`);
const WITH_BROWSER = process.argv.includes('--browser');
const REQUIRE = process.argv.includes('--require');
const J = (x) => JSON.stringify(x);

// ---------- inside the one-seat copy ----------
async function nodeChecks() {
  const { createController } = await import('../../src/kit/controller.js');
  const { createHooks } = await import('../../src/kit/hooks.js');
  const { makeVm } = await import('../../src/kit/viewmodel.js');
  const O = await import('../../src/kit/overlays.js');
  const S = await import('../../src/kit/stats-store.js');
  const V = await import('../../src/kit/stats-view.js');
  const A = await import('../../src/kit/analytics.js');
  const B = await import('../../src/kit/bug-report.js');
  const L = await import('../../src/kit/landing.js');
  const { soloProbe } = await import('./solo-port.mjs');

  const calls = [];
  const map = new Map();
  const store = S.createStatsStore(() => ({ getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, v), removeItem: (k) => map.delete(k) }));
  const flags = () => ({ selected: null, preview: null, note: '', panels: {}, frame: null, modal: null, endClosed: false, options: {} });

  /** One whole game through the controller and the hooks, as the page runs it; the vm of its end. */
  function play(type, target, seed) {
    const seats = [{ type, name: '' }];
    const ctl = createController({ seats, seed, extras: { target }, autoPlayForced: false });
    const hooks = createHooks({ recorder: S.createRecorder(store) });
    hooks.start(ctl);
    ctl.subscribe(() => hooks.events(ctl.lastEvents));
    let seatReports = '';
    for (let k = 0; k < 500 && !ctl.isFinished(); k++) {
      if (ctl.isBotTurn()) { ctl.stepBot(); continue; }
      if (ctl.isDealEnd()) { ctl.play({ ...G.deal.continueAction }); continue; }
      if (k === 2) {
        const r = B.buildReport({ ctl, screen: 'game' });
        const hidden = ctl.state.out;
        if (r.gameMode !== 'seat-view' || r.controller.seed !== null || /[?&]seed=/.test(r.environment.url) || hidden.some((c) => J(r).includes(`"${c}"`))) seatReports = `${r.gameMode} ${r.controller.seed}`;
      }
      ctl.play(ctl.legalActions()[0]);
    }
    const vm = makeVm({ ctl, ui: flags(), board: G.ui.boardFromState(ctl.state, ctl.humanSeats), log: ctl.log });
    const setup = { players: 1, seats, rules: { ...ctl.state.rules }, autoPlayForced: false, extras: ctl.extras };
    return { ctl, vm, setup, next: G.ui.nextGame(ctl.state, setup), failures: hooks.failures(), seatReports };
  }

  globalThis.window = { gtag: (...a) => calls.push(a), addEventListener() {}, innerWidth: 800, innerHeight: 600, devicePixelRatio: 1 };
  globalThis.location = { href: 'https://play.example/game/?seed=3', origin: 'https://play.example', pathname: '/game/' };
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'kit-test' }, configurable: true, writable: true });
  const probe = soloProbe();

  // a loss
  const lost = play('human', 9, 3);
  const lostHtml = O.gameEndFrameHtml(lost.vm, lost.next);
  const lostBar = O.endBarHtml(lost.vm, lost.next);
  check('a one-seat game is lost: no winner, and the engine took one seat', lost.ctl.isFinished() && lost.ctl.state.n === 1 && lost.ctl.state.result.winners.length === 0);
  check('the loss frame says so in the game\'s words, with no ranking and no tiebreak line', /data-won="no"/.test(lostHtml) && lostHtml.includes('<h2 id="end-title">Not this time</h2>') && lostHtml.includes('8 tricks taken, 9 needed.') && !/class="rank|id="tiebreak"/.test(lostHtml) && !/undefined|NaN|wins/.test(lostHtml));
  check('the button says "Try again" on the frame and the end bar', lostHtml.includes('data-action="again">Try again</button>') && lostBar.includes('data-action="again">Try again</button>') && lostBar.includes('Not this time') && /data-won="no"/.test(lostBar));
  check('"Try again" carries a lower target', lost.next.extras.target === 8, J(lost.next));
  check('ui.onGameEnd ran once, for a human, with the extras', probe.ends.length === 1 && probe.ends[0].human === true && probe.ends[0].won === false && probe.ends[0].extras.target === 9 && lost.failures.length === 0, J(probe.ends));
  check('a report made mid-game by the one human holds the seat\'s view: no seed, no card out of play', lost.seatReports === '', lost.seatReports);
  check('the scorepad still shows on a one-seat end frame', typeof G.ui.scorePadHtml !== 'function' || lostHtml.includes(G.ui.scorePadHtml(lost.vm)));

  // "Try again", with the extras it gave, is won
  const won = play('human', lost.next.extras.target, 3);
  const wonHtml = O.gameEndFrameHtml(won.vm, won.next);
  check('"Try again" starts the next setup, and it is won', won.ctl.state.solo.target === 8 && won.ctl.state.result.winners.length === 1 && /data-won="yes"/.test(wonHtml) && wonHtml.includes('You made it'));
  check('after a win the button says "Next target" and carries a higher one', wonHtml.includes('data-action="again">Next target</button>') && won.next.extras.target === 9);

  // a bot plays the seat
  play('easy', 9, 4);
  check('the hook is told when a bot played', probe.ends.length === 3 && probe.ends[2].human === false, J(probe.ends));

  // stored records and the screen
  const games = store.load().games;
  check('all three games are stored and read back, a lost one with no winner', games.length === 3 && games[0].winners.length === 0 && games[0].players === 1 && games[1].winners.length === 1);
  const screen = V.statsHtml(store.load(), 'all');
  check('the stats screen has no win rates, player counts, margins or ties; it keeps the game\'s own section and By rules', !/Win rate|Scores by player count|Ties and|winning margin|Avg margin/.test(screen) && screen.includes(`<h3>${G.stats.section.title}</h3>`) && screen.includes('<h3>By rules</h3>') && /<b>3<\/b> games played\./.test(screen), screen.slice(0, 300));
  const ends = calls.filter((c) => c[1] === 'game_end').map((c) => c[2]);
  check('game_end has the score and no winner, margin, tiebreak or rank', ends.length === 3 && ends.every((e) => e.winning_score === 8 && e.player_count === 1 && !['winner_seat_type', 'winning_margin', 'tiebreak_used', 'human_rank'].some((k) => k in e)), J(ends));

  // the setup page
  const levels = G.bots.botLevels();
  const page = L.landingHtml(levels, lost.setup, '');
  check('the setup page shows no count, seat legend, Player select or pass-and-play hint, and draws the game\'s own field', /<fieldset class="players players--fixed" hidden>/.test(page) && !/<legend>[\s\S]{0,80}Seat 1/.test(page) && /<div class="setup__seats" hidden>/.test(page) && !/class="hint"/.test(page) && page.includes('Watch the bot</button>') && /name="kit-solo-target"[\s\S]*value="9" selected/.test(page));
  delete globalThis.window; delete globalThis.location;
}

async function browserChecks() {
  const chromium = await loadPlaywright();
  const { base, close } = await serveRepo(ROOT);
  const browser = await chromium.launch();
  const problems = [];
  const K = pageKit({ browser, base, problems });
  const probe = (page) => page.evaluate(() => globalThis.__kitSolo || { ends: [], resets: 0, asked: 0 });
  const playOut = async (page) => {
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline && !(await page.locator('.end--game').count())) {
      if (await page.locator('#continue').count()) { await K.tryClick(page.locator('#continue')); continue; }
      const legal = page.locator('.hand .card.is-legal');
      if (await legal.count()) { await K.tryClick(legal.first()); continue; }
      await page.waitForTimeout(20);
    }
    return (await page.locator('.end--game').count()) === 1;
  };
  const end = (page) => page.evaluate(() => ({
    won: document.querySelector('.end--game').dataset.won, head: document.querySelector('#end-title').textContent, line: document.querySelector('#end-line').textContent,
    button: document.querySelector('.end--game [data-action=again]').textContent, ranks: document.querySelectorAll('.ranking, .rank').length,
  }));
  for (const width of [1280, 390]) {
    const page = await K.newPage(width, 900);
    await page.goto(`${base}?botdelay=0&seed=5`);
    await page.waitForSelector('#setup-form');
    check(`${width}px: the setup page shows no player count, seat box, Player select, name box or hint`, (await page.locator('.players:visible, .seatform:visible, select[name=type0]:visible, input[name=name0]:visible, .hint').count()) === 0);
    check(`${width}px: the watch button says "Watch the bot", and there is no sideways scroll`, (await page.textContent('#watch')) === 'Watch the bot' && (await K.overflow(page)) <= 0);
    await page.click('#start');
    check(`${width}px: the lone player's game is played to its end`, await playOut(page));
    const one = await end(page);
    check(`${width}px: lost: the game's words, no ranking, "Try again"`, one.won === 'no' && one.head === 'Not this time' && /9 needed/.test(one.line) && one.button === 'Try again' && one.ranks === 0, J(one));
    await page.click('.end--game [data-action=review]');
    check(`${width}px: the end bar says "Try again" too`, (await page.textContent('.endbar [data-action=again]')) === 'Try again' && /Not this time/.test(await page.textContent('.endbar')));
    await page.click('.endbar [data-action=show-end]');
    let p = await probe(page);
    check(`${width}px: the hook ran once for a human, and ui.nextGame was asked once however often the end was drawn`, p.ends.length === 1 && p.ends[0].human === true && p.asked === 1, J(p));
    await page.click('.end--game [data-action=again]');
    await page.waitForSelector('.hand .card.is-legal');
    check(`${width}px: "Try again" deals a new game`, (await page.locator('.end--game').count()) === 0 && (await page.locator('.hand .card').count()) === 8);
    await playOut(page);
    const two = await end(page);
    check(`${width}px: with the extras of "Try again" the target is 8 and the game is won, "Next target"`, two.won === 'yes' && two.head === 'You made it' && /8 needed/.test(two.line) && two.button === 'Next target' && (await K.overflow(page)) <= 0, J(two));
    p = await probe(page);
    check(`${width}px: the hook has had two games`, p.ends.length === 2 && p.ends[1].won === true && p.asked === 2, J(p));
    await page.click('.end--game [data-action=new]');
    await page.waitForSelector('#setup-form');
    check(`${width}px: "Change setup" draws the next setup`, (await page.inputValue('select[name=kit-solo-target]')) === '9');
    // the game's own button redraws the setup page where it stands
    await page.selectOption('select[name=kit-solo-target]', '5');
    await page.locator('[data-action=setup-action]').scrollIntoViewIfNeeded();
    const before = await page.evaluate(() => window.scrollY);
    await page.click('[data-action=setup-action]');
    const after = await page.evaluate(() => ({ y: window.scrollY, value: document.querySelector('select[name=kit-solo-target]').value, text: document.querySelector('#kit-solo-resets').textContent, focus: document.activeElement && document.activeElement.dataset.name, screen: document.body.dataset.screen }));
    check(`${width}px: setup.onAction redraws the setup page with its new extras, keeping the scroll position and the focus`, after.value === '9' && after.text === 'Put back 1 times' && after.focus === 'kit-solo-reset' && Math.abs(after.y - before) <= 2 && after.screen === 'landing', J({ before, ...after }));
    // a bot plays the one seat, and the page is the player's again afterwards
    await page.click('#watch');
    await page.waitForSelector('.end--game', { timeout: 60000 });
    p = await probe(page);
    check(`${width}px: Watch the bot plays a whole game, and the hook is told no person played`, p.ends.length === 3 && p.ends[2].human === false && (await page.locator('.hand .card').count()) === 0, J(p.ends));
    await page.click('.end--game [data-action=new]');
    await page.waitForSelector('#setup-form');
    check(`${width}px: after watching, the seat is the player's again`, (await page.inputValue('select[name=type0]')) === 'human');
    await page.click('#start');
    await page.waitForSelector('.hand .card.is-legal');
    await page.keyboard.press('Control+Shift+B');
    await page.waitForSelector('#bug-form');
    const lead = await page.textContent('.bug__lead');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#bug-form button[type=submit]')]);
    const rep = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
    check(`${width}px: the one player's bug report is the seat's view, with no seed`, /face down/.test(lead) && rep.gameMode === 'seat-view' && rep.controller.seed === null && !/[?&]seed=/.test(rep.environment.url) && !('out' in rep.game) && !('hands' in rep.game), `${rep.gameMode} ${lead}`);
    await page.keyboard.press('Escape');
    await page.click('[data-action=open-rules]');
    await page.keyboard.press('Escape');
    page.once('dialog', (d) => d.accept());
    await page.click('[data-action=quit]');
    await page.click('.landing [data-action=open-stats]');
    await page.waitForSelector('.dialog .st');
    const stats = await page.textContent('.dialog .st');
    check(`${width}px: the stats screen has three games and no win rates`, /^\s*3\s+games played/.test(await page.textContent('.dialog .st__lead')) && !/Win rate|player count|Ties/.test(stats) && (await K.overflow(page)) <= 0);
    await page.close();
  }
  check('the console is clean', problems.length === 0, problems.slice(0, 4).join(' || '));
  await browser.close();
  close();
}

// ---------- outside: make the copy and run everything on it ----------
function outside() {
  if (G.identity.maxSeats === 1) {
    info('the game is itself a one-seat game: every kit suite already runs at one seat, so no scratch copy is made');
    check('a one-seat game is its own one-seat proof', true);
    return Promise.resolve();
  }
  if (G.identity.slug !== 'demo-tricks') {
    info('the one-seat copy is made from the demo\'s engine only (in template-v2): nothing to prove for this game');
    check('a game with more than one seat has no one-seat path to prove', true);
    return Promise.resolve();
  }
  return (async () => {
    const copy = makeSoloSiteCopy(ROOT);
    const run = (label, file, args = []) => {
      console.log(`\n--- one-seat copy: ${label} ---`);
      const env = { ...process.env, QA_TAG: 'solo' };
      return spawnSync(process.execPath, [path.join(copy, file), ...args], { cwd: copy, stdio: 'inherit', env }).status;
    };
    try {
      const probe = spawnSync(process.execPath, ['--input-type=module', '-e', "import { game } from './src/kit/adapter.js'; const g = game(); console.log(JSON.stringify([g.identity.playerCounts, g.identity.maxSeats, g.bugReport.seatView]));"], { cwd: copy, encoding: 'utf8' });
      check('the scratch copy offers 1 player and has 1 seat', probe.status === 0 && probe.stdout.trim() === '[[1],1,true]', `${probe.stdout.trim()} ${probe.stderr.trim().slice(0, 200)}`);
      for (const name of ['port-contract', 'smoke', 'controller', 'bot-driver', 'stats-node', 'ui-node', 'options', 'duel', 'startparams']) {
        check(`${name} passes on a one-seat game`, run(name, `tests/kit/${name}.mjs`) === 0);
      }
      check('the one-seat checks (a loss, "Try again", the hook) pass', run('solo, inside', 'tests/kit/solo.mjs', ['--inside']) === 0);
      if (!WITH_BROWSER) { info('the browser runs are not done (add --browser)'); return; }
      if (!(await loadPlaywright())) {
        console.log('solo: the browser runs are SKIPPED (Playwright not found)');
        if (REQUIRE) check('Playwright is available for the one-seat browser runs', false, 'Playwright not found');
        return;
      }
      const req = REQUIRE ? ['--require'] : [];
      check('ui-browser passes on a one-seat game', run('ui-browser', 'tests/kit/ui-browser.mjs', ['--kit-only', ...req]) === 0);
      check('stats-browser passes on a one-seat game', run('stats-browser', 'tests/kit/stats-browser.mjs', ['--kit-only', ...req]) === 0);
      check('qa-run passes on a one-seat game', run('qa-run', 'tests/kit/qa/qa-run.mjs', ['--kit-only', ...req]) === 0);
      check('the one-seat browser scenario (a loss, "Try again", the hook) passes', run('solo, in the page', 'tests/kit/solo.mjs', ['--inside', '--browser']) === 0);
    } finally {
      fs.rmSync(copy, { recursive: true, force: true });
    }
  })();
}

if (process.argv.includes('--inside')) {
  if (WITH_BROWSER) await browserChecks(); else await nodeChecks();
} else await outside();
process.exit(done() ? 0 : 1);
