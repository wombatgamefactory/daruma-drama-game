// sweep-plant.mjs - proves the publication sweep can fail. Kit file: never edited in a game; a game adds
// its own plants through SWEEP.plants in tests/game-support.mjs.
//
// It copies the files that would be published to a scratch folder under the system temp folder (never
// touching the repo), makes the copy launch-ready (see below), runs the strict sweep on the clean copy
// (must exit 0), then plants one kind of leak at a time, runs the sweep (must exit 1 and name the right
// rule) and removes the leak again. It also proves the controls (what must stay allowed) and runs the
// clean copy once more at the end.
//
//   node tests/kit/qa/sweep-plant.mjs         prints a table; exit 1 if any plant is missed or a control fails
//
// Launch-ready: a starter copy still holds double-brace tokens and starter markers, which the strict sweep
// waits on until init has run. The scratch copy gets its tokens filled and its markers relabelled (in the
// game's files only: the kit's own files must pass as they are), so the strict rules are live and the planted
// token and marker are the only ones. A ported game has none of either, so this step changes nothing there.
// The starter copy as it is must also pass strict (a row proves it).
//
// A plant is { name, rule, file, apply(text) -> text }: the rule that must fire in `file` after `apply`;
// or { name, rule, make() -> { file, data } } for a new file; `control: true` means the sweep must PASS
// with the change in place (no rule). A plant may add `restore: false` to leave the change for the next ones.
// Plants that need the game's own words come from SWEEP.plants in tests/game-support.mjs, in the same shape.
//
// The planted text is written in pieces, so this file does not contain a leak itself and passes its own sweep.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SCRATCH = path.join(os.tmpdir(), `kit-sweep-plant-${process.pid}`);
const j = (...p) => p.join('');
fs.rmSync(SCRATCH, { recursive: true, force: true });

// ---------- the game's side ----------
const support = fs.existsSync(path.join(ROOT, 'tests', 'game-support.mjs')) ? await import(pathToFileURL(path.join(ROOT, 'tests', 'game-support.mjs')).href) : {};
const port = await import(pathToFileURL(path.join(ROOT, 'src', 'game', 'port.js')).href);
const GAME_PLANTS = (support.SWEEP && support.SWEEP.plants) || [];
const RULEBOOK = port.identity.rulebookUrl || '';

// ---------- what would be published ----------
const SKIP_DIRS = new Set(['.git', 'node_modules', 'bug-reports', 'test-results']);
function publishable() {
  try {
    const top = path.resolve(execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim());
    if (top.toLowerCase() !== ROOT.toLowerCase()) throw new Error('not the top of a checkout');
    return [...new Set([
      ...execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).split('\n'),
      ...execFileSync('git', ['ls-files', '-o', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' }).split('\n'),
    ].filter(Boolean))];
  } catch {
    const out = [];
    const walk = (dir) => {
      for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
        const rel = dir ? `${dir}/${e.name}` : e.name;
        if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && rel !== 'tests/tmp') walk(rel); } else if (!/\.log$/.test(e.name)) out.push(rel);
      }
    };
    walk('');
    return out;
  }
}
for (const f of publishable()) {
  if (!fs.existsSync(path.join(ROOT, f))) continue;
  fs.mkdirSync(path.dirname(path.join(SCRATCH, f)), { recursive: true });
  fs.copyFileSync(path.join(ROOT, f), path.join(SCRATCH, f));
}
// the scratch copy is its own checkout, as the repo will be: the planted files are untracked there, as new files would be
execFileSync('git', ['init', '-q'], { cwd: SCRATCH });
for (const f of ['.gitignore', '.gitattributes']) if (fs.existsSync(path.join(ROOT, f))) fs.writeFileSync(path.join(SCRATCH, f), fs.readFileSync(path.join(ROOT, f)));

const sweep = () => {
  const r = spawnSync(process.execPath, [path.join(SCRATCH, 'tests', 'kit', 'qa', 'sweep.mjs'), '--strict', `--root=${SCRATCH}`], { encoding: 'utf8' });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};
const TEXT_EXT = /\.(js|mjs|html|css|md|json|txt)$/;
function eachText(dir, fn) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && e.name !== '.git') eachText(p, fn); } else if (TEXT_EXT.test(e.name)) fn(p);
  }
}

const rows = [];
const row = (name, rule, expect, r, fired) => rows.push({ name, rule, expect, code: r.code, ok: fired });

// the starter copy as it is: strict must pass (the marker and token rules wait for init)
const starterNow = /\{\{[A-Z_]+\}\}/.test(fs.readFileSync(path.join(SCRATCH, 'src', 'game-config.js'), 'utf8'));
if (starterNow) {
  const r = sweep();
  row('the starter copy as it is (tokens and markers wait for init)', '(none)', 0, r, r.code === 0 && /starter copy/.test(r.out));
}

// launch-ready: tokens filled, markers relabelled
const MARKER = new RegExp(j('TO', 'DO\\(game\\)'), 'g');
let filled = 0;
eachText(SCRATCH, (p) => {
  if (/^(src|tests)\/kit\//.test(path.relative(SCRATCH, p).split(path.sep).join('/'))) return; // the kit's own files must pass as they are
  const t = fs.readFileSync(p, 'utf8');
  // game-config.js reads `fill('<token>', 'fallback')`: keep the fallback as the value (the rule book path, the address ...)
  const u = t.replace(/fill\('\{\{[A-Z_]+\}\}', ('(?:[^'\\]|\\.)*')\)/g, 'fill($1, $1)').replace(/\{\{[A-Z_]+\}\}/g, 'filled').replace(MARKER, 'note(game)');
  if (u !== t) { fs.writeFileSync(p, u); filled++; }
});
console.log(`sweep-plant: scratch copy at ${SCRATCH}; launch-ready step changed ${filled} file(s)`);

/** A plant: appends `text` as a new line. */
const append = (file, text) => ({ file, apply: (t) => `${t}\n${text}\n` });
const PLANTS = [
  { name: 'Windows path (C: backslashes)', rule: 'local-path', ...append('src/ui/text.js', j('// see C:', '\\Users\\someone\\notes.txt')) },
  { name: 'drive path with forward slashes (D:)', rule: 'local-path', ...append('src/ui/text.js', j('// see D:', '/data/scripts/run.txt')) },
  { name: j('Drop', 'box path'), rule: 'sync-folder', ...append('README.md', j('Files are in the Drop', 'box folder.')) },
  { name: 'user-profile path', rule: 'local-path', ...append('src/ui/text.js', j('// ', '/Users', '/someone/x')) },
  { name: 'home-folder path', rule: 'local-path', ...append('src/ui/text.js', j('// ', '/home', '/someone/x')) },
  { name: 'another email address', rule: 'email', ...append('README.md', j('Write to someone', '@example.com')) },
  { name: 'a personal email address', rule: 'email', ...append('src/ui/text.js', j('// ', 'a.person', '@gmail', '.com')) },
  ...['rules-' + 'spec', 'engine-' + 'api', 'balance-' + 'report', 'art-' + 'audit', 'analytics-' + 'events', 'qa-' + 'report', 'ga-' + 'setup', 'sim-' + 'notes', 'traces-' + 'v4', 'web-game-' + 'docs', 'deleg' + 'ate', 'sim' + 'run', 'pc-' + 'health', 'kit-' + 'design-v1', 'tasks' + '/x', 'the led' + 'ger']
    .map((w) => ({ name: `internal name "${w}"`, rule: 'internal-doc', ...append('src/ui/text.js', `// ${w} says so`) })),
  { name: 'a script name (.py)', rule: 'internal-doc', ...append('src/ui/text.js', j('// see make-table.p', 'y')) },
  { name: j('a section sign and a number (', '§', '2.1)'), rule: 'doc-section', ...append('src/ui/text.js', j('// as in ', '§', '2.1')) },
  { name: 'a task label (T, a number and a letter)', rule: 'task-label', ...append('src/ui/text.js', j('// done in T', '2b')) },
  { name: j('worker level "ru', 'ng"'), rule: 'task-framing', ...append('src/ui/text.js', j('// this is a ru', 'ng 3 job')) },
  { name: j('the "man', 'ager"'), rule: 'task-framing', ...append('src/ui/text.js', j('// ask the man', 'ager')) },
  { name: j('a "sub-ag', 'ent"'), rule: 'task-framing', ...append('src/ui/text.js', j('// a sub-ag', 'ent did it')) },
  { name: j('a "next wor', 'ker" note'), rule: 'task-framing', ...append('src/ui/text.js', j('// for the next wor', 'ker')) },
  { name: j('"Questions ', 'for"'), rule: 'task-framing', ...append('README.md', j('Questions ', 'for the owner')) },
  { name: j('the designer\'s first name alone'), rule: 'first-name', ...append('src/ui/text.js', j('// De', 'an said so')) },
  { name: 'a surname alone', rule: 'first-name', ...append('README.md', j('Mor', 'ris wrote it.')) },
  { name: 'a file over 500 KB (binary)', rule: 'size', make: () => ({ file: 'assets/big-picture.png', data: Buffer.alloc(586 * 1024, 7) }) },
  { name: 'a second PDF over 500 KB beside the rule book', rule: 'size', make: () => ({ file: 'rules/other-rules.pdf', data: Buffer.alloc(600 * 1024, 7) }) },
  { name: 'a large text file', rule: 'size', make: () => ({ file: 'src/ui/huge.js', data: `// ${'x'.repeat(600 * 1024)}\n` }) },
  { name: 'CRLF line endings', rule: 'line-endings', file: 'src/ui/text.js', apply: (t) => t.replace(/\n/g, '\r\n') },
  { name: j('an unfilled {', '{TOKEN}}'), rule: 'token', ...append('index.html', j('<!-- {{', 'GAME_NAME}} -->')) },
  { name: j('a TO', 'DO(game) marker'), rule: 'todo-game', ...append('src/ui/text.js', j('// TO', 'DO(game): finish')) },
  { name: j('a TO', 'DO note'), rule: 'task-framing', ...append('src/ui/text.js', j('// TO', 'DO: tidy')) },
  { name: j('a FIX', 'ME note'), rule: 'task-framing', ...append('src/ui/text.js', j('// FIX', 'ME later')) },
  { name: 'a file name with a space and capitals', rule: 'file-name', make: () => ({ file: 'rules/Second Rule Book.txt', data: 'x\n' }) },
  { name: 'a folder that must never be tracked', rule: 'tracked-junk', make: () => ({ file: 'src/tmp/notes.txt', data: 'x\n' }) },
  { name: 'a leak inside a test file', rule: 'local-path', ...append('tests/rules.mjs', j('// C:', '\\Users\\someone\\x')) },
  { name: 'an absolute path in assets/manifest.json', rule: 'manifest-path', file: 'assets/manifest.json', apply: (t) => t.replace('"file":', j('"file": "C:', '/Temp/a.png", "x":')) },
  { name: 'a secret-looking key', rule: 'secret', ...append('src/ui/text.js', j('// ', 'gh', 'p_', 'abcdefghijklmnopqrstuvwxyz0123456789')) },
  { name: 'a leak in a CSS file', rule: 'sync-folder', ...append('style.css', j('/* One', 'Drive */')) },
  { name: 'a leak in index.html', rule: 'email', ...append('index.html', j('<!-- ', 'x@y', '.org -->')) },
  { name: 'a leak in a kit file', rule: 'sync-folder', ...append('src/kit/rng.js', j('// the Google ', 'Drive folder')) },
  ...GAME_PLANTS,
];

// controls: what must stay allowed
const CONTROLS = [
  { name: 'control: the public address and the credit stay allowed', control: true, ...append('README.md', `Write to info@wombatgamefactory.com or see the 'Game design: ${j('De', 'an')} ${j('Mor', 'ris')}' line.`) },
  { name: 'control: a GitHub no-reply address stays allowed', control: true, ...append('README.md', j('Commits come from 1234+name@users.', 'noreply.github.com.')) },
  { name: 'control: a card code that looks like a task number (T4) stays allowed', control: true, ...append('tests/rules.mjs', '// the T4 card') },
  ...(RULEBOOK ? [{ name: 'control: the rule book named by identity.rulebookUrl may be large', control: true, make: () => ({ file: RULEBOOK, data: Buffer.alloc(600 * 1024, 32) }) }] : []),
  { name: 'control: a file may name itself in SWEEP.extraSizeAllow', control: true, skipIf: !((support.SWEEP && support.SWEEP.extraSizeAllow) || []).length, make: () => ({ file: ((support.SWEEP && support.SWEEP.extraSizeAllow) || ['x'])[0], data: Buffer.alloc(600 * 1024, 32) }) },
];

function run(p) {
  let file; let restore; let keepFile = null;
  if (p.make) {
    const m = p.make();
    file = path.join(SCRATCH, m.file);
    const existed = fs.existsSync(file) ? fs.readFileSync(file) : null;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, m.data);
    restore = () => { if (existed) fs.writeFileSync(file, existed); else fs.rmSync(file, { force: true }); };
  } else {
    file = path.join(SCRATCH, p.file);
    if (!fs.existsSync(file)) { return { r: { code: null, out: '' }, missing: p.file }; }
    keepFile = fs.readFileSync(file);
    fs.writeFileSync(file, p.apply(keepFile.toString('utf8')));
    restore = () => fs.writeFileSync(file, keepFile);
  }
  const r = sweep();
  if (p.restore !== false) restore();
  return { r };
}

const clean = sweep();
rows.unshift({ name: 'the clean launch-ready copy', rule: '(none)', expect: 0, code: clean.code, ok: clean.code === 0 });
if (clean.code !== 0) console.log(clean.out);

for (const c of CONTROLS) {
  if (c.skipIf) continue;
  const { r, missing } = run(c);
  rows.push({ name: c.name, rule: '(none)', expect: 0, code: r.code, ok: !missing && r.code === 0 });
  if (missing) console.log(`  plant target missing: ${missing}`);
  else if (r.code !== 0) console.log(r.out);
}
for (const p of PLANTS) {
  const { r, missing } = run(p);
  if (missing) { console.log(`  plant target missing: ${missing} (${p.name})`); rows.push({ name: p.name, rule: p.rule, expect: 1, code: null, ok: false }); continue; }
  if (p.control) { rows.push({ name: p.name, rule: '(none)', expect: 0, code: r.code, ok: r.code === 0 }); if (r.code !== 0) console.log(r.out); continue; }
  const fired = r.code === 1 && new RegExp(`\\[${p.rule}\\]`).test(r.out);
  rows.push({ name: p.name, rule: p.rule, expect: 1, code: r.code, ok: fired });
}
const after = sweep();
rows.push({ name: 'the copy again after every plant was removed', rule: '(none)', expect: 0, code: after.code, ok: after.code === 0 });
if (after.code !== 0) console.log(after.out);
fs.rmSync(SCRATCH, { recursive: true, force: true });

const w = Math.max(...rows.map((r) => r.name.length));
console.log(`${'planted'.padEnd(w)}  expect  got  rule that fired`);
for (const r of rows) console.log(`${r.name.padEnd(w)}  ${String(r.expect).padStart(6)}  ${String(r.code).padStart(3)}  ${r.rule.padEnd(14)} ${r.ok ? 'ok' : 'MISSED'}`);
const missed = rows.filter((r) => !r.ok);
console.log(`\nsweep-plant: ${rows.length - missed.length} of ${rows.length} as expected${missed.length ? `; ${missed.length} MISSED` : ''}`);
process.exit(missed.length ? 1 : 0);
