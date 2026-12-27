// run-all.mjs - runs the kit's Node suites, then the game's own (tests/game-support.mjs NODE_SUITES),
// each in its own process; exits 1 if any fails. Kit file: never edited in a game.
//
//   node tests/kit/run-all.mjs             the kit's suites, then the game's NODE_SUITES
//   node tests/kit/run-all.mjs --engine    purity, port-contract, smoke, then the game's ENGINE_SUITES
//                                          (engine and bots only: no UI, stats or controller suites)
//
// Every suite runs in its own process because some of them change globals: bot-driver.mjs sets and
// removes globalThis.Worker and globalThis.self, and port-contract.mjs insists on a bare process.
// A suite file that does not exist is skipped WITH a printed note, never silently. The browser suites
// and the QA run need Playwright and are not here: `npm run test:browser`, `npm run qa`.

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const HERE = new URL('./', import.meta.url);
const TESTS = new URL('../', import.meta.url);
const ENGINE_ONLY = process.argv.includes('--engine');

const KIT_SUITES = ['purity.mjs', 'kit-intact.mjs', 'port-contract.mjs', 'smoke.mjs', 'controller.mjs', 'bot-driver.mjs', 'stats-node.mjs', 'ui-node.mjs', 'options.mjs', 'duel.mjs', 'startparams.mjs', 'solo.mjs'];
const KIT_ENGINE_SUITES = ['purity.mjs', 'port-contract.mjs', 'smoke.mjs'];

let support;
try {
  support = await import(new URL('game-support.mjs', TESTS).href);
} catch (err) {
  console.log(`run-all: tests/game-support.mjs could not be loaded: ${err && err.message ? err.message : err}`);
  process.exit(1);
}
const gameSuites = (ENGINE_ONLY ? support.ENGINE_SUITES : support.NODE_SUITES) || [];

const list = [
  ...(ENGINE_ONLY ? KIT_ENGINE_SUITES : KIT_SUITES).map((s) => ({ name: `kit/${s}`, url: new URL(s, HERE) })),
  ...gameSuites.map((s) => ({ name: s, url: new URL(s, TESTS) })),
];

let failed = 0;
let ran = 0;
const skipped = [];
for (const s of list) {
  const path = fileURLToPath(s.url);
  if (!existsSync(path)) { skipped.push(s.name); console.log(`-- skipped ${s.name}: no such file`); continue; }
  ran++;
  const r = spawnSync(process.execPath, [path], { stdio: 'inherit' });
  if (r.status !== 0) { failed++; console.log(`!! ${s.name} FAILED`); }
}
const tail = skipped.length ? ` (${skipped.length} skipped: ${skipped.join(', ')})` : '';
console.log(failed ? `${failed} suite(s) failed of ${ran} run${tail}` : `All ${ran} suites passed${ENGINE_ONLY ? ' (engine only)' : ''}${tail}`);
process.exit(failed ? 1 : 0);
