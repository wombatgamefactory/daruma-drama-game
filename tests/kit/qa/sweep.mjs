// sweep.mjs - publication sweep: scans every file that would be published (tracked files plus
// untracked files that are not ignored; every file under the folder when it is not a git checkout)
// and fails if something that should not go public is in them. Kit file: never edited in a game; the
// game's own word lists live in tests/game-support.mjs (SWEEP). Run before the repo is made public and
// after any large edit: `npm run sweep` (strict).
//
// It fails on:
//   - local Windows paths (any drive letter, either slash), home-folder paths and cloud-sync folder names
//   - email addresses in text files (the one public contact address and GitHub no-reply are allowed)
//   - names of internal documents, tools and the build process (specs, reports, ledgers, task labels ...)
//   - the game's own words from SWEEP: old titles, retired rule words, personal names, extra document names
//   - the designer's first name or surname outside the one credit line
//   - API keys and tokens
//   - any file over 500 KB, except the one rule book that identity.rulebookUrl names (and SWEEP.extraSizeAllow)
//   - file names with spaces or upper-case letters, and folders that must never be tracked
//   - absolute or Windows paths inside assets/manifest.json
//   - CRLF line endings in the git index or in the working tree (the repo is LF; .gitattributes sets eol=lf)
//
// `--strict` is the launch check: it ALSO fails on every remaining marker left over from the starter code and
// every unfilled {{TOKEN}}. In a starter copy that init has not run on (src/game-config.js still holds its
// tokens) those two rules wait until init has run, so the starter copy itself stays green.
//
// SWEEP (tests/game-support.mjs), every field optional:
//   internalDocs   string[]  regex sources, case-insensitive: more internal document or tool names
//   oldTitles      string[]  regex sources, case-insensitive: old titles and retired words (rule old-title)
//   retiredWords   { word, skipPath?, caseSensitive? }[]  one regex source each (rule retired-word, matched in any case unless
//                  caseSensitive is true); skipPath: where it is allowed
//   personalNames  string[]  whole words, case-sensitive: names that must not appear (rule personal-name)
//   allowCredit    string[]  literal credit lines or names removed from a line before the two name rules run
//   allowLines     { rule, pattern }[]  a line matching `pattern` is not reported for `rule` ('*': every rule)
//   extraSizeAllow string[]  repo-relative paths that may exceed 500 KB
//   skipPaths      { rule, path }[]  files exempt from a rule ('*': every rule); `path` is a RegExp or a regex source
//   taskLabels     string[]  regex sources, case-sensitive: more task labels (rule task-label)
//   plants         [...]     more planted leaks for sweep-plant.mjs (see that file)
// tests/game-support.mjs itself holds the game's word lists, so the game-specific word rules skip it.
//
// The patterns are written in pieces (see `w()`), so this file does not trip its own rules and is itself
// swept. Binary files are checked for size only: their text cannot be searched here, so anything inside a
// PDF or an image (a credits page) has to be checked by hand.
//
// Usage: node tests/kit/qa/sweep.mjs [--root=<dir>] [--strict]   (exit 1 when anything is found)

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const rootArg = process.argv.find((a) => a.startsWith('--root='));
const ROOT = path.resolve(rootArg ? rootArg.slice(7) : path.join(HERE, '..', '..', '..'));
const STRICT = process.argv.includes('--strict');

const MAX_BYTES = 500 * 1024;
const EMAIL_ALLOW = ['info@wombatgamefactory.com']; // the public contact address, exact match only; any other email still fails
const SLICE = 4000; // longest stretch of one line that a pattern is run over at a time
const w = (...parts) => parts.join(''); // keeps a pattern from matching its own source line
const BINARY_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.ico', '.pdf', '.woff', '.woff2', '.ttf', '.zip', '.mp3', '.mp4']);

// ---------- the game's side: the rule book and the word lists ----------
async function load(rel) {
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full)) return null;
  try {
    return await import(pathToFileURL(full).href);
  } catch (err) {
    console.log(`sweep: ${rel} could not be loaded (${err && err.message ? err.message : err}). The sweep needs the port and tests/game-support.mjs to read the game's rule book and word lists.`);
    process.exit(2);
  }
}
const port = await load('src/game/port.js');
const support = await load('tests/game-support.mjs');
const SW = { internalDocs: [], oldTitles: [], retiredWords: [], personalNames: [], allowCredit: [], allowLines: [], extraSizeAllow: [], skipPaths: [], taskLabels: [], ...((support && support.SWEEP) || {}) };
const RULEBOOK = port && port.identity && typeof port.identity.rulebookUrl === 'string' ? port.identity.rulebookUrl : '';
const asRe = (p, flags = '') => (p instanceof RegExp ? p : new RegExp(p, flags));
const STARTER = (() => {
  try { return /\{\{[A-Z_]+\}\}/.test(fs.readFileSync(path.join(ROOT, 'src', 'game-config.js'), 'utf8')); } catch { return false; }
})();
const IS_TEMPLATE = fs.existsSync(path.join(ROOT, 'tools', 'sync-kit.mjs'));
const GAME_SUPPORT = /^tests\/game-support\.mjs$/; // the word lists live here, so the game-specific word rules skip it

// ---------- the rules ----------
const TEXT_RULES = [
  { id: 'local-path', re: new RegExp(`\\b[A-Za-z]:\\\\[A-Za-z0-9_.$-]|\\b[A-Za-z]:/[A-Za-z0-9_.$-]|${w('C:', '/Users')}|${w('/Users', '/')}[a-z]|${w('/home', '/')}[a-z]|${w('%USER', 'PROFILE%')}|${w('%APP', 'DATA%')}`), why: 'a local Windows or home-folder path (any drive letter, either slash)' },
  { id: 'sync-folder', re: new RegExp(`${w('Drop', 'box')}|${w('One', 'Drive')}|${w('Google ', 'Drive')}`, 'i'), why: 'a cloud-sync folder name' },
  { id: 'email', re: /[A-Za-z0-9._%+-]+@(?!users\.noreply\.github\.com)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/, why: 'an email address' },
  {
    id: 'internal-doc',
    re: new RegExp(['rules-' + 'spec', 'rules ' + 'spec', 'engine-' + 'api', 'engine ' + 'api', 'balance-' + 'report', 'art-' + 'audit', 'qa-' + 'report', 'analytics-' + 'events', 'ga-' + 'setup', 'google-analytics-' + 'setup',
      'sim-' + 'notes', 'traces-' + 'v', 'web-game-' + 'docs', 'concept[ -]v[0-9]', 'concept ' + '§', 'concept ' + 'section', 'concept-' + 'section', 'spec ' + '§', 'spec ' + 'section', 'kit-' + 'design',
      'deleg' + 'ate', 'tasks' + '/', '\\bled' + 'ger\\b', '\\bhand' + 'off\\b', '[a-z0-9_-]{3,}\\.p' + 'y\\b', 'pc-' + 'health', 'sim' + 'run'].join('|'), 'i'),
    why: 'the name of an internal document or tool, or of the build process',
  },
  // A task number followed by a letter. Case-sensitive; a bare number is left alone because it is a card code in the tests.
  { id: 'task-label', re: new RegExp(['\\bT[0-9]{1,2}[a-z]\\b', ...SW.taskLabels].join('|')), why: 'a task label (a task number with a letter)', skipPath: GAME_SUPPORT },
  { id: 'doc-section', re: new RegExp(`${w('§', '')}[0-9]`), why: 'a section reference to an internal document' },
  {
    id: 'task-framing',
    re: new RegExp([`\\b${w('man', 'ager')}\\b`, `\\bnext ${w('wor', 'ker')}\\b`, `\\b${w('wor', 'ker')}s? (?:should|must|will|needs? to|wires?)\\b`, `\\bsub-?${w('ag', 'ent')}s?\\b`,
      `\\bthe ${w('des', 'igner')}(?:'s)? (?:asked|wants|wanted|said|ruled|decided|rule|ruling|call|decision)\\b`, `\\b${w('wayf', 'inder')}\\b`, `\\bticket [A-Z0-9-]+`,
      `\\bQuestions for\\b`, `\\b${w('De', 'an')}'s (?:decision|answer|choice|ruling)`, `\\b${w('De', 'an')} (?:approved|chose|decided|asked|wants)\\b`, `\\b${w('TO', 'DO')}\\b(?!\\(game\\))`, `\\b${w('FIX', 'ME')}\\b`,
      `\\b${w('ru', 'ng')}s?\\b`, `\\bwork ${w('ing', '')}[ -]process\\b`].join('|')),
    why: 'working-process language (hand-over notes, to-dos, worker levels)',
  },
  { id: 'first-name', re: new RegExp(`\\b${w('De', 'an')}\\b(?! ${w('Mor', 'ris')})|(?<!${w('De', 'an')} )\\b${w('Mor', 'ris')}\\b`), why: 'a personal name (only the credit "Game design" line may name the designer)', credit: true },
  { id: 'secret', re: new RegExp(`${w('AI', 'za')}[0-9A-Za-z_-]{30,}|${w('gh', 'p_')}[0-9A-Za-z]{30,}|${w('github_', 'pat_')}[0-9A-Za-z_]{30,}|${w('s', 'k-')}[0-9A-Za-z]{30,}|${w('xo', 'x')}[bp]-[0-9A-Za-z-]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----`), why: 'something that looks like a secret key' },
];
// The game's own words (tests/game-support.mjs SWEEP). They live in that file, so it is exempt from them.
if (SW.internalDocs.length) TEXT_RULES.push({ id: 'internal-doc', re: new RegExp(SW.internalDocs.join('|'), 'i'), why: 'the name of an internal document or tool of this game', skipPath: GAME_SUPPORT });
if (SW.oldTitles.length) TEXT_RULES.push({ id: 'old-title', re: new RegExp(SW.oldTitles.join('|'), 'i'), why: 'an old title or a retired word', skipPath: GAME_SUPPORT });
for (const r of SW.retiredWords) {
  TEXT_RULES.push({ id: 'retired-word', re: asRe(r.word, r.caseSensitive ? '' : 'i'), why: `a retired rule word (/${r.word}/)`, skipPath: r.skipPath ? asRe(r.skipPath) : null, skipAlso: GAME_SUPPORT });
}
if (SW.personalNames.length) TEXT_RULES.push({ id: 'personal-name', re: new RegExp(`\\b(?:${SW.personalNames.join('|')})\\b`), why: 'a personal name (only the credit may appear)', credit: true, skipPath: GAME_SUPPORT });

// Launch-only rules (--strict). Files that talk ABOUT the markers are left out.
const STRICT_SKIP = new Set(['tests/kit/qa/sweep.mjs', 'tests/kit/qa/sweep-plant.mjs', ...(IS_TEMPLATE ? ['README.md', 'KIT-CHANGELOG.md', 'PORTING.md', 'tools/init-game.mjs', 'tools/sync-kit.mjs'] : [])]);
const STRICT_RULES = STARTER
  ? []
  : [
    { id: 'todo-game', re: new RegExp(`${w('TO', 'DO')}\\(game\\)`), why: 'a marker left from the starter code: finish or remove it' },
    { id: 'token', re: /\{\{[A-Z_]+\}\}/, why: 'an unfilled {{TOKEN}}' },
  ];

function git(...a) {
  return execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 }).split('\n').filter(Boolean);
}

function list() {
  try {
    // Only when ROOT is itself the top of a git checkout (a folder inside someone else's repo is walked instead).
    const top = path.resolve(execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim());
    if (top.toLowerCase() !== ROOT.toLowerCase()) throw new Error('not the top of a checkout');
    const files = [...new Set([...git('ls-files'), ...git('ls-files', '-o', '--exclude-standard')])];
    return { files, source: 'git ls-files (tracked + untracked, not ignored)', isGit: true };
  } catch {
    const out = [];
    const walk = (dir) => {
      for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
        const rel = dir ? `${dir}/${e.name}` : e.name;
        if (e.isDirectory()) { if (!['.git', 'node_modules'].includes(e.name) && rel !== 'tests/tmp') walk(rel); } else out.push(rel);
      }
    };
    walk('');
    return { files: out, source: 'directory walk (not a git checkout)', isGit: false };
  }
}

const { files, source, isGit } = list();
const findings = [];
const add = (file, line, rule, why, excerpt = '') => findings.push({ file, line, rule, why, excerpt: String(excerpt).trim().slice(0, 140) });
let scanned = 0; let binaries = 0;

const skips = SW.skipPaths.map((s) => ({ rule: s.rule, re: asRe(s.path) }));
const allows = SW.allowLines.map((a) => ({ rule: a.rule, re: asRe(a.pattern) }));
const exempt = (file, ruleId) => skips.some((s) => (s.rule === '*' || s.rule === ruleId) && s.re.test(file));
const lineAllowed = (text, ruleId) => allows.some((a) => (a.rule === '*' || a.rule === ruleId) && a.re.test(text));
const creditRe = SW.allowCredit.length ? new RegExp(SW.allowCredit.map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g') : null;

// What git will publish: the index must hold LF, whatever the working tree says (Windows checkouts convert).
if (isGit) {
  try {
    for (const row of git('ls-files', '--eol')) {
      const m = row.match(/^i\/(\S+)\s+w\/\S+\s+attr\/[^\t]*\t(.+)$/);
      if (m && (m[1] === 'crlf' || m[1] === 'mixed')) add(m[2], 0, 'line-endings', `committed with ${m[1].toUpperCase()} line endings (the repo is LF)`);
    }
  } catch { /* old git: skip */ }
}

for (const file of files.sort()) {
  const full = path.join(ROOT, file);
  if (!fs.existsSync(full)) continue; // tracked but deleted in the working tree
  const size = fs.statSync(full).size;
  const allowedBig = (RULEBOOK !== '' && file === RULEBOOK) || SW.extraSizeAllow.includes(file);
  if (size > MAX_BYTES && !allowedBig && !exempt(file, 'size')) add(file, 0, 'size', `larger than ${MAX_BYTES / 1024} KB (${Math.round(size / 1024)} KB)`);
  if (/\s/.test(file)) add(file, 0, 'file-name', 'a space in the file name');
  if (/[A-Z]/.test(file) && !/^(README|LICENSE|KIT-CHANGELOG|PORTING)(\.md)?$/.test(file)) add(file, 0, 'file-name', 'upper-case letters in the path (GitHub Pages is case-sensitive; keep names lower-case)');
  if (/(^|\/)(node_modules|bug-reports|test-results|tmp)\//.test(file) || /\.log$/.test(file)) add(file, 0, 'tracked-junk', 'a folder or file type that should be ignored, not published');

  if (size > MAX_BYTES && !allowedBig) continue; // reported above; no point searching a file that cannot be published
  const ext = path.extname(file).toLowerCase();
  const buf = fs.readFileSync(full);
  const isBinary = BINARY_EXT.has(ext) || buf.subarray(0, 8000).includes(0);
  if (isBinary) { binaries++; continue; }
  scanned++;
  const raw = buf.toString('utf8');
  if (raw.includes('\r') && !exempt(file, 'line-endings')) add(file, 0, 'line-endings', 'CRLF line endings in the working copy (the repo is LF)');
  const lines = raw.split(/\r?\n/);
  const rules = STRICT && !STRICT_SKIP.has(file) ? [...TEXT_RULES, ...STRICT_RULES] : TEXT_RULES;
  lines.forEach((text, i) => {
    // A very long line (minified or generated data) is searched in overlapping slices: the email
    // pattern backtracks badly on a long run of word characters.
    const slices = [];
    for (let at = 0; at === 0 || at < text.length; at += SLICE - 256) slices.push(text.slice(at, at + SLICE));
    for (const rule of rules) {
      if (rule.skipPath && rule.skipPath.test(file)) continue;
      if (rule.skipAlso && rule.skipAlso.test(file)) continue;
      if (exempt(file, rule.id) || lineAllowed(text, rule.id)) continue;
      for (const part of slices) {
        let subject = rule.id === 'email' ? EMAIL_ALLOW.reduce((t, a) => t.replace(new RegExp(`(?<![A-Za-z0-9._%+-])${a.replace(/[.]/g, '\\.')}(?![A-Za-z0-9-]|\\.[A-Za-z])`, 'g'), ' '), part) : part;
        if (rule.credit && creditRe) subject = subject.replace(creditRe, ' ');
        if (rule.re.test(subject)) { add(file, i + 1, rule.id, rule.why, part); break; }
      }
    }
  });
  if (file === 'assets/manifest.json') {
    const strings = [];
    const visit = (v, key) => { if (typeof v === 'string') strings.push([key, v]); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) visit(x, k); };
    try { visit(JSON.parse(raw), ''); } catch (e) { add(file, 0, 'manifest', `not valid JSON: ${e.message}`); }
    for (const [k, v] of strings) {
      if (/^([A-Za-z]:[\\/]|[\\/])/.test(v) || /\\/.test(v)) add(file, 0, 'manifest-path', `"${k}" holds an absolute or Windows path`, v);
    }
  }
}

if (STRICT && STARTER) console.log('sweep: starter copy (src/game-config.js still holds its tokens): the marker and {{TOKEN}} rules wait until `npm run init` has run.');
if (findings.length) {
  console.log(`sweep${STRICT ? ' (strict)' : ''}: ${findings.length} finding(s) in ${source}:\n`);
  for (const f of findings) console.log(`  ${f.file}${f.line ? `:${f.line}` : ''}  [${f.rule}] ${f.why}${f.excerpt ? `\n      ${f.excerpt}` : ''}`);
  console.log('\nsweep: FAILED');
  process.exit(1);
}
console.log(`sweep${STRICT ? ' (strict)' : ''}: OK. ${files.length} files from ${source}: ${scanned} text files searched, ${binaries} binary files checked for size only.`);
console.log('sweep: binary files (PDF, images) are not searched for text; check any credits page by eye.');
