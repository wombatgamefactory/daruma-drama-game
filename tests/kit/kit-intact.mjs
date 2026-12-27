// kit-intact.mjs - the kit's files in this repo are byte-for-byte what sync-kit copied. Kit test: never edited in a game. Exit 1 on any failure.
//
//   In a game:     kit-lock.json lists every file under src/kit/ and tests/kit/ (and kit.css from kit 2.0)
//                  with its SHA-256. Each file must exist with that hash, and no other file may sit in
//                  those folders. The hashes are over the raw bytes, so a file saved with CRLF fails.
//   In template-v2 (the folder that holds tools/sync-kit.mjs): the kit's source of truth. There is no lock
//                  to compare with, so it checks what can be checked: every kit file is LF, and
//                  KIT_VERSION is the newest version in KIT-CHANGELOG.md.
//
// A failure is one line, all of them listed before the exit:
//   kit-intact: src/kit/stats-store.js differs from kit 1.0.0 (sha256 9f3c1a7e… expected 3a41b0d2…). Kit files
//   are never edited in a game: change template-v2 and run sync-kit. If only line endings differ, check
//   .gitattributes (eol=lf).
//
// This test imports nothing from the game and nothing from src/kit/, so it can run in a repo whose port
// is not written yet.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const short = (h) => `${h.slice(0, 8)}…`;
const problems = [];
let checks = 0;
const ok = (cond, line) => { checks++; if (!cond) problems.push(`kit-intact: ${line}`); return cond; };

function walk(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else out.push(relative(ROOT, p).split('\\').join('/'));
  }
  return out;
}

/** Every file that is a kit file in this repo, as repo-relative paths. */
const present = [...walk(join(ROOT, 'src', 'kit')), ...walk(join(ROOT, 'tests', 'kit')), ...(existsSync(join(ROOT, 'kit.css')) ? ['kit.css'] : [])].sort();
const isTemplate = existsSync(join(ROOT, 'tools', 'sync-kit.mjs'));
const lockPath = join(ROOT, 'kit-lock.json');
const FIX = 'Kit files are never edited in a game: change template-v2 and run sync-kit. If only line endings differ, check .gitattributes (eol=lf).';
const versionOf = () => {
  const p = join(ROOT, 'src', 'kit', 'version.js');
  const m = existsSync(p) ? /KIT_VERSION\s*=\s*'(\d+\.\d+\.\d+)'/.exec(readFileSync(p, 'utf8')) : null;
  return m ? m[1] : null;
};

if (!existsSync(lockPath)) {
  if (isTemplate) {
    console.log('  info: template-v2 holds the kit itself, so there is no kit-lock.json here; sync-kit writes one into each game.');
    const version = versionOf();
    const log = existsSync(join(ROOT, 'KIT-CHANGELOG.md')) ? /^## (\d+\.\d+\.\d+)\b/m.exec(readFileSync(join(ROOT, 'KIT-CHANGELOG.md'), 'utf8')) : null;
    ok(!!version, 'src/kit/version.js does not set KIT_VERSION.');
    ok(!!(version && log && log[1] === version), `KIT_VERSION is ${version || 'missing'} but the newest KIT-CHANGELOG.md entry is ${log ? log[1] : 'missing'}. Add the entry (or fix the version) in template-v2.`);
    for (const f of present) ok(!readFileSync(join(ROOT, f)).includes(13), `${f} has CRLF line endings. ${FIX}`);
    ok(!existsSync(join(ROOT, 'src', 'kit', 'overlays.js')) || existsSync(join(ROOT, 'kit.css')), 'src/kit/overlays.js is a kit file but kit.css, the stylesheet of its markup, is missing from template-v2. sync-kit copies kit.css along with src/kit and tests/kit.');
  } else {
    ok(false, 'there is no kit-lock.json. Run sync-kit from template-v2 on this folder (node <template-v2>/tools/sync-kit.mjs .); it copies the kit and writes the lock.');
  }
} else {
  let lock = null;
  try { lock = JSON.parse(readFileSync(lockPath, 'utf8')); } catch (e) { ok(false, `kit-lock.json is not valid JSON (${e.message}). Run sync-kit again.`); }
  if (lock && ok(typeof lock.kit === 'string' && lock.files && typeof lock.files === 'object', 'kit-lock.json must be { "kit": "<version>", "files": { "<path>": "<sha256>" } }. Run sync-kit again.')) {
    const listed = Object.keys(lock.files).sort();
    for (const f of listed) {
      const full = join(ROOT, f);
      if (!ok(existsSync(full), `${f} is missing, but kit ${lock.kit} lists it. ${FIX}`)) continue;
      const buf = readFileSync(full);
      const got = sha(buf);
      const want = lock.files[f];
      const lfOnly = got !== want && buf.includes(13) && sha(Buffer.from(buf.toString('latin1').replace(/\r\n/g, '\n'), 'latin1')) === want;
      ok(got === want, `${f} differs from kit ${lock.kit} (sha256 ${short(got)} expected ${short(want)}). ${FIX}${lfOnly ? ' This file differs only in its line endings: it has CRLF.' : ''}`);
    }
    for (const f of present) {
      ok(listed.includes(f), `${f} is not in kit-lock.json (kit ${lock.kit}) but sits in a kit folder. Kit files are never added in a game: game code belongs in src/game/ and tests/, never in src/kit/ or tests/kit/. If it is meant to be a kit file, add it in template-v2 and run sync-kit.`);
    }
    ok(!existsSync(join(ROOT, 'kit.css')) || listed.includes('kit.css'), 'kit.css exists but kit-lock.json does not list it. Run sync-kit again.');
    ok(!listed.includes('src/kit/overlays.js') || listed.includes('kit.css'), 'kit-lock.json lists src/kit/overlays.js but not kit.css, the stylesheet of its markup. Run sync-kit again.');
    const bad = listed.filter((f) => !(f.startsWith('src/kit/') || f.startsWith('tests/kit/') || f === 'kit.css'));
    ok(bad.length === 0, `kit-lock.json lists files that are not kit files: ${bad.join(', ')}. Run sync-kit again.`);
    const version = versionOf();
    ok(version === lock.kit, `src/kit/version.js says ${version || 'nothing'} but kit-lock.json says ${lock.kit}. ${FIX}`);
  }
}

for (const p of problems) console.log(p);
console.log(`kit-intact: ${checks} checks, ${problems.length} problem${problems.length === 1 ? '' : 's'}`);
if (problems.length) process.exitCode = 1;
