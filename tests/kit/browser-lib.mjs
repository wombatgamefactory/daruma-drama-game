// browser-lib.mjs - shared by the Playwright suites (ui-browser, stats-browser, qa/qa-run). Kit file:
// game-free, so it imports only Node built-ins; never edited in a game.
//
// It holds the Playwright loader, the static server, `copyTree` (a copy of the repo for a scratch or sub-path
// site), `partFilter` (the --part=a,b section filter every browser suite takes) and `runGameSuites` (a kit browser
// suite runs the game's own browser suites listed in tests/game-support.mjs GAME_BROWSER_SUITES when it is done).
//
// Playwright is NOT a dependency of a game repo. It is looked up as `playwright`, then in the global
// npm root (npm install -g playwright; npx playwright install chromium), or in the folder named by
// the PLAYWRIGHT_PATH environment variable. Without it a suite prints SKIPPED (exit 0), or exits 1
// with --require.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execSync, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export async function loadPlaywright() {
  const tries = [() => import('playwright')];
  const dirs = [process.env.PLAYWRIGHT_PATH];
  try { dirs.push(path.join(execSync('npm root -g', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(), 'playwright')); } catch { /* none */ }
  for (const d of dirs.filter(Boolean)) tries.push(() => import(pathToFileURL(path.join(d, 'index.mjs')).href));
  for (const t of tries) {
    try { const m = await t(); return m.chromium || (m.default && m.default.chromium); } catch { /* next */ }
  }
  return null;
}

/** Loads Playwright or ends the process the way the suite promises (SKIPPED / exit 1 with --require). */
export async function requireChromium(suiteName) {
  const chromium = await loadPlaywright();
  if (!chromium) {
    console.log(`${suiteName}: SKIPPED (Playwright not found)`);
    process.exit(process.argv.includes('--require') ? 1 : 0);
  }
  return chromium;
}

export const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.pdf': 'application/pdf', '.md': 'text/markdown; charset=utf-8',
};

/** A static server for the repo root on a free port. Returns { server, base, close }. */
export async function serveRepo(root) {
  const server = http.createServer((req, res) => {
    const p = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) {
      if (p.startsWith(root) && fs.existsSync(path.join(p, 'index.html'))) { res.writeHead(200, { 'content-type': 'text/html' }); return fs.createReadStream(path.join(p, 'index.html')).pipe(res); }
      res.writeHead(404); return res.end('not found');
    }
    res.writeHead(200, { 'content-type': MIME[path.extname(p)] || 'application/octet-stream', 'cache-control': 'no-store' });
    fs.createReadStream(p).pipe(res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, base: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() };
}

/** Directories no copy of the repo takes along: the repository itself, installed packages, saved reports. */
export const SKIP_DIRS = new Set(['.git', 'node_modules', 'bug-reports', 'test-results']);

/**
 * Copies the repo at `root` into `dest` (created). Skips SKIP_DIRS and tests/tmp. `rename(rel)` may give another
 * relative path for a file (or null to leave it out). Returns the list of relative paths written, posix style.
 */
export function copyTree(root, dest, { rename = (rel) => rel } = {}) {
  const written = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && rel !== 'tests/tmp') walk(rel); continue; }
      const to = rename(rel);
      if (!to) continue;
      const target = path.join(dest, to);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(path.join(root, rel), target);
      written.push(to);
    }
  })('');
  return written;
}

/**
 * `--part=a,b` runs only the named sections of a browser suite (the heavy-job rule: one section at a time).
 * `part('landing')` is true for a section that should run. With no --part every section runs.
 */
export function partFilter(argv = process.argv) {
  const arg = argv.find((a) => a.startsWith('--part='));
  const wanted = arg ? arg.slice(7).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean) : [];
  const part = (name) => wanted.length === 0 || wanted.includes(String(name).toLowerCase());
  part.wanted = wanted;
  return part;
}

/**
 * Runs the game's own browser suites of one family ('ui', 'stats' or 'qa'; tests/game-support.mjs GAME_BROWSER_SUITES),
 * one after another in their own processes, after the kit's suite has closed its browser. `--kit-only`, `--part=` and `--only=` skip them (a partial run is for one section).
 * Returns false when one failed. Paths are relative to tests/.
 */
export function runGameSuites(family, support, testsDir, argv = process.argv) {
  if (argv.includes('--kit-only') || argv.some((a) => a.startsWith('--part=') || a.startsWith('--only='))) return true;
  const list = (support && support.GAME_BROWSER_SUITES && support.GAME_BROWSER_SUITES[family]) || [];
  let ok = true;
  for (const rel of list) {
    const file = path.join(testsDir, rel);
    if (!fs.existsSync(file)) { console.log(`${family}: the game's browser suite ${rel} is listed in GAME_BROWSER_SUITES but does not exist`); ok = false; continue; }
    console.log(`
--- the game's own suite ${rel} ---`);
    const pass = argv.filter((a) => a === '--require');
    const r = spawnSync(process.execPath, [file, ...pass], { stdio: 'inherit' });
    if (r.status !== 0) ok = false;
  }
  return ok;
}
