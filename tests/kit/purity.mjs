// purity.mjs - who may import whom. Kit test: never edited in a game.
// Semantics: PERMANENTLY GREEN. Exit 1 on any failure. Run: node tests/kit/purity.mjs
//
// 1. src/engine and src/bots touch no DOM, console, storage, clock or Math.random, and import only
//    their own two folders: nothing from src/ui, src/kit, src/game or game-config. This is what makes
//    every headless test, the simulator and the bot Worker possible.
// 2. src/kit files import only ./<kit file>.js. Only adapter.js imports the game, and only as
//    `import * as port from '../game/port.js'` (a namespace import never fails on a missing name; a
//    named import of a missing name is a link error that would kill the Worker). stats-fields.js
//    imports nothing at all (a game's stats spec imports it, so any import there could close a cycle).
// 3. src/game files may import src/kit/stats-fields.js and no other kit module (that prevents an
//    import cycle through the stats spec).
// 4. tests/kit files reach the game only through the port, the adapter and tests/game-support.mjs.
// 2b. Five kit modules (adapter, rng, stats-fields, controller, overlays) are DOM-free; the rest may touch the DOM only inside functions.
// 5. No kit module reads game() at module load. Proved, not guessed: every kit module is imported in a
//    process whose port is a trap that records any read; a single read fails the test.

import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { suite } from './lib.mjs';

const { check, done } = suite('purity');
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const rel = (abs) => relative(ROOT, abs).split('\\').join('/');
const BANNED = [/\bdocument\./, /\bwindow\./, /\bconsole\./, /\blocalStorage\b/, /\bsessionStorage\b/, /Math\.random/, /\bDate\b/, /\bperformance\./, /\bsetTimeout\b/];

/** Every file under `dir` (absolute) whose name ends with `ext`, recursively, as absolute paths. */
function walk(dir, ext) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p, ext));
    else if (e.name.endsWith(ext)) out.push(p);
  }
  return out.sort();
}

const stripComments = (t) => t.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"\\])\/\/.*$/gm, '$1');

/** Every module specifier a file imports, re-exports or dynamically imports, with the import form. */
function imports(text) {
  const t = stripComments(text);
  const out = [];
  for (const m of t.matchAll(/(?:^|[;\n}])\s*(import|export)\s+([^'"`;]*?)\s*from\s*['"]([^'"]+)['"]/g)) out.push({ spec: m[3], clause: m[2].trim(), kind: m[1] });
  for (const m of t.matchAll(/(?:^|[;\n}])\s*import\s*['"]([^'"]+)['"]/g)) out.push({ spec: m[1], clause: '', kind: 'import' });
  for (const m of t.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)) out.push({ spec: m[1], clause: '', kind: 'dynamic' });
  return out;
}

/** Repo-relative target of a relative specifier, or null for a bare one (node:fs, playwright). */
function target(file, spec) {
  if (!spec.startsWith('.')) return null;
  return rel(resolve(dirname(file), spec));
}

// ---------- 1. engine and bots ----------
for (const dir of ['engine', 'bots']) {
  for (const file of walk(join(ROOT, 'src', dir), '.js')) {
    const text = readFileSync(file, 'utf8');
    const name = rel(file);
    const hits = BANNED.filter((re) => re.test(text)).map(String);
    check(`${name} is pure`, hits.length === 0, hits.join(' '));
    const bad = imports(text).map((i) => ({ i, to: target(file, i.spec) })).filter(({ to }) => to === null || !/^src\/(engine|bots)\//.test(to));
    check(`${name} imports only src/engine and src/bots`, bad.length === 0,
      bad.map(({ i, to }) => `'${i.spec}'${to ? ` (${to})` : ' (not a relative path)'}`).join(', ') + (bad.length ? '. The engine and bots never import src/ui, src/kit, src/game or game-config' : ''));
  }
}

// ---------- 2. the kit ----------
const KIT_FILES = walk(join(ROOT, 'src', 'kit'), '.js');
const KIT_NAMES = new Set(KIT_FILES.map((f) => rel(f)));
for (const file of KIT_FILES) {
  const name = rel(file);
  const text = readFileSync(file, 'utf8');
  const list = imports(text);
  const isAdapter = name === 'src/kit/adapter.js';
  const isFields = name === 'src/kit/stats-fields.js';
  if (isFields) check(`${name} imports nothing at all`, list.length === 0, list.map((i) => `'${i.spec}'`).join(', '));
  const bad = [];
  for (const i of list) {
    const to = target(file, i.spec);
    if (to === null) { bad.push(`'${i.spec}' (not a kit file)`); continue; }
    if (isAdapter && to === 'src/game/port.js') {
      if (i.kind !== 'import' || !/^\*\s+as\s+port$/.test(i.clause)) bad.push(`'${i.spec}' as '${i.kind === 'dynamic' ? 'import()' : i.clause}' (the adapter must write: import * as port from '../game/port.js')`);
      continue;
    }
    if (!KIT_NAMES.has(to) || dirname(to) !== 'src/kit') bad.push(`'${i.spec}' (${to}: a kit file may import only a sibling ./*.js; only adapter.js reaches the game, and only the port)`);
  }
  check(`${name} imports only kit siblings${isAdapter ? ' and, through a namespace import, the port' : ''}`, bad.length === 0, bad.join(', '));
}
{
  const adapter = join(ROOT, 'src', 'kit', 'adapter.js');
  if (existsSync(adapter)) {
    const n = imports(readFileSync(adapter, 'utf8')).filter((i) => target(adapter, i.spec) === 'src/game/port.js').length;
    check('src/kit/adapter.js imports the port exactly once', n === 1, `${n} imports`);
  }
}

// ---------- 2b. which kit modules may touch the DOM ----------
// Most of the kit never needs a DOM, and the part-B string builders are run in Node by the tests (a frame is built from a view-model
// and checked as text), so these modules are held to the engine's rule for the DOM and storage: no `document.`, `window.`,
// `localStorage`, `sessionStorage` or `matchMedia`, comments aside. The rest (assets, analytics, bug-report, stats-store,
// stats-view, dialogs, focus, bot-driver, app) touch the DOM or storage on purpose, only inside their functions; section 5 proves that
// none of them does so while loading (app.js starts the page only when a document with #app exists). landing.js reads only the
// form it is given, and the page shell's other parts (viewmodel, preview, playback, hooks) are pure.
const DOM_FREE = ['adapter', 'rng', 'stats-fields', 'controller', 'overlays', 'landing', 'viewmodel', 'preview', 'playback', 'hooks'].map((n) => `src/kit/${n}.js`);
const DOM_WORDS = [/\bdocument\./, /\bwindow\./, /\blocalStorage\b/, /\bsessionStorage\b/, /\bmatchMedia\b/];
for (const name of DOM_FREE) {
  if (!KIT_NAMES.has(name)) continue;
  const text = stripComments(readFileSync(join(ROOT, name), 'utf8'));
  const hits = DOM_WORDS.filter((re) => re.test(text)).map(String);
  check(`${name} is DOM-free (a string builder, a pure module)`, hits.length === 0, `${hits.join(' ')}: a module on the DOM-free list in purity.mjs may not touch the DOM or storage; move that code to dialogs.js, focus.js or the page's own wiring`);
}

// ---------- 3. the game folder ----------
for (const file of walk(join(ROOT, 'src', 'game'), '.js')) {
  const name = rel(file);
  const bad = imports(readFileSync(file, 'utf8')).map((i) => ({ i, to: target(file, i.spec) })).filter(({ to }) => to !== null && to.startsWith('src/kit/') && to !== 'src/kit/stats-fields.js');
  check(`${name} imports from src/kit only stats-fields.js`, bad.length === 0, bad.map(({ i }) => `'${i.spec}'`).join(', ') + (bad.length ? ' (another kit module would close an import cycle through the port)' : ''));
}

// ---------- 4. the kit's tests ----------
for (const file of walk(join(ROOT, 'tests', 'kit'), '.mjs')) {
  const name = rel(file);
  const bad = [];
  for (const i of imports(readFileSync(file, 'utf8'))) {
    const to = target(file, i.spec);
    if (to === null) { if (!/^(node:|playwright$)/.test(i.spec)) bad.push(`'${i.spec}'`); continue; }
    const ok = /^tests\/kit\/[a-z0-9/-]+\.mjs$/.test(to) || to === 'tests/game-support.mjs' || /^src\/kit\/[a-z-]+\.js$/.test(to) || to === 'src/game/port.js';
    if (!ok) bad.push(`'${i.spec}' (${to})`);
  }
  check(`${name} imports only Node, kit files, the port and tests/game-support.mjs`, bad.length === 0, bad.join(', '));
}

// ---------- 5. no kit module reads the game at load ----------
if (KIT_FILES.length && existsSync(join(ROOT, 'src', 'game', 'port.js'))) {
  const { useGame } = await import(pathToFileURL(join(ROOT, 'src', 'kit', 'adapter.js')).href);
  const touched = [];
  const trap = new Proxy({}, { get(_t, key) { touched.push(String(key)); return undefined; } });
  const hadSelf = Object.prototype.hasOwnProperty.call(globalThis, 'self');
  useGame(trap);
  try {
    // Leaves first (a module's imports before the module), so a read at load is blamed on the file that makes it.
    const order = [];
    const seen = new Set();
    const visit = (file) => {
      if (seen.has(file)) return;
      seen.add(file);
      for (const i of imports(readFileSync(file, 'utf8'))) {
        const to = target(file, i.spec);
        if (to && KIT_NAMES.has(to)) visit(join(ROOT, to));
      }
      order.push(file);
    };
    KIT_FILES.forEach(visit);
    for (const file of order) {
      const name = rel(file);
      if (name === 'src/kit/adapter.js') continue;
      const before = touched.length;
      let error = null;
      // bot-worker.js sets self.onmessage as soon as it loads; a bare Node process has no `self`.
      if (name === 'src/kit/bot-worker.js' && !hadSelf) globalThis.self = {};
      try { await import(pathToFileURL(file).href); } catch (e) { error = e; }
      if (name === 'src/kit/bot-worker.js' && !hadSelf) delete globalThis.self;
      check(`${name} loads in a bare Node process`, !error, error ? String(error.message || error) : '');
      check(`${name} does not read the game at module load`, touched.length === before, `it read port.${touched.slice(before).join(', port.')} while loading (call game() inside a function, never at the top of the file)`);
    }
  } finally {
    useGame(null);
  }
}

done();
