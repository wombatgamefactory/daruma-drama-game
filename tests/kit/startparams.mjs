// startparams.mjs - kit 2.1.3: proves the kit's analytics tests hold for a game whose analytics.startParams adds setup parameters to every event of a
// game (kit 2.1.2; Ahab and the Whale sends its mode so). Kit suite; never edited in a game.
//
// The game is copied with its port given one startParams parameter (fixtures/startparams-site-port.js: a name in analytics.params, value 'single') and
// the kit's own suites are run there, in their own processes:
//   always             tests/kit/stats-node.mjs      the base of game_start read without startParams, the real start event checked against it, and
//                                                    the startParams tests themselves
//   with --browser     tests/kit/stats-browser.mjs --kit-only --part=bug     game_abandoned may carry the setup parameters of startParams
// (the browser run needs Playwright; without it it prints SKIPPED, or fails with --require). A game with its own startParams keeps it: the copy only adds.
// Run: node tests/kit/startparams.mjs [--browser] [--require]

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { suite } from './lib.mjs';
import { loadPlaywright } from './browser-lib.mjs';
import { makeStartParamsSiteCopy } from './page-kit.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { check, done } = suite('startparams');
const info = (s) => console.log(`  info: ${s}`);
const WITH_BROWSER = process.argv.includes('--browser');
const REQUIRE = process.argv.includes('--require');

const copy = makeStartParamsSiteCopy(ROOT);
const run = (label, file, args = []) => {
  console.log(`\n--- copy with startParams: ${label} ---`);
  return spawnSync(process.execPath, [path.join(copy, file), ...args], { cwd: copy, stdio: 'inherit' }).status;
};
try {
  const probe = spawnSync(process.execPath, ['--input-type=module', '-e', "import { game } from './src/kit/adapter.js'; const a = game().analytics; console.log(JSON.stringify([typeof a.startParams, a.params.includes('kit_setup_mode'), a.startParams({}).kit_setup_mode]));"], { cwd: copy, encoding: 'utf8' });
  check('the scratch copy has a startParams that adds a whitelisted name', probe.status === 0 && probe.stdout.trim() === '["function",true,"single"]', `${probe.stdout.trim()} ${probe.stderr.trim().slice(0, 200)}`);
  check('stats-node passes on a game with startParams', run('stats-node', 'tests/kit/stats-node.mjs') === 0);
  if (WITH_BROWSER) {
    const chromium = await loadPlaywright();
    if (!chromium) {
      console.log('startparams: the browser run is SKIPPED (Playwright not found)');
      if (REQUIRE) check('Playwright is available for the startParams browser run', false, 'Playwright not found');
    } else {
      check('stats-browser (bug part: game_abandoned) passes on a game with startParams', run('stats-browser', 'tests/kit/stats-browser.mjs', ['--kit-only', '--part=bug', ...(REQUIRE ? ['--require'] : [])]) === 0);
    }
  } else info('the browser run is not done (add --browser)');
} finally {
  fs.rmSync(copy, { recursive: true, force: true });
}
process.exit(done() ? 0 : 1);
