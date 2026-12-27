// duel.mjs - kit 2.1.1: proves the kit's own tests hold for a TWO-SEAT game (a duel: one bot, no third seat). Kit suite; never edited in a game.
//
// Some kit checks used to assume three or more seats (a third seat's type, a human at the third seat, three separate bot redraws). A game that
// offers 2 players is run on a scratch copy whose port is narrowed to two seats (fixtures/duel-site-port.js: identity.playerCounts [2], maxSeats 2),
// and the kit's own suites are run there, in their own processes:
//   always             tests/kit/ui-node.mjs                 the setup helpers, the view-model, pass-and-play, hidden information
//   with --browser     tests/kit/ui-browser.mjs --kit-only --part=landing,human,pass,options     the page at two seats
//                      tests/kit/qa/qa-run.mjs --only=Checklist                                  the bot-pacing scenario with one bot
// (the browser runs need Playwright; without it they print SKIPPED, or fail with --require; they run one after another, never in parallel).
// A game that does not offer 2 players has no duel to test: this suite says so and passes. A game that is already two-seat only (Ahab and the Whale) is
// its own proof: every other kit suite already runs at two seats, so the scratch copy is skipped with a printed note.
// Run: node tests/kit/duel.mjs [--browser] [--require]

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { suite } from './lib.mjs';
import { loadPlaywright } from './browser-lib.mjs';
import { G, COUNTS, makeDuelSiteCopy } from './page-kit.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { check, done } = suite('duel');
const info = (s) => console.log(`  info: ${s}`);
const WITH_BROWSER = process.argv.includes('--browser');
const REQUIRE = process.argv.includes('--require');

if (!COUNTS.includes(2)) {
  info(`this game offers ${COUNTS.join(', ')} players, not 2: there is no duel to test`);
  check('a game that does not offer 2 players has no two-seat path to prove', true);
  process.exit(done() ? 0 : 1);
}
if (Math.max(...COUNTS) === 2 && G.identity.maxSeats === 2) {
  info('the game is itself a two-seat game: every kit suite already runs at two seats, so no scratch copy is made');
  check('a two-seat game is its own two-seat proof', true);
  process.exit(done() ? 0 : 1);
}

const copy = makeDuelSiteCopy(ROOT);
const run = (label, file, args = []) => {
  console.log(`\n--- two-seat copy: ${label} ---`);
  const r = spawnSync(process.execPath, [path.join(copy, file), ...args], { cwd: copy, stdio: 'inherit' });
  return r.status;
};
try {
  // the copy really is a duel: the port it runs on says so
  const probe = spawnSync(process.execPath, ['--input-type=module', '-e', "import { game } from './src/kit/adapter.js'; const i = game().identity; console.log(JSON.stringify([i.playerCounts, i.maxSeats]));"], { cwd: copy, encoding: 'utf8' });
  check('the scratch copy offers 2 players and has 2 seats', probe.status === 0 && probe.stdout.trim() === '[[2],2]', `${probe.stdout.trim()} ${probe.stderr.trim().slice(0, 200)}`);
  check('ui-node passes on a two-seat game', run('ui-node', 'tests/kit/ui-node.mjs') === 0);
  if (WITH_BROWSER) {
    const chromium = await loadPlaywright();
    if (!chromium) {
      console.log('duel: the browser runs are SKIPPED (Playwright not found)');
      if (REQUIRE) check('Playwright is available for the two-seat browser runs', false, 'Playwright not found');
    } else {
      const req = REQUIRE ? ['--require'] : [];
      check('ui-browser (landing, human, pass, options) passes on a two-seat game', run('ui-browser', 'tests/kit/ui-browser.mjs', ['--kit-only', '--part=landing,human,pass,options', ...req]) === 0);
      check('qa-run Checklist (bot pacing with one bot) passes on a two-seat game', run('qa-run Checklist', 'tests/kit/qa/qa-run.mjs', ['--only=Checklist', ...req]) === 0);
    }
  } else info('the browser runs are not done (add --browser)');
} finally {
  fs.rmSync(copy, { recursive: true, force: true });
}
process.exit(done() ? 0 : 1);
