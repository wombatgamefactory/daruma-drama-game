// ui-node.mjs - the kit's Node-level checks of the page and the art plumbing. Kit test: never edited in a game. Semantics: PERMANENTLY GREEN. Exit 1 on any failure.
//
// Part A (kit 1.x) covers:
//   * index.html: the consent and Google tag block is byte-identical to tests/kit/fixtures/consent-block.html
//     (LF line endings); the body ends with #dialog-root, #live and one module script (src/ui/main.js,
//     or src/kit/app.js from kit 2.0); exactly one <main id="app">; <html lang="en-GB">; canonical and
//     og:url equal identity.publishUrl; og:url, og:image, twitter:image and canonical are https; no
//     unfilled double-brace token (a starter copy that init has not run on is told apart and only noted);
//     kit.css before style.css (from kit 2.0, when src/kit/overlays.js exists, kit.css must exist and be linked first);
//   * package.json: the scripts the workflow relies on, with the kit's values;
//   * src/kit/rng.js and src/engine/rng.js are byte-identical (bot seeds never drift);
//   * the art plumbing of src/kit/assets.js: every art.builtIn() id is in assets/manifest.json, every
//     manifest file exists, no absolute or Windows path, an unknown id gives a chip, a manifest entry
//     marked missing gives a chip with no request, loadManifest never throws, the image fallback swaps
//     a failed <img> for its chip;
//   * no word of support.SWEEP.oldTitles in the page, the UI sources or the manifest.
// Part B (kit 2.0, the page shell) adds:
//   * the setup page (src/kit/landing.js) on this game: radios, seat forms, the Playtest panel or none, the forced-card
//     option off, How to play in #how-body, the rule-book link exactly when identity.rulebookUrl is set, the seat menu,
//     default names, Watch the bots; and the form helpers readSetup, syncSetupForm, safeCode, uniqueNames, humanCount, watchBots;
//   * pass-and-play: the view-model hides a hand until its owner confirms, the cover names the player and holds no card,
//     a replay frame shows no hand; and no hidden card in the markup of the three game regions at any decision;
//   * the markup contract of the game's regions: #preview and #note in ui.handBoxHtml, one
//     .hand .card[data-card][data-action="play"] per card with .is-legal exactly on the cards whose block reason is null,
//     .is-blocked on the rest, and the skip target (.area-centre) in ui.tableHtml;
//   * the board walk: after every action of 200 seeded games the last frame's board equals ui.boardFromState(state);
//   * GF3: the hint is worked out on a copy with every seat manual, never on the live state;
//   * the overlays (deal end with #continue, game end with every seat and its four buttons) and both deal-end modes:
//     the playback modal (playback.js: waits for Continue with a human seated, by itself with bots only, then GF14)
//     and a resting engine phase (through tests/kit/phase-port.mjs: canContinue, Continue, then a cover);
//   * hooks.js: GF6 (a stats failure cannot stop analytics) and sessionInfo;
//   * kit 2.2: ui.gameEndText, the next game's button words, a result with no winner, ui.onGameEnd, and the setup page of a
//     one-seat game (proved on any game through a port narrowed to one seat).
// A game with one seat has no pass-and-play and no ranking: those checks are skipped with an info line.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { game, useGame, GROUP_NAMES } from '../../src/kit/adapter.js';
import { createController } from '../../src/kit/controller.js';
import { makeRng, rngPick } from '../../src/kit/rng.js';
import * as L from '../../src/kit/landing.js';
import { makeVm } from '../../src/kit/viewmodel.js';
import { previewOnClone, previewState } from '../../src/kit/preview.js';
import { coverHtml, dealEndFrameHtml, gameEndFrameHtml, endBarHtml, typeLabel } from '../../src/kit/overlays.js';
import { createPlayback, dealEndClosed, modalAutoMs, delayFromQuery, seedFromQuery, speedsFor } from '../../src/kit/playback.js';
import { createHooks, sessionInfo, hasStarted } from '../../src/kit/hooks.js';
import { makePhasePort, END_PHASE } from './phase-port.mjs';
import * as A from '../../src/kit/assets.js';
import * as support from '../game-support.mjs';
import { suite } from './lib.mjs';

const { check, done } = suite('ui-node');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const G = game();
const { identity } = G;
const SHELL = fs.existsSync(path.join(ROOT, 'src', 'kit', 'app.js')); // kit 2.x: the page shell exists
const BAD = /undefined|NaN|\[object/;
const SOLO = identity.maxSeats === 1; // kit 2.2
const info = (s) => console.log(`  info: ${s}`);

// ---------- the page ----------
{
  const raw = read('index.html');
  const config = fs.existsSync(path.join(ROOT, 'src', 'game-config.js')) ? read('src/game-config.js') : '';
  const starter = /\{\{[A-Z_]+\}\}/.test(config); // game-config.js still holds its tokens: init has not run
  const tokens = [...new Set(raw.match(/\{\{[A-Z_]+\}\}/g) || [])];
  // In a starter copy the page carries its tokens on purpose; the address is the config's fallback.
  const html = starter ? raw.replace(/\{\{PUBLISH_URL\}\}/g, identity.publishUrl) : raw;
  if (starter) console.log(`  info: starter copy (init has not run): index.html carries ${tokens.length} token(s) ${tokens.join(' ')}, which is expected until \`npm run init\``);
  check('index.html: no unfilled double-brace token', starter || tokens.length === 0, tokens.join(' '));
  check('index.html: LF line endings only', !raw.includes('\r'));
  check('index.html: <html lang="en-GB">', /<html lang="en-GB">/.test(raw));

  const block = read('tests/kit/fixtures/consent-block.html').replace(/\n$/, '');
  check('index.html: the consent and Google tag block is byte-identical to tests/kit/fixtures/consent-block.html', raw.includes(block),
    'the <script> block that loads the consent banner and gtag.js differs from the kit\'s copy. Restore it exactly; only the comment above it may change');
  check('index.html: the consent loader comes before the Google tag and nothing loads on localhost', raw.indexOf('cdn-cookieyes.com') > -1 && raw.indexOf('cdn-cookieyes.com') < raw.indexOf('googletagmanager.com/gtag/js') && /localhost/.test(raw));

  check('index.html: exactly one <main id="app">', (raw.match(/<main id="app"/g) || []).length === 1);
  const mainEnd = raw.indexOf('</main>');
  const tail = mainEnd < 0 ? '' : raw.slice(mainEnd + '</main>'.length);
  const want = SHELL ? 'src/kit/app.js' : 'src/ui/main.js';
  const tailRe = new RegExp(`^\\s*<div id="dialog-root"></div>\\s*<div id="live" class="sr-only" role="status" aria-live="polite"></div>\\s*<script type="module" src="${want.replace(/[./]/g, '\\$&')}"></script>\\s*</body>\\s*</html>\\s*$`);
  check(`index.html: the body ends with #dialog-root, #live and the one module script ${want}`, tailRe.test(tail), JSON.stringify(tail.slice(0, 260)));
  check('index.html: exactly one module script', (raw.match(/<script type="module"/g) || []).length === 1);
  // The page shell's markup (src/kit/overlays.js and friends, kit 2.0) is styled by kit.css, which must load first so a game's style.css can theme it.
  const needsKitCss = SHELL || fs.existsSync(path.join(ROOT, 'src', 'kit', 'overlays.js')) || fs.existsSync(path.join(ROOT, 'kit.css'));
  if (needsKitCss) {
    check('kit.css exists (the kit shell markup is styled by it)', fs.existsSync(path.join(ROOT, 'kit.css')));
    const k = raw.indexOf('<link rel="stylesheet" href="kit.css">');
    const g = raw.indexOf('<link rel="stylesheet" href="style.css">');
    check('index.html: kit.css is linked before style.css, in that order', k > -1 && g > -1 && k < g, `kit.css at ${k}, style.css at ${g}: <head> needs <link rel="stylesheet" href="kit.css"> then <link rel="stylesheet" href="style.css">`);
  }

  const meta = (re) => (re.exec(html) || [])[1];
  const canonical = meta(/<link rel="canonical" href="([^"]*)"/);
  const ogUrl = meta(/<meta property="og:url" content="([^"]*)"/);
  check('index.html: canonical equals identity.publishUrl', canonical === identity.publishUrl, `${canonical} vs ${identity.publishUrl}`);
  check('index.html: og:url equals identity.publishUrl', ogUrl === identity.publishUrl, `${ogUrl} vs ${identity.publishUrl}`);
  const need = [['canonical', canonical], ['og:url', ogUrl], ['og:image', meta(/<meta property="og:image" content="([^"]*)"/)], ['twitter:image', meta(/<meta name="twitter:image" content="([^"]*)"/)]];
  for (const [name, v] of need) check(`index.html: ${name} is an https:// address`, typeof v === 'string' && /^https:\/\/[^\s]+$/.test(v), String(v));
  check('index.html: a title, a description and a theme colour', /<title>[^<]+<\/title>/.test(raw) && /<meta name="description" content="[^"]+"/.test(raw) && /<meta name="theme-color" content="#[0-9a-fA-F]{3,8}"/.test(raw));
}

// ---------- kit.css (kit 2.0) ----------
if (fs.existsSync(path.join(ROOT, 'kit.css'))) {
  const css = read('kit.css').replace(/\/\*[\s\S]*?\*\//g, ' ');
  /** Every style rule as { sel, body }, with the rules inside @media and @container flattened. */
  const flatten = (text) => {
    const out = [];
    let i = 0;
    while (i < text.length) {
      const j = text.indexOf('{', i);
      if (j < 0) break;
      let depth = 1;
      let k = j + 1;
      while (k < text.length && depth) { if (text[k] === '{') depth++; else if (text[k] === '}') depth--; k++; }
      const sel = text.slice(i, j).trim();
      const body = text.slice(j + 1, k - 1);
      if (/^@(media|container)/.test(sel)) out.push(...flatten(body)); else out.push({ sel, body });
      i = k;
    }
    return out;
  };
  const rules = flatten(css);
  check('kit.css: parsed into rules, with a :root token block', rules.length > 50 && rules.some((r) => r.sel === ':root'));
  const NAMED = /\b(white|black|red|green|blue|gold|grey|gray|orange|yellow|purple|pink|brown|silver|navy|teal|maroon|olive|lime|aqua|fuchsia|ivory|beige|tan|cyan|magenta)\b/i;
  const colours = [];
  for (const { sel, body } of rules) {
    if (sel === ':root') continue;
    for (const decl of body.split(';')) {
      if (!decl.includes(':')) continue;
      const value = decl.slice(decl.indexOf(':') + 1);
      const bare = value.replace(/var\(--kit-[a-z0-9-]+\)/g, '');
      if (/#[0-9a-f]{3,8}\b/i.test(bare) || /\b(rgb|rgba|hsl|hsla)\(/i.test(bare) || NAMED.test(bare) || /var\(--(?!kit-)/.test(value)) colours.push(`${sel} { ${decl.trim()} }`);
    }
  }
  check('kit.css: every colour outside the :root block is a --kit-* token (no hex, rgb, hsl, named colour or game token)', colours.length === 0, colours.slice(0, 4).join(' ; '));
  // Design 10.3, "stays in style.css": the table, cards, hand, trick, log, side, the end panels, the landing content and the like are the game's.
  const STAYS = new Set(['hero', 'how', 'gallery', 'tplay', 'tplays', 'game', 'col', 'table', 'table-wrap', 'seat', 'hand', 'hand-wrap', 'card', 'cardimg', 'trick', 'log', 'side', 'end', 'ranking', 'rank', 'endbar',
    'badge', 'badge-suit', 'reck', 'pad', 'cardchip', 'avatar-chip', 'schip', 'tag', 'mark', 'summary', 'decision', 'handbox', 'legend', 'preview', 'note', 'status', 'led', 'crown', 'hint-dot', 'plus', 'total', 'tplay']);
  const stays = [];
  for (const { sel } of rules) {
    for (const part of sel.split(',').map((x) => x.trim())) {
      if (part === ':root' || part.startsWith('@')) continue;
      for (const m of part.matchAll(/\.([a-z][a-z0-9_-]*)/g)) {
        const family = m[1].split('__')[0].split('--')[0];
        if (STAYS.has(family) || /^(area-|fx-)/.test(family)) stays.push(`.${m[1]}`);
      }
    }
  }
  check('kit.css: no selector is one design 10.3 leaves in style.css (table, cards, hand, trick, log, side, end panels, landing content)', stays.length === 0, [...new Set(stays)].join(' '));
}

// ---------- package.json ----------
{
  const pkg = JSON.parse(read('package.json'));
  const s = pkg.scripts || {};
  check('package.json: "type": "module"', pkg.type === 'module');
  const exact = { dev: 'npx http-server -p 8080 -c-1', test: 'node tests/kit/run-all.mjs', 'test:engine': 'node tests/kit/run-all.mjs --engine', sweep: 'node tests/kit/qa/sweep.mjs --strict' };
  // from kit 2.0 the browser scripts are the kit's too (kit 1.x left them to the game)
  if (SHELL) Object.assign(exact, { 'test:ui': 'node tests/kit/ui-browser.mjs --require', 'test:browser': 'node tests/kit/ui-browser.mjs --require && node tests/kit/stats-browser.mjs --require', qa: 'node tests/kit/qa/qa-run.mjs' });
  for (const [k, v] of Object.entries(exact)) check(`package.json: script "${k}" is the kit's`, s[k] === v, `${k}: ${JSON.stringify(s[k])}, expected ${JSON.stringify(v)}`);
  for (const k of ['sim', ...(SHELL ? [] : ['test:ui', 'test:browser', 'qa'])]) check(`package.json: script "${k}" exists`, typeof s[k] === 'string' && s[k].length > 0);
  if (s.init !== undefined) check('package.json: "init" belongs to the starter copy only', s.init === 'node tools/init-game.mjs' && fs.existsSync(path.join(ROOT, 'tools', 'init-game.mjs')), 'a game does not carry an init script; the starter copy does');
  check('package.json: no unfilled double-brace token', !/\{\{[A-Z_]+\}\}/.test(JSON.stringify(pkg)) || /\{\{[A-Z_]+\}\}/.test(fs.existsSync(path.join(ROOT, 'src', 'game-config.js')) ? read('src/game-config.js') : ''));
}

// ---------- the game's own browser suites (support.GAME_BROWSER_SUITES) ----------
{
  const lists = support.GAME_BROWSER_SUITES || {};
  const names = Object.entries(lists).flatMap(([family, list]) => (Array.isArray(list) ? list : []).map((f) => [family, f]));
  const unknown = Object.keys(lists).filter((k) => !['ui', 'stats', 'qa'].includes(k));
  check('support.GAME_BROWSER_SUITES: only the families ui, stats and qa, each a list of file names', unknown.length === 0 && Object.values(lists).every(Array.isArray), unknown.join(', '));
  const missing = names.filter(([, f]) => !fs.existsSync(path.join(ROOT, 'tests', f))).map(([k, f]) => `${k}: tests/${f}`);
  check(`support.GAME_BROWSER_SUITES: every listed file exists (${names.length})`, missing.length === 0, missing.join(', '));
}

// ---------- the kit's rng is the engine's rng ----------
{
  const kit = path.join(ROOT, 'src', 'kit', 'rng.js');
  const eng = path.join(ROOT, 'src', 'engine', 'rng.js');
  check('src/engine/rng.js exists', fs.existsSync(eng), 'the controller derives bot seeds with src/kit/rng.js and the engine with src/engine/rng.js; they must be the same file');
  if (fs.existsSync(eng)) check('src/kit/rng.js and src/engine/rng.js are byte-identical', Buffer.compare(fs.readFileSync(kit), fs.readFileSync(eng)) === 0, 'copy src/kit/rng.js over src/engine/rng.js (never the other way): bot seeds must not drift');
}

// ---------- art ids against the manifest ----------
const manifest = JSON.parse(read('assets/manifest.json'));
{
  const list = Array.isArray(manifest) ? manifest : manifest.assets;
  check('manifest: has an assets array', Array.isArray(list));
  const ids = new Set(list.map((a) => a.id));
  const built = A.builtInIds();
  check('manifest: every art.builtIn() id is in assets/manifest.json', built.every((id) => ids.has(id)), built.filter((id) => !ids.has(id)).join(','));
  check('manifest: builtInIds() is the port\'s table', JSON.stringify(built) === JSON.stringify(Object.keys(G.art.builtIn())));
  const files = G.art.builtIn();
  check('manifest: every built-in id points at the manifest\'s file', built.every((id) => { const a = list.find((x) => x.id === id); return a && (a.status === 'missing' || a.file === files[id]); }),
    built.filter((id) => { const a = list.find((x) => x.id === id); return !(a && (a.status === 'missing' || a.file === files[id])); }).join(','));
  check('manifest: every file the manifest calls real or placeholder exists', list.filter((a) => a.status !== 'missing').every((a) => fs.existsSync(path.join(ROOT, 'assets', a.file))),
    list.filter((a) => a.status !== 'missing' && !fs.existsSync(path.join(ROOT, 'assets', a.file))).map((a) => a.file).join(','));
  check('manifest: no absolute or Windows path', list.every((a) => !/^([A-Za-z]:|[\\/])/.test(a.file) && !/\\/.test(a.file)));
  check('manifest: ids are unique', ids.size === list.length);
}

// ---------- the generic art helpers ----------
{
  A.resetAssets();
  const first = A.builtInIds()[0];
  check('assets: before any manifest the port\'s table answers', first !== undefined && A.assetUrl(first) === `assets/${G.art.builtIn()[first]}`);
  A.useManifest(manifest);
  const placeholder = (Array.isArray(manifest) ? manifest : manifest.assets).find((a) => a.status !== 'missing');
  check('assets: assetUrl resolves a manifest entry', A.assetUrl(placeholder.id) === `assets/${placeholder.file}`);
  check('assets: assetUrl refuses an unknown id', A.assetUrl('no-such-art-id') === null);
  check('assets: an unknown id gives a text chip, not a broken image', /asset-chip/.test(A.img('no-such-art-id', { label: 'Nope' })) && !/<img/.test(A.img('no-such-art-id')) && />Nope</.test(A.img('no-such-art-id', { label: 'Nope' })));
  check('assets: a manifest entry with art is an <img> with its id and size', (() => {
    A.useManifest({ assets: [{ id: 'x-art', file: 'x/x-art.webp', width: 300, height: 429 }] });
    const h = A.img('x-art', { alt: 'An X', cls: 'big', w: 300, h: 429 });
    return /<img class="big" src="assets\/x\/x-art\.webp" alt="An X" data-asset="x-art" data-label="An X" width="300" height="429"/.test(h);
  })());
  check('assets: an entry marked status "missing" is a chip and never a request', (() => {
    A.useManifest({ assets: [{ id: 'gone', file: 'gone.png', status: 'missing' }] });
    return A.assetUrl('gone') === null && /asset-chip/.test(A.img('gone', { label: 'Gone' })) && !/<img/.test(A.img('gone'));
  })());
  check('assets: the fallback option replaces the plain chip', A.img('no-such-art-id', { fallback: '<b>face</b>' }) === '<b>face</b>');
  check('assets: chip text and attributes are escaped', (() => { const c = A.chip('<i>"x"</i> & \'y\''); return !/<i>/.test(c) && /&lt;i&gt;&quot;x&quot;&lt;\/i&gt; &amp; &#39;y&#39;/.test(c); })());
  check('assets: esc escapes all five characters and takes numbers', A.esc('&<>"\'') === '&amp;&lt;&gt;&quot;&#39;' && A.esc(7) === '7');
  check('assets: no raw values in a chip or an image tag', !BAD.test(A.img('no-such-art-id')) && !BAD.test(A.chip('x')));
  A.resetAssets();

  // loadManifest with a stand-in fetch: merges, honours status "missing", never throws, answers false on any failure.
  const realFetch = globalThis.fetch;
  try {
    const answer = (body, ok = true) => async () => ({ ok, json: async () => body });
    globalThis.fetch = answer({ assets: [{ id: first, file: 'moved.png' }, { id: 'new-art', file: 'new.png' }] });
    check('assets: loadManifest answers true and merges into the built-in table', (await A.loadManifest()) === true && A.assetUrl(first) === 'assets/moved.png' && A.assetUrl('new-art') === 'assets/new.png');
    A.resetAssets();
    globalThis.fetch = answer([{ id: first, file: 'a.png', status: 'missing' }]);
    check('assets: loadManifest takes a bare array and drops an entry marked missing', (await A.loadManifest()) === true && A.assetUrl(first) === null);
    A.resetAssets();
    globalThis.fetch = answer({}, false);
    check('assets: loadManifest answers false on a 404 and keeps the built-in table', (await A.loadManifest()) === false && A.assetUrl(first) !== null);
    globalThis.fetch = async () => { throw new Error('offline'); };
    check('assets: loadManifest never throws when the network is down', (await A.loadManifest()) === false);
    globalThis.fetch = answer({ assets: 'nope' });
    check('assets: loadManifest answers false on a malformed manifest', (await A.loadManifest()) === false);
    // a server that never answers: like the real fetch, the stand-in rejects when its signal aborts
    globalThis.fetch = (_url, opts) => new Promise((_resolve, reject) => { if (opts && opts.signal) opts.signal.addEventListener('abort', () => reject(new Error('aborted'))); });
    check('assets: loadManifest gives up after its timeout', (await A.loadManifest(30)) === false);
  } finally {
    globalThis.fetch = realFetch;
    A.resetAssets();
  }

  // installImageFallback with a stand-in document.
  {
    const listeners = [];
    const doc = {
      addEventListener: (type, fn, capture) => listeners.push({ type, fn, capture }),
      createElement: (tag) => ({ tag, attrs: {}, className: '', textContent: '', setAttribute(k, v) { this.attrs[k] = v; } }),
    };
    A.installImageFallback(doc);
    const l = listeners[0];
    check('assets: installImageFallback adds one capture listener for error', listeners.length === 1 && l.type === 'error' && l.capture === true);
    let replaced = null;
    const el = { tagName: 'IMG', className: 'cardimg big', dataset: { asset: 'x', label: 'Ex' }, replaceWith(n) { replaced = n; } };
    l.fn({ target: el });
    check('assets: a failed <img data-asset> becomes its text chip', replaced && replaced.className === 'asset-chip cardimg big' && replaced.textContent === 'Ex' && replaced.attrs.role === 'img' && replaced.attrs['aria-label'] === 'Ex');
    let touched = false;
    l.fn({ target: { tagName: 'IMG', dataset: {}, replaceWith() { touched = true; } } });
    l.fn({ target: { tagName: 'DIV', dataset: { asset: 'x' }, replaceWith() { touched = true; } } });
    l.fn({ target: null });
    check('assets: other elements and errors are left alone', !touched);
  }
}

// ---------- the port the kit reads is the one the page uses ----------
{
  useGame(null);
  check('adapter: art.builtIn is a function (a value from src/ui/ would sit in an import cycle)', typeof G.art.builtIn === 'function');
}

// ---------- no old title in the page or the UI sources ----------
{
  const words = ((support.SWEEP && support.SWEEP.oldTitles) || []).map((w) => new RegExp(w, 'i'));
  const files = ['index.html', 'style.css', 'assets/manifest.json'];
  const walk = (dir) => (fs.existsSync(path.join(ROOT, dir)) ? fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`])) : []);
  files.push(...walk('src/ui').filter((f) => f.endsWith('.js')), ...walk('src/game').filter((f) => f.endsWith('.js')), ...walk('rules').filter((f) => f.endsWith('.md')));
  // A line the game's SWEEP.allowLines lets name an old title (rule 'old-title' or '*') is left out, as the publication sweep does.
  const allowed = ((support.SWEEP && support.SWEEP.allowLines) || []).filter((a) => a.rule === 'old-title' || a.rule === '*').map((a) => (a.pattern instanceof RegExp ? a.pattern : new RegExp(a.pattern)));
  const hits = [];
  for (const f of files) {
    if (!fs.existsSync(path.join(ROOT, f))) continue;
    const lines = read(f).split(/\r?\n/).filter((line) => !allowed.some((re) => re.test(line)));
    for (const re of words) if (lines.some((line) => re.test(line))) hits.push(`${f}: /${re.source}/`);
  }
  console.log(`  info: ${words.length} old title(s) in support.SWEEP.oldTitles scanned over ${files.length} page and UI files`);
  check('no old title or retired word in the page, the UI sources, the manifest or the rules text', hits.length === 0, hits.join('; '));
}

// =====================================================================================================
// Part B: the page shell
// =====================================================================================================
const realPort = await import('../../src/game/port.js');
/** A port-like object: the real port with some fields replaced, group by group (tests only; see adapter.useGame). */
function portWith(patch = {}) {
  const out = {};
  for (const g of GROUP_NAMES) if (realPort[g] !== undefined) out[g] = realPort[g];
  for (const [g, fields] of Object.entries(patch)) out[g] = { ...(out[g] || {}), ...fields };
  return out;
}
const withPort = (patch, fn) => { useGame(portWith(patch)); try { return fn(game()); } finally { useGame(null); } };
/**
 * The game's port with everything the game writes into the setup page and the end frames blanked, so a check of the kit's own
 * words and attributes never reads a game's (its How to play, score pad, names for things or field markup). `patch` goes on top.
 */
const kitOnly = (patch = {}) => ({
  identity: { name: 'Probe', tagline: 'Probe', footer: 'Probe', defaultNames: [], rulebookUrl: '', ...patch.identity },
  engine: { VARIANTS: [], ...patch.engine },
  setup: { heroHtml: () => '', subLine: 'Probe', strip: [], howToPlayHtml: () => '', extraSectionsHtml: undefined, seatFieldsHtml: undefined, extraFieldsHtml: undefined, readExtras: undefined, syncExtras: undefined, ...patch.setup },
  ui: { avatarHtml: undefined, typeLabel: undefined, rulesText: undefined, scorePadHtml: undefined, rankTotalHtml: () => '', tiebreakText: () => '', gameEndText: undefined, ...patch.ui },
});
const UI0 = () => ({ selected: null, preview: null, note: '', panels: {}, frame: null, modal: null, endClosed: false });
const levels = G.bots.botLevels();
const botLevel = levels.some((l) => l.id === 'easy') ? 'easy' : levels.find((l) => l.offered).id;
const minN = Math.min(...identity.playerCounts);
const maxN = Math.max(...identity.playerCounts);
// kit 2.1.1: the count of the checks that want "a few seats": 3 when the game offers it (so a 3+ seat game is tested exactly as before); a game
// whose largest count is 2 (a duel) gets its largest, because a seat count the game does not offer cannot be played.
const trioN = Math.min(Math.max(minN, 3), maxN);
const readN = identity.playerCounts.includes(3) ? 3 : maxN;
const short = (s) => (s.length > 160 ? `${s.slice(0, 160)}...` : s);
const strOf = (v) => (typeof v === 'function' ? v() : v);
/** A card id as a whole token in markup: not part of a longer id or a file name. */
const hasId = (html, id) => new RegExp(`(?<![\\w-])${String(id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`).test(html);
const seatsFor = (n, humans) => Array.from({ length: n }, (_, i) => ({ type: humans.includes(i) ? 'human' : botLevel, name: humans.includes(i) ? `H${i + 1}` : '' }));

/** A stand-in for the setup form: elements by name, the checked player radio, and the summary and note elements. */
function fakeForm(values = {}, players = 4) {
  const elements = { autoPlayForced: { checked: !!values.auto } };
  for (const [k, v] of Object.entries(values)) if (k !== 'auto') elements[k] = { value: v };
  const summary = { textContent: '' };
  const note = { textContent: '', hidden: true };
  return {
    elements, summary, note,
    querySelector: (sel) => (sel === 'input[name="players"]:checked' ? { value: String(players) } : sel === '#rules-summary' ? summary : sel === '#rules-note' ? note : null),
    querySelectorAll: () => [],
    closest: () => null,
  };
}

/**
 * Plays one game through the kit controller as the page does: bots step, a human picks a random legal action, a
 * cover is confirmed, a resting deal end is continued (phase mode) and a deal end is closed (modal mode: the page
 * calls dealEndClosed when the modal is dismissed, GF14). `on(kind, ctl)` is called at each 'turn', 'cover' and
 * 'deal-end'; `onEvents(ctl)` after every batch of events; `onStart(ctl)` once, before the first action.
 */
function playGame({ seats, seed, rules = {}, on = () => {}, onEvents = () => {}, onStart = () => {}, limit = 6000 }) {
  const ctl = createController({ seats, seed, rules });
  const D = game().deal;
  const modalMode = game().dealEndMode === 'modal';
  const rng = makeRng(`ui-node-${seed}`);
  let last = ctl.lastEvents;
  let closed = false; // modal mode: a deal end has happened and its modal is still to be dismissed
  ctl.subscribe(() => {
    if (ctl.lastEvents === last) return;
    last = ctl.lastEvents;
    if (modalMode && !ctl.isFinished() && ctl.lastEvents.some((e) => e.type === D.events.end)) closed = true;
    onEvents(ctl);
  });
  onStart(ctl);
  for (let k = 0; k < limit && !ctl.isFinished(); k++) {
    if (closed) { closed = false; on('deal-end', ctl); dealEndClosed(ctl); continue; }
    if (ctl.isBotTurn()) { ctl.stepBot(); continue; }
    if (!ctl.isHumanTurn()) break;
    if (ctl.isDealEnd()) { on('deal-end', ctl); dealEndClosed(ctl); ctl.play({ ...D.continueAction }); continue; }
    if (ctl.needsHandoff()) { on('cover', ctl); ctl.reveal(ctl.toAct()); continue; }
    on('turn', ctl);
    ctl.play(rngPick(rng, ctl.legalActions()));
  }
  return ctl;
}

// ---------- B1. the setup page ----------
{
  const setup0 = L.defaultSetup();
  const html = L.landingHtml(levels, setup0, '');
  const navOf = (h) => (h.match(/<nav class="topnav"[\s\S]*?<\/nav>/) || [''])[0];
  check('landing: one radio per identity.playerCounts entry, and no other', identity.playerCounts.every((n) => html.includes(`name="players" value="${n}"`)) && (html.match(/name="players"/g) || []).length === identity.playerCounts.length);
  check('landing: identity.maxSeats seat forms', (html.match(/class="seatform"/g) || []).length === identity.maxSeats);
  const V = G.engine.VARIANTS;
  if (V.length) {
    check('landing: the Playtest panel has one row per VARIANTS row, each with its select and value labels', (html.match(/class="rule"/g) || []).length === V.length
      && V.every((v) => html.includes(`name="rule-${v.name}"`) && v.values.every((x) => html.includes(A.esc(v.valueLabels[x])))));
    check('landing: each Playtest row marks its standard value and shows its description, and the panel has a reset', V.every((v) => html.includes(`${A.esc(v.valueLabels[v.default])} (standard)`) && html.includes(A.esc(v.description))) && /data-action="reset-rules"/.test(html));
  } else {
    check('landing: no Playtest panel when the game has no switches', !html.includes('id="rules-panel"'));
  }
  check('landing: a game with no switches gets no panel and no note (VARIANTS emptied)', withPort({ engine: { VARIANTS: [] } }, () => !/id="rules-panel"|id="rules-note"|class="rule"/.test(L.landingHtml(levels, L.defaultSetup(), ''))));
  check('landing: "Play forced cards for me" is there and off', /Play forced cards for me/.test(html) && !/id="autoPlayForced" checked/.test(html) && setup0.autoPlayForced === false);
  check('landing: #how-body holds setup.howToPlayHtml(DEFAULT_RULES)', html.includes(`<div id="how-body" data-code="std">${G.setup.howToPlayHtml({ ...G.engine.DEFAULT_RULES })}</div>`));
  check('landing: the top nav has How to play and Stats, and the rule-book link exactly when identity.rulebookUrl is set',
    /data-action="open-rules"/.test(navOf(html)) && /data-action="open-stats"/.test(navOf(html)) && /data-action="rulebook"/.test(navOf(html)) === !!identity.rulebookUrl
    && withPort({ identity: { rulebookUrl: '' } }, () => !/data-action="rulebook"/.test(navOf(L.landingHtml(levels, L.defaultSetup(), ''))))
    && withPort({ identity: { rulebookUrl: 'rules/x.pdf' } }, () => /href="rules\/x\.pdf"[^>]*data-action="rulebook"/.test(navOf(L.landingHtml(levels, L.defaultSetup(), '')))));
  check('landing: the hook is identity.tagline and the sub-line is setup.subLine', html.includes(`<p class="hero__hook">${A.esc(identity.tagline)}</p>`) && html.includes(`<p class="hero__sub">${A.esc(strOf(G.setup.subLine))}</p>`));
  const strip = strOf(G.setup.strip);
  const ul = (html.match(/<ul class="stats"[\s\S]*?<\/ul>/) || [''])[0];
  check('landing: the at-a-glance strip has one item per setup.strip entry', (ul.match(/<li>/g) || []).length === strip.length && strip.every((x) => ul.includes(`<b>${A.esc(x.value)}</b><span>${A.esc(x.label)}</span>`)));
  check('landing: no undefined, NaN or [object] and no raw address', !BAD.test(html) && !/@/.test(html), short((html.match(/.{40}(undefined|NaN|\[object|@).{20}/) || [''])[0]));
  check('landing: Start game and Watch the bots sit in .setup__buttons', /<div class="setup__buttons">\s*<button type="submit"[^>]*id="start"[\s\S]*?id="watch" data-action="watch"/.test(html));
  if (typeof G.setup.extraSectionsHtml === 'function') check('landing: setup.extraSectionsHtml() comes after How to play', html.indexOf(G.setup.extraSectionsHtml()) > html.indexOf('id="how-body"'));
  const opts = L.seatTypeOptions(levels, 'human');
  const offeredIds = levels.filter((l) => l.offered !== false).map((l) => l.id);
  check('seat menu: Human, then the offered levels; no level that is not offered (simulator bots)', /value="human"/.test(opts) && offeredIds.every((id) => opts.includes(`value="${id}"`))
    && levels.filter((l) => l.offered === false).every((l) => !opts.includes(`value="${l.id}"`)), short(opts));
  check('seat menu: a level the registry does not offer is shown disabled', /value="hard" disabled/.test(L.seatTypeOptions(levels.filter((l) => l.id !== 'hard'), 'easy')));
  if (SOLO) info('one seat: there is no seat legend, so no avatar in one');
  else if (typeof G.ui.avatarHtml === 'function') check('landing: each seat legend carries ui.avatarHtml(seat, "seatform__avatar")', html.includes(`<legend>${G.ui.avatarHtml(0, 'seatform__avatar')}Seat 1</legend>`));
  check('landing: with identity.defaultNames the seats are pre-filled and the names are the placeholders', withPort({ identity: { defaultNames: ['Zia', 'Quin', 'Rae', 'Tov', 'Uma', 'Vic'] } }, () => {
    const h = L.landingHtml(levels, L.defaultSetup(), '');
    return /name="name0"[^>]*value="Zia" placeholder="Zia"/.test(h) && (SOLO || /name="name1"[^>]*value="Quin" placeholder="Quin"/.test(h)) && !/\(optional\)/.test(h);
  }));
  check('landing: without default names the boxes are empty, optional, and say You / Seat n', withPort({ identity: { defaultNames: [] } }, () => {
    const h = L.landingHtml(levels, L.defaultSetup(), '');
    return /name="name0"[^>]*value="" placeholder="You"/.test(h) && (SOLO || /name="name1"[^>]*value="" placeholder="Seat 2"/.test(h)) && /\(optional\)/.test(h);
  }));
  check('landing: the default setup is 4 players when offered (else the most), seat 1 human, the rest Easy, standard rules',
    setup0.players === (identity.playerCounts.includes(4) ? 4 : maxN) && setup0.seats.length === identity.maxSeats && setup0.seats[0].type === 'human' && setup0.seats.slice(1).every((s) => s.type === 'easy') && JSON.stringify(setup0.rules) === JSON.stringify(G.engine.DEFAULT_RULES));
  check('landing: a game with one player count shows it as plain text (players--fixed, the radio kept checked but out of the tab order); several counts keep the segmented control',
    withPort({ identity: { playerCounts: [maxN], maxSeats: maxN } }, () => { const h = L.landingHtml(levels, L.defaultSetup(), ''); return /class="players players--fixed"/.test(h) && new RegExp(`name="players" value="${maxN}" checked tabindex="-1"`).test(h); })
    && withPort({ identity: { playerCounts: [2, 3], maxSeats: 3 } }, () => { const h = L.landingHtml(levels, L.defaultSetup(), ''); return /class="players"/.test(h) && !h.includes('players--fixed') && !h.includes('tabindex="-1"'); }));
  // kit 2.2: the setup page of a one-seat game, on this game's port narrowed to one seat (the same checks for a game that is one
  // already), with everything the game writes into the page left out
  const ONE = { playerCounts: [1], maxSeats: 1 };
  withPort(kitOnly({ identity: ONE }), () => {
    const last = { ...L.defaultSetup(), seats: [{ type: 'easy', name: '' }] }; // the last game was watched
    const h = L.landingHtml(levels, last, '');
    check('one seat: the player count is in the form and not on the page', /<fieldset class="players players--fixed" hidden>/.test(h) && /name="players" value="1" checked/.test(h));
    check('one seat: no seat legend; the Player select and the name box are in the form and hidden', !/Seat 1<\/legend>/.test(h) && /<label class="field" hidden><span>Player<\/span><select name="type0">/.test(h) && /<label class="field" hidden><span>Name[\s\S]*?name="name0"/.test(h));
    check('one seat: with no seat fields of the game\'s own the seat box is hidden', h.includes('<div class="setup__seats" hidden>'));
    check('one seat: the Player select is the player\'s again after a watched game', /<option value="human" selected>/.test(h));
    check('one seat: no pass-and-play hint, and the watch button suits one player', !/class="hint"|pass the device|Watch the bots/i.test(h) && /data-action="watch" title="A bot plays a whole game while you watch">Watch the bot<\/button>/.test(h));
    check('one seat: the default setup is one player, and an empty form reads as one', L.defaultSetup().players === 1 && L.readSetup({ elements: {}, querySelector: () => null }).players === 1);
  });
  check('one seat: a game with seat fields of its own keeps the seat box on the page', withPort(kitOnly({ identity: ONE, setup: { seatFieldsHtml: () => '<i id="probe-seat"></i>', readExtras: () => ({}) } }), () => {
    const h = L.landingHtml(levels, L.defaultSetup(), '');
    return h.includes('<div class="setup__seats">') && h.includes('<i id="probe-seat"></i>');
  }));
  if (!SOLO) check('more than one seat: the setup page hides nothing of the count or the seats, and keeps the hint and "Watch the bots"', withPort(kitOnly(), () => {
    const h = L.landingHtml(levels, L.defaultSetup(), '');
    return !/ hidden>(<legend>Players|<span>Player|<span>Name)|class="setup__seats" hidden|<fieldset class="players[^>]* hidden>/.test(h) && /<p class="hint">Set every seat/.test(h) && />Watch the bots<\/button>/.test(h);
  }));
  check('landing: the form message is shown escaped', L.landingHtml(levels, setup0, 'Too <many> seats').includes('<p class="form-msg" role="alert">Too &lt;many&gt; seats</p>'));
}

// ---------- B2. the setup helpers ----------
{
  const V = G.engine.VARIANTS;
  const vals = { type0: 'human', name0: '  Harbour  ', type1: 'medium', name1: '', auto: true };
  if (V[0]) vals[`rule-${V[0].name}`] = V[0].values.find((x) => x !== V[0].default);
  const s = L.readSetup(fakeForm(vals, readN));
  check('readSetup: players, seat types (a missing one human for seat 1, else Easy), trimmed names, rules, the forced-card box',
    s.players === readN && s.seats.length === identity.maxSeats && s.seats[0].type === 'human' && s.seats[0].name === 'Harbour' && (SOLO || s.seats[1].type === 'medium') && (identity.maxSeats < 3 || s.seats[2].type === 'easy')
    && s.autoPlayForced === true && V.every((v, i) => s.rules[v.name] === (i === 0 ? vals[`rule-${v.name}`] : v.default)), JSON.stringify(s));
  if (identity.maxSeats < 3) console.log(`  info: readSetup: the third-seat clause (a missing seat type reads as Easy) is skipped: the game has ${identity.maxSeats} seats at most`);
  check(`readSetup: an empty form reads as ${SOLO ? 1 : 4} players, seat 1 human, standard rules, and never throws`, (() => { const e = L.readSetup({ elements: {}, querySelector: () => null }); return e.players === (SOLO ? 1 : 4) && e.seats[0].type === 'human' && V.every((v) => e.rules[v.name] === v.default); })());
  check('uniqueNames: case-insensitive, empty names kept empty', JSON.stringify(L.uniqueNames(['Harbour', 'harbour', '', 'Lantern', 'HARBOUR'])) === '["Harbour","harbour 2","","Lantern","HARBOUR 3"]');
  check('safeCode: the standard setup is std; a setup the engine refuses is std, never a throw', L.safeCode(L.defaultSetup()) === 'std' && withPort({ engine: { rulesCode: () => { throw new Error('x'); } } }, () => L.safeCode(L.defaultSetup()) === 'std'));
  if (V[0]) check('safeCode: a switch changes the code', L.safeCode({ players: 4, rules: { ...G.engine.DEFAULT_RULES, [V[0].name]: V[0].values.find((x) => x !== V[0].default) } }) !== 'std');
  check('humanCount: over the seats in play only', L.humanCount({ players: 3, seats: [{ type: 'human' }, { type: 'easy' }, { type: 'human' }, { type: 'human' }] }) === 2);
  const w = L.watchBots(L.defaultSetup(), levels);
  const med = levels.some((l) => l.id === 'medium' && l.offered !== false);
  check('watchBots: every seat becomes Medium when it is offered, else Easy; players and rules kept', w.seats.every((x) => x.type === (med ? 'medium' : 'easy')) && w.players === L.defaultSetup().players
    && L.watchBots(L.defaultSetup(), levels.filter((l) => l.id !== 'medium')).seats.every((x) => x.type === 'easy'));
  if (V[0]) {
    const other = V[0].values.find((x) => x !== V[0].default);
    const code = L.safeCode({ players: 4, rules: { ...G.engine.DEFAULT_RULES, [V[0].name]: other } });
    const f = fakeForm({ [`rule-${V[0].name}`]: other }, 4);
    withPort({ ui: { rulesText: undefined } }, () => L.syncSetupForm(f));
    check('syncSetupForm: without ui.rulesText the summary and note name the rules code', f.summary.textContent === `non-standard: ${code}` && !f.note.hidden && f.note.textContent.startsWith(`Non-standard rules are on (${code}).`), `${f.summary.textContent} | ${f.note.textContent}`);
    const f2 = fakeForm({ [`rule-${V[0].name}`]: other }, 4);
    withPort({ ui: { rulesText: () => 'the rules in words.' } }, () => L.syncSetupForm(f2));
    check('syncSetupForm: with ui.rulesText they say the rules in words', f2.summary.textContent === 'non-standard: the rules in words' && f2.note.textContent.startsWith('Playtest rules are on (the rules in words).'), `${f2.summary.textContent} | ${f2.note.textContent}`);
  }
  const f3 = fakeForm({}, 4);
  L.syncSetupForm(f3);
  check('syncSetupForm: the standard rules hide the note', f3.summary.textContent === 'standard' && f3.note.hidden && f3.note.textContent === '');
}

// ---------- B3 and B4. pass-and-play and hidden information ----------
if (SOLO) info('one seat: nobody to hide a hand from at the table, so the pass-and-play, cover and GF14 checks are skipped');
if (!SOLO) {
  const duo = createController({ seats: seatsFor(trioN, [0, 1]), seed: 21 });
  duo.runBots();
  const vmCover = makeVm({ ctl: duo, ui: UI0(), board: G.ui.boardFromState(duo.state, duo.humanSeats), log: [] });
  check('pass-and-play: with two humans no hand is in the view-model until its owner confirms', duo.needsHandoff() && vmCover.hand === null && vmCover.shown === null && vmCover.reasons.size === 0);
  duo.reveal(duo.toAct());
  const vmShown = makeVm({ ctl: duo, ui: UI0(), board: G.ui.boardFromState(duo.state, duo.humanSeats), log: [] });
  check('pass-and-play: after the cover is confirmed that human\'s hand is shown', vmShown.hand !== null && vmShown.shown === duo.toAct() && vmShown.myTurn);
  const replay = makeVm({ ctl: duo, ui: { ...UI0(), frame: { board: G.ui.boardFromState(duo.state, duo.humanSeats) } }, board: G.ui.boardFromState(duo.state, duo.humanSeats), log: [] });
  check('pass-and-play: while a replay frame is on screen no hand is shown', replay.hand === null && replay.myTurn === false);
  const modalVm = makeVm({ ctl: duo, ui: { ...UI0(), modal: { event: {} } }, board: G.ui.boardFromState(duo.state, duo.humanSeats), log: [] });
  check('pass-and-play: while a deal-end modal is up no hand is shown', modalVm.hand === null && modalVm.myTurn === false);

}
{
  const lone = createController({ seats: seatsFor(trioN, [0]), seed: 21 });
  lone.runBots();
  const vmLone = makeVm({ ctl: lone, ui: UI0(), board: G.ui.boardFromState(lone.state, lone.humanSeats), log: [] });
  check('view-model: a lone human always has their hand on show (support.handSize cards), with a reason or a hint on every card when it is their turn', vmLone.hand !== null && vmLone.hand.length === support.handSize(trioN) && (!vmLone.myTurn || vmLone.hand.every((c) => vmLone.reasons.has(c))));

  let decisions = 0; const leaks = []; let coverBad = ''; let covers = 0; let afterDealEnd = 0; let afterDealEndBare = 0;
  const games = SOLO ? 12 : 6; // one seat: a game holds fewer decisions
  for (let g = 0; g < games; g++) {
    const n = Math.max(SOLO ? 1 : 2, identity.playerCounts[g % identity.playerCounts.length]);
    let pending = false;
    playGame({
      seats: seatsFor(n, SOLO ? [0] : [0, 1]), seed: 300 + g,
      rules: g % 2 && support.SWITCH ? { [support.SWITCH.name]: support.SWITCH.value } : {},
      on: (kind, ctl) => {
        if (kind === 'deal-end') { pending = true; return; }
        if (pending) { pending = false; if (kind === 'cover') afterDealEnd++; else afterDealEndBare++; }
        if (kind === 'cover') {
          covers++;
          const html = coverHtml({ names: ctl.names }, ctl.toAct());
          const bad = support.hiddenCards(ctl.state, -1).filter((id) => hasId(html, id));
          if ((bad.length || !html.includes(`Pass to ${A.esc(ctl.names[ctl.toAct()])}`)) && !coverBad) coverBad = `seat ${ctl.toAct()}: ${bad.join(',') || 'no name'}`;
          return;
        }
        decisions++;
        const vm = makeVm({ ctl, ui: UI0(), board: G.ui.boardFromState(ctl.state, ctl.humanSeats), log: ctl.log.map((l) => ({ text: l.text, kind: 'info' })) });
        const hidden = support.hiddenCards(ctl.state, vm.shown === null ? -1 : vm.shown);
        for (const [region, html] of [['tableHtml', G.ui.tableHtml(vm)], ['handBoxHtml', G.ui.handBoxHtml(vm)], ['sideHtml', G.ui.sideHtml(vm)]]) {
          const bad = hidden.filter((id) => hasId(html, id));
          if (bad.length && leaks.length < 3) leaks.push(`${region} at seat ${vm.shown}: ${bad.slice(0, 4).join(',')}`);
        }
        if (support.VM_IS_PUBLIC) {
          const text = JSON.stringify({ ...vm, reasons: [...vm.reasons], hints: [...vm.hints] });
          const bad = hidden.filter((id) => hasId(text, id));
          if (bad.length && leaks.length < 3) leaks.push(`view-model at seat ${vm.shown}: ${bad.slice(0, 4).join(',')}`);
        }
      },
    });
  }
  check(`hidden information: ${SOLO ? `${games} one-player` : 'six two-human'} games, every decision: no hidden card in ui.tableHtml, ui.handBoxHtml or ui.sideHtml${support.VM_IS_PUBLIC ? ', nor in the view-model' : ''}`, decisions > 50 && leaks.length === 0, `${decisions} decisions; ${leaks.join(' | ')}`);
  if (!SOLO) check('pass-and-play: every cover names its player and holds no card id', covers > 10 && !coverBad, `${covers} covers; ${coverBad}`);
  if (!SOLO) check('GF14: after a deal end with two humans seated the next human to act always gets a cover', afterDealEnd >= 3 && afterDealEndBare === 0, `${afterDealEnd} covers after a deal end, ${afterDealEndBare} bare hands`);
}

// ---------- B5. the markup contract ----------
{
  let turns = 0; const fails = [];
  const fail = (region, sel, why) => { if (fails.length < 4) fails.push(`${region}: ${sel} ${why}`); };
  for (let g = 0; g < 6 && turns < 60; g++) {
    playGame({
      seats: seatsFor(identity.playerCounts[g % identity.playerCounts.length], [0]), seed: 400 + g,
      on: (kind, ctl) => {
        if (kind !== 'turn' || turns >= 60) return;
        const vm = makeVm({ ctl, ui: UI0(), board: G.ui.boardFromState(ctl.state, ctl.humanSeats), log: [] });
        if (!vm.myTurn || !G.engine.CARD_PHASES.includes(ctl.state.phase)) return;
        turns++;
        const box = G.ui.handBoxHtml(vm);
        if (!/id="preview"/.test(box)) fail('ui.handBoxHtml', '#preview', 'is missing (the kit writes the hint line into it)');
        if (!/id="note"/.test(box)) fail('ui.handBoxHtml', '#note', 'is missing (the kit\'s refusals and the tests read it)');
        const handAt = box.search(/class="hand(?:\s[^"]*)?"/);
        if (handAt < 0) fail('ui.handBoxHtml', '.hand', 'is missing (the element that holds the card buttons)');
        const buttons = [...box.matchAll(/<button\b[^>]*>/g)].map((m) => ({ tag: m[0], at: m.index })).filter((b) => /data-action="play"/.test(b.tag));
        const cardsOf = buttons.map((b) => (/data-card="([^"]*)"/.exec(b.tag) || [])[1]);
        for (const c of vm.hand) {
          const k = cardsOf.filter((x) => x === c).length;
          if (k !== 1) { fail('ui.handBoxHtml', `.hand .card[data-card="${c}"][data-action="play"]`, `appears ${k} times (one button per card in vm.hand)`); continue; }
          const b = buttons[cardsOf.indexOf(c)];
          const cls = ((/class="([^"]*)"/.exec(b.tag) || [])[1] || '').split(/\s+/);
          const legal = vm.reasons.get(c) === null;
          if (!cls.includes('card')) fail('ui.handBoxHtml', `[data-card="${c}"]`, 'has no class "card"');
          if (cls.includes('is-legal') !== legal) fail('ui.handBoxHtml', `.card.is-legal[data-card="${c}"]`, `is ${legal ? 'missing on a legal card' : 'on a card with a block reason'}`);
          if (cls.includes('is-blocked') === legal) fail('ui.handBoxHtml', `.card.is-blocked[data-card="${c}"]`, `is ${legal ? 'on a legal card' : 'missing on a card with a block reason'}`);
          if (handAt >= 0 && b.at < handAt) fail('ui.handBoxHtml', `[data-card="${c}"]`, 'is not inside .hand');
        }
        if (buttons.length !== vm.hand.length) fail('ui.handBoxHtml', '.hand .card[data-action="play"]', `count ${buttons.length} but vm.hand has ${vm.hand.length}`);
        if (!/class="(?:[^"]*\s)?area-centre(?:\s[^"]*)?"/.test(G.ui.tableHtml(vm))) fail('ui.tableHtml', '.area-centre', 'is missing (a click on it skips a playback pause)');
        if (!vm.hand.every((c) => vm.reasons.has(c))) fail('view-model', 'reasons', 'misses a card of the hand');
      },
    });
  }
  check('markup contract: #preview and #note in ui.handBoxHtml; one .hand .card[data-card][data-action=play] per card, .is-legal exactly on the cards with no block reason, .is-blocked on the rest; .area-centre in ui.tableHtml',
    turns >= 30 && fails.length === 0, `${turns} turns; ${fails.join(' | ')}`);
}

// ---------- B6. the board walk ----------
{
  let actions = 0; let drift = 0; let first = '';
  const walk = SOLO ? 400 : 200; // one seat: half as many decisions a game, so twice the games
  for (let g = 0; g < walk; g++) {
    const n = identity.playerCounts[g % identity.playerCounts.length];
    const humans = g % 3 === 2 ? [] : (g % 3 === 1 && n >= 2 ? [0, 1] : [0]);
    let board = null;
    playGame({
      seats: seatsFor(n, humans), seed: 1000 + g, rules: g % 2 && support.SWITCH ? { [support.SWITCH.name]: support.SWITCH.value } : {},
      onStart: (ctl) => { board = G.ui.boardFromState(ctl.state, ctl.humanSeats); },
      onEvents: (ctl) => {
        const frames = G.ui.buildFrames(board, ctl.lastEvents, ctl) || [];
        actions++;
        if (frames.length) board = frames[frames.length - 1].board;
        const live = G.ui.boardFromState(ctl.state, ctl.humanSeats);
        if (!support.sameBoard(board, live)) { drift++; if (!first) first = `game ${g} (${n}p, seed ${1000 + g}) after '${ctl.lastEvents.map((e) => e.type).join(',')}'`; board = live; }
      },
    });
  }
  check(`board walk: after every action of ${walk} seeded games the last frame\'s board equals ui.boardFromState(state) (support.sameBoard)`, drift === 0 && actions > 2000, `${actions} actions, ${drift} drifts; first: ${first}`);
}

// ---------- B7. GF3: the hint is worked out on an all-manual copy ----------
{
  const seen = [];
  const out = withPort({ ui: { previewCard: (sim, card) => { seen.push(sim); return realPort.ui.previewCard(sim, card); } } }, () => {
    const ctl = createController({ seats: seatsFor(maxN, [0]), seed: 77 });
    for (let k = 0; k < 200 && !ctl.isFinished(); k++) {
      ctl.runBots();
      if (ctl.isHumanTurn() && G.engine.CARD_PHASES.includes(ctl.state.phase)) {
        const before = JSON.stringify(ctl.state);
        seen.length = 0;
        const vm = makeVm({ ctl, ui: UI0(), board: G.ui.boardFromState(ctl.state, ctl.humanSeats), log: [] });
        const all = Array.from({ length: ctl.seats.length }, (_, s) => s);
        return {
          calls: seen.length, legal: [...vm.reasons.values()].filter((r) => r === null).length,
          live: seen.filter((s) => s === ctl.state).length, notManual: seen.filter((s) => JSON.stringify(s.manualSeats) !== JSON.stringify(all)).length,
          untouched: JSON.stringify(ctl.state) === before,
        };
      }
      if (ctl.isHumanTurn()) ctl.play(ctl.legalActions()[0]);
    }
    return null;
  });
  check('GF3: ui.previewCard is called once per legal card, never with the live state, always with a copy in which every seat is manual, and the live state is untouched',
    !!out && out.calls === out.legal && out.calls > 0 && out.live === 0 && out.notManual === 0 && out.untouched, JSON.stringify(out));
  const ctl = createController({ seats: seatsFor(maxN, [0]), seed: 78, autoPlayForced: false });
  const sim = previewState(ctl.state);
  check('GF3: previewState is a separate copy with every seat manual; the live state keeps its own manual seats', sim !== ctl.state && sim.manualSeats.length === ctl.seats.length
    && JSON.stringify(ctl.state.manualSeats) === '[0]' && JSON.stringify({ ...sim, manualSeats: null }) === JSON.stringify({ ...ctl.state, manualSeats: null }));
  check('GF3: previewOnClone answers through the game\'s ui.previewCard on that copy', (() => {
    const c = createController({ seats: seatsFor(maxN, [0]), seed: 79 });
    c.runBots();
    const a = c.isHumanTurn() ? c.legalActions().find((x) => x.card) : null;
    return !a || JSON.stringify(previewOnClone(c.state, a.card)) === JSON.stringify(realPort.ui.previewCard(previewState(c.state), a.card));
  })());
  check('view-model: ui.vmExtra is merged over the kit\'s fields (it may replace the hand)', withPort({ ui: { vmExtra: (vm) => ({ extraField: vm.names.length, hand: vm.hand ? [...vm.hand].reverse() : vm.hand }) } }, () => {
    const c = createController({ seats: seatsFor(maxN, [0]), seed: 80 });
    const vm = makeVm({ ctl: c, ui: UI0(), board: G.ui.boardFromState(c.state, c.humanSeats), log: [] });
    return vm.extraField === maxN && JSON.stringify(vm.hand) === JSON.stringify([...c.view(0).hand].reverse());
  }));
}

// ---------- B8. the overlays and the deal-end modal ----------
{
  let modal = null; let dealVm = null; let board = null;
  const ctl = playGame({
    seats: seatsFor(maxN, [0]), seed: 500,
    onStart: (c) => { board = G.ui.boardFromState(c.state, c.humanSeats); },
    onEvents: (c) => {
      const frames = G.ui.buildFrames(board, c.lastEvents, c) || [];
      if (frames.length) board = frames[frames.length - 1].board;
      const f = frames.find((x) => x.modal);
      if (f && !modal) { modal = f.modal; dealVm = makeVm({ ctl: c, ui: { ...UI0(), frame: f, modal: f.modal }, board: f.board, log: [] }); }
    },
  });
  // kit 2.2: a one-seat game of one deal may show no deal-end frame at all: its end is the game's end
  const noDealFrame = SOLO && !modal && (typeof support.dealsPerGame === 'function' && support.dealsPerGame(maxN) === 1);
  if (G.dealEndMode === 'modal' && noDealFrame) info('one seat, one deal: no frame carries a modal, so there is no deal-end frame to check');
  else if (G.dealEndMode === 'modal') {
    check('modal mode: a deal end gives a frame with a modal', !!modal);
    const html = modal ? dealEndFrameHtml(dealVm, modal) : '';
    check('overlays: the deal-end frame has #continue and is marked by the deal word', /id="continue"/.test(html) && /data-action="continue"/.test(html) && html.includes(`data-overlay="${G.deal.word}"`) && html.includes(`end--${G.deal.word}`) && !BAD.test(html), short(html));
    check('modal mode: ui.dealEndLog names the deal end in words', !!modal && typeof G.ui.dealEndLog(modal.event, ctl.names) === 'string' && G.ui.dealEndLog(modal.event, ctl.names).length > 5);
  }
  const vmEnd = makeVm({ ctl, ui: UI0(), board: G.ui.boardFromState(ctl.state, ctl.humanSeats), log: [] });
  const end = ctl.isFinished() ? gameEndFrameHtml(vmEnd) : '';
  // one seat: "no ranking" is read with the game's own parts of the frame left out (its score pad may use a class "rank")
  const bareEnd = SOLO && ctl.isFinished() ? withPort(kitOnly(), () => gameEndFrameHtml(vmEnd)) : '';
  check(`overlays: the game-end frame ${SOLO ? 'has a headline and no ranking (one seat)' : 'ranks every seat'} and offers Play again, Change setup, Look at the table and Stats`,
    (SOLO ? bareEnd !== '' && !/class="rank|id="tiebreak"/.test(bareEnd) && /<h2 id="end-title">[^<]+<\/h2>/.test(end) : (end.match(/<li class="rank/g) || []).length === ctl.seats.length) && ['again', 'new', 'review', 'open-stats'].every((a) => end.includes(`data-action="${a}"`)) && /class="end end--game"/.test(end) && !BAD.test(end), short(end));
  check('view-model: no hand turn and no Continue once the game is over', vmEnd.myTurn === false && vmEnd.canContinue === false);
  if (ctl.isFinished()) {
    // kit 2.1.2: the rules line, the ranking total and the seat-type words
    const hasRules = G.engine.VARIANTS.length > 0;
    check('overlays: the "Standard rules." / Playtest line is on the game-end frame only for a game that has Playtest rules', end.includes('end__rules') === (hasRules || vmEnd.state.rulesCode !== 'std'));
    check('overlays: a game with no Playtest rules has no rules line (VARIANTS empty)', withPort({ engine: { VARIANTS: [] } }, () => !gameEndFrameHtml(vmEnd).includes('end__rules')));
    if (hasRules) check('overlays: a game with Playtest rules keeps its rules line, "Standard rules." under the standard ones', vmEnd.state.rulesCode !== 'std' || end.includes('<p class="end__rules">Standard rules.</p>'));
    const nRanks = ctl.seats.length;
    if (SOLO) info('one seat: no ranking row, so ui.rankTotalHtml and the seat badge are not drawn');
    else check('overlays: ui.rankTotalHtml giving "" leaves .rank__total out of every row, anything else keeps it', withPort({ ui: { rankTotalHtml: () => '' } }, () => { const h = gameEndFrameHtml(vmEnd); return !h.includes('rank__total') && (h.match(/<li class="rank/g) || []).length === nRanks; })
      && withPort({ ui: { rankTotalHtml: () => '<b>3</b> pts' } }, () => (gameEndFrameHtml(vmEnd).match(/class="rank__total"/g) || []).length === nRanks));
    const own = typeof realPort.ui.typeLabel === 'function';
    if (!own && !SOLO) check('overlays: without ui.typeLabel a bot badge says "Easy bot" and a human "Human"', typeLabel('easy') === 'Easy bot' && typeLabel('human') === 'Human' && /<span class="badge badge--human">Human<\/span>/.test(end));
    if (!SOLO) check('overlays: ui.typeLabel decides the words on the ranking badge (and an empty or throwing one falls back to the kit words)', withPort({ ui: { typeLabel: (t) => (t === 'human' ? 'Person' : `${t} AI`) } }, () => gameEndFrameHtml(vmEnd).includes('>Person</span>') && typeLabel('easy') === 'easy AI')
      && withPort({ ui: { typeLabel: () => '' } }, () => typeLabel('easy') === 'Easy bot')
      && withPort({ ui: { typeLabel: () => { throw new Error('x'); } } }, () => typeLabel('human') === 'Human'));

    // kit 2.2: the game's own words at the end, the next game's button, and a result with no winner. Everything the game writes
    // into the frames (score pad, ranking totals, tiebreak line, seat words) is left out, so only the kit's markup is read.
    withPort(kitOnly(), () => {
      const h = gameEndFrameHtml(vmEnd); const bar = endBarHtml(vmEnd);
      check('game end, no ui.gameEndText: "Game over", no line, no data-won, and "Play again" on the frame and the bar',
        h.includes('<p class="end__kicker">Game over</p>') && !/end__line|data-won/.test(h + bar) && h.includes('data-action="again">Play again</button>') && bar.includes('<b>Game over.</b>') && bar.includes('data-action="again">Play again</button>'), short(bar));
      check('game end: ui.nextGame\'s label is the words on the button, on the frame and the bar, escaped; an empty one leaves "Play again"',
        gameEndFrameHtml(vmEnd, { label: 'Next <one>' }).includes('data-action="again">Next &lt;one&gt;</button>') && endBarHtml(vmEnd, { label: 'Next <one>' }).includes('data-action="again">Next &lt;one&gt;</button>')
        && gameEndFrameHtml(vmEnd, { label: '' }) === h && gameEndFrameHtml(vmEnd, null) === h && endBarHtml(vmEnd, {}) === bar);
      const lost = { ...vmEnd, state: { ...vmEnd.state, result: { ...vmEnd.state.result, winners: [], shared: false } } };
      let text = '';
      try { text = gameEndFrameHtml(lost) + endBarHtml(lost); } catch (e) { text = `threw ${e.message}`; }
      check(`game end: a result with no winner says "${SOLO ? 'You did not win' : 'Nobody wins'}" and never throws`, text.includes(`<h2 id="end-title">${SOLO ? 'You did not win' : 'Nobody wins'}</h2>`) && !BAD.test(text) && !/threw/.test(text), short(text));
    });
    withPort(kitOnly({ ui: { gameEndText: () => ({ kicker: 'Kick <a>', headline: 'Head & line', line: 'Under <b>', won: false }) } }), () => {
      const h = gameEndFrameHtml(vmEnd); const bar = endBarHtml(vmEnd);
      check('game end: ui.gameEndText gives the kicker, headline and line (escaped) and marks a lost game',
        h.includes('<div class="end end--game" data-won="no" role="dialog"') && h.includes('<p class="end__kicker">Kick &lt;a&gt;</p>') && h.includes('<h2 id="end-title">Head &amp; line</h2>') && h.includes('<p class="end__line" id="end-line">Under &lt;b&gt;</p>'), short(h));
      check('game end: the end bar says the same', bar.includes('<div class="endbar" role="status" data-won="no">') && bar.includes('<b>Kick &lt;a&gt;.</b> Head &amp; line'), short(bar));
    });
    check('game end: a won game is marked, and a gameEndText that throws leaves the kit\'s own words', withPort(kitOnly({ ui: { gameEndText: () => ({ won: true }) } }), () => gameEndFrameHtml(vmEnd).includes('data-won="yes"') && gameEndFrameHtml(vmEnd).includes('>Game over</p>'))
      && withPort(kitOnly({ ui: { gameEndText: () => { throw new Error('x'); } } }), () => gameEndFrameHtml(vmEnd) === withPort(kitOnly(), () => gameEndFrameHtml(vmEnd))));
  }
}

// ---------- B9. playback.js ----------
{
  const tick = (ms) => new Promise((r) => setTimeout(r, ms));
  const trace = [];
  const pb = createPlayback({
    delay: 800, modal: () => true, alive: () => true, modalAuto: () => Infinity,
    show: (f, isModal) => trace.push(`show:${f.kind}${isModal ? ':modal' : ''}`), log: (f) => trace.push(`log:${f.kind}`),
    afterModal: (f) => trace.push(`closed:${f.kind}`), finish: () => trace.push('finish'),
  });
  pb.push([{ kind: 'a', hold: 100 }, { kind: 'zero', hold: 0 }, { kind: 'end', hold: Infinity, modal: { event: {} } }, { kind: 'b', hold: 50 }]);
  await tick(60);
  const waitingA = trace.join(' ');
  await tick(120);
  const waiting = pb.waitingForModal() && trace.join(' ') === 'log:a show:a log:zero log:end show:end:modal';
  const resolved = pb.resolveModal();
  await tick(80);
  check('playback: frames show in order, a hold-0 frame is not drawn, a modal waits (a human seated) until Continue, then afterModal and finish',
    waitingA === 'log:a show:a' && waiting && resolved && trace.join(' ') === 'log:a show:a log:zero log:end show:end:modal closed:end log:b show:b finish' && !pb.isRunning(), trace.join(' '));
  const t2 = [];
  const pb2 = createPlayback({ delay: 0, modal: () => true, modalAuto: () => modalAutoMs(0, 0), show: (f) => t2.push(f.kind), afterModal: () => t2.push('closed'), finish: () => t2.push('finish') });
  pb2.push([{ kind: 'x', hold: 5000 }, { kind: 'm', hold: Infinity, modal: {} }]);
  await tick(750);
  check('playback: at Instant a hold is not waited out, and with only bots seated a modal moves on by itself (600 ms at the least)', t2.join(' ') === 'x m closed finish', t2.join(' '));
  const t3 = [];
  const pb3 = createPlayback({ delay: 80, modal: () => false, show: (f, isModal) => t3.push(`${f.kind}:${isModal}`), afterModal: () => t3.push('closed'), finish: () => t3.push('finish') });
  pb3.push([{ kind: 'm', hold: 5, modal: {} }]);
  await tick(40);
  check('playback: in phase mode a frame\'s modal is never treated as a deal-end modal', t3.join(' ') === 'm:false finish' && !pb3.waitingForModal(), t3.join(' '));
  const t4 = [];
  const pb4 = createPlayback({ delay: 800, show: (f) => t4.push(f.kind), finish: () => t4.push('finish') });
  pb4.push([{ kind: 'p', hold: 400 }, { kind: 'q', hold: 400 }]);
  await tick(20);
  pb4.wake();
  await tick(20);
  pb4.reset();
  await tick(450);
  check('playback: wake() skips the pause being waited out; reset() drops the queue and the loop never finishes', t4.join(' ') === 'p q' && !pb4.isRunning(), t4.join(' '));
  check('playback: the speeds are Normal, Fast (0.4) and Instant, and cycle', (() => { const p = createPlayback({ delay: 800 }); const a = p.speedLabel(); p.cycleSpeed(); const b = `${p.speedLabel()}:${p.delay()}`; p.cycleSpeed(); const c = `${p.speedLabel()}:${p.delay()}`; p.cycleSpeed(); return a === 'Normal' && b === 'Fast:320' && c === 'Instant:0' && p.speedLabel() === 'Normal'; })()
    && JSON.stringify(speedsFor(500).map((s) => s.ms)) === '[500,200,0]');
  check('playback: ?botdelay is clamped to 0..5000 and ?seed starts the count (none: null)', delayFromQuery('?botdelay=99999') === 5000 && delayFromQuery('?botdelay=0') === 0 && delayFromQuery('') === 800 && seedFromQuery('?seed=12') === 12 && seedFromQuery('') === null);
  check('playback: a modal waits for ever with a human seated, else max(600, 4500 x speed)', modalAutoMs(1, 800) === Infinity && modalAutoMs(0, 800) === 4500 && modalAutoMs(0, 0) === 600);
  const gf = SOLO ? null : createController({ seats: seatsFor(Math.max(minN, 2), [0, 1]), seed: 9 });
  if (gf) gf.reveal(0);
  if (gf) check('GF14: dealEndClosed forgets the shown hand with two or more humans, and does nothing with one', dealEndClosed(gf) === true && gf.shownSeat() === null && dealEndClosed(createController({ seats: seatsFor(minN, [0]), seed: 9 })) === false);
}

// ---------- B10. phase mode: the game's own engine phase, or else the test-only wrapper that rests the engine at each deal end ----------
{
  const nativePhase = G.dealEndMode === 'phase'; // a game that already rests in a phase is tested as it is (the wrapper would cut a deal end that is already cut)
  if (!nativePhase) useGame(await makePhasePort());
  try {
    const P = game();
    check(nativePhase ? 'phase mode: the own port of the game is in phase mode' : 'phase mode: the wrapper port is in phase mode', P.dealEndMode === 'phase' && P.deal.endPhase === (nativePhase ? G.deal.endPhase : END_PHASE));
    // kit 2.2: the wrapper never rests after the last deal, so a one-seat game of one deal has no rest to look at
    const noRest = SOLO && !nativePhase && typeof support.dealsPerGame === 'function' && support.dealsPerGame(minN) === 1;
    if (noRest) info('one seat, one deal: no deal end rests, so the resting-frame checks are skipped');
    let rests = 0; let restBad = ''; let covered = 0; let bare = 0;
    for (let g = 0; g < 3 && !noRest; g++) {
      let board = null; let pending = false;
      playGame({
        seats: seatsFor(trioN, SOLO ? [0] : [0, 1]), seed: 600 + g,
        onStart: (c) => { board = P.ui.boardFromState(c.state, c.humanSeats); },
        onEvents: (c) => { const fr = P.ui.buildFrames(board, c.lastEvents, c) || []; if (fr.length) board = fr[fr.length - 1].board; },
        on: (kind, c) => {
          if (kind !== 'deal-end') { if (pending) { pending = false; if (kind === 'cover') covered++; else bare++; } return; }
          pending = true;
          rests++;
          const live = P.ui.boardFromState(c.state, c.humanSeats);
          const vm = makeVm({ ctl: c, ui: UI0(), board: live, log: [] });
          const html = dealEndFrameHtml(vm, null);
          const framed = makeVm({ ctl: c, ui: { ...UI0(), frame: { board: live } }, board: live, log: [] });
          const ok = vm.canContinue && vm.hand === null && !vm.myTurn && c.isHumanTurn() && !c.isBotTurn() && !c.needsHandoff() && /id="continue"/.test(html) && !framed.canContinue;
          if (!ok && !restBad) restBad = `rest ${rests}: canContinue ${vm.canContinue}, hand ${vm.hand}, html ${short(html)}`;
        },
      });
    }
    if (!noRest) check('phase mode: at a resting deal end with humans seated the view-model says canContinue, shows no hand, and the frame has #continue (never during a replay frame)', rests >= 3 && !restBad, `${rests} rests; ${restBad}`);
    if (!SOLO) check('phase mode: Continue, then the next human to act gets a cover (GF14)', covered >= 3 && bare === 0, `${covered} covers, ${bare} bare hands`);
    const bots = createController({ seats: seatsFor(minN, []), seed: 610 });
    let board = P.ui.boardFromState(bots.state, []);
    let last = bots.lastEvents;
    bots.subscribe(() => { if (bots.lastEvents !== last) { last = bots.lastEvents; const fr = P.ui.buildFrames(board, last, bots) || []; if (fr.length) board = fr[fr.length - 1].board; } });
    let note = '';
    for (let k = 0; k < 5000 && !bots.isFinished() && !note && !noRest; k++) {
      if (bots.isDealEnd()) {
        const vm = makeVm({ ctl: bots, ui: UI0(), board: P.ui.boardFromState(bots.state, []), log: [] });
        const html = dealEndFrameHtml(vm, null);
        note = vm.canContinue ? 'canContinue at an all-bot table' : (!bots.isBotTurn() ? 'no bot turn' : (/id="continue"/.test(html) || !/is dealt in a moment/.test(html) ? `frame ${short(html)}` : 'ok'));
        break;
      }
      bots.stepBot();
    }
    if (!noRest) check('phase mode: an all-bot table rests with no Continue, says the next deal comes in a moment, and the bot step plays the continue action', note === 'ok', note);
    bots.runBots();
    check('phase mode: an all-bot game plays to the end through every rest', bots.isFinished());
  } finally {
    if (!nativePhase) useGame(null);
  }
}

// ---------- B11. hooks.js ----------
{
  const sent = [];
  const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, 'window');
  const prev = globalThis.window;
  globalThis.window = { gtag: (...a) => sent.push(a), addEventListener() {} };
  try {
    const hooks = createHooks({ recorder: { gameStart: () => { throw new Error('storage full'); }, gameEnd: () => { throw new Error('storage full'); } } });
    const ctl = createController({ seats: seatsFor(minN, []), seed: 700 });
    hooks.start(ctl);
    ctl.subscribe(() => hooks.events(ctl.lastEvents));
    ctl.runBots();
    const names = sent.filter((a) => a[0] === 'event').map((a) => a[1]);
    check('GF6: a recorder that throws stops neither game_start nor game_end, and each failure is reported', names.includes('game_start') && names.includes('game_end') && hooks.failures().length === 2 && hooks.failures().every((f) => /storage full/.test(f)), `${names.join(',')} | ${hooks.failures().join(' | ')}`);
    const info = sessionInfo(ctl, 5);
    check('hooks: sessionInfo carries the deal counter under its own name, and the live state', info[G.deal.counter] === ctl.state[G.deal.counter] && info.state === ctl.state && info.startedAt === 5 && info.players === ctl.seats.length);
    check('hooks: a finished game is not "started" (Quit asks nothing, nothing is abandoned)', hasStarted(ctl) === false && hasStarted(null) === false);
    const withX = createController({ seats: seatsFor(minN, [0]), seed: 5, extras: { mode: 'full' } });
    // kit 2.2: ui.onGameEnd, once per finished game, told whether a person played; it can never stop stats or analytics
    const ends = []; let recorded = 0;
    // (the made-up extras are kept from the game's own engine, which need not take them)
    const startGame = ({ extras: _extras, ...args }) => realPort.engine.startGame(args);
    withPort({ engine: { startGame }, ui: { onGameEnd: (state, i) => ends.push({ phase: state.phase, ...i }) } }, () => {
      for (const [humans, extras] of [[[0], { mode: 'x' }], [[], undefined]]) {
        const h = createHooks({ recorder: { gameStart() {}, gameEnd: () => { recorded++; } } });
        const c = createController({ seats: seatsFor(minN, humans), seed: 701, ...(extras ? { extras } : {}) });
        h.start(c);
        c.subscribe(() => h.events(c.lastEvents));
        const rng = makeRng('ui-node-hooks');
        for (let k = 0; k < 6000 && !c.isFinished(); k++) {
          if (c.isBotTurn()) c.stepBot();
          else if (c.isDealEnd()) c.play({ ...game().deal.continueAction });
          else c.play(rngPick(rng, c.legalActions()));
        }
        h.events(c.lastEvents); // the last batch again: the hook has already had this game
      }
    });
    check('hooks: ui.onGameEnd runs once per finished game, with the final state, the extras and whether a person played seat 1',
      ends.length === 2 && recorded === 2 && ends[0].phase === 'over' && ends[0].human === true && ends[0].extras.mode === 'x' && ends[1].human === false && ends[1].extras === undefined, JSON.stringify(ends));
    sent.length = 0;
    withPort({ ui: { onGameEnd: () => { throw new Error('no room'); } } }, () => {
      let stored = 0;
      const h = createHooks({ recorder: { gameStart() {}, gameEnd: () => { stored++; } } });
      const c = createController({ seats: seatsFor(minN, []), seed: 702 });
      h.start(c);
      c.subscribe(() => h.events(c.lastEvents));
      c.runBots();
      check('hooks: a ui.onGameEnd that throws stops neither the stats record nor game_end, and is reported', stored === 1 && sent.some((a) => a[1] === 'game_end') && h.failures().length === 1 && /ui\.onGameEnd: no room/.test(h.failures()[0]), h.failures().join(' | '));
    });
    check('hooks: sessionInfo carries the setup extras (kit 2.1.2) only when the game was started with some', sessionInfo(withX, 1).extras.mode === 'full' && !('extras' in sessionInfo(createController({ seats: seatsFor(minN, [0]), seed: 5 }), 1)));
  } finally {
    if (hadWindow) globalThis.window = prev; else delete globalThis.window;
  }
}

done();
