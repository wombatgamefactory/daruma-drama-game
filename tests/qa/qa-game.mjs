// qa-game.mjs - this game's own release checks, on a copy served from a sub-path the way GitHub Pages serves it: its own
// counts and words, its unusual rules played by hand, its layout at every width (nothing clipped), its text contrast and
// its animations. The shared release checks are in tests/kit/qa/qa-run.mjs, which runs this file when it has finished
// (tests/game-support.mjs GAME_BROWSER_SUITES).
// Run: node tests/qa/qa-game.mjs [--only=<scenario substring>] [--widths=390,1440]

import fs from 'node:fs';
import path from 'node:path';
import { createQa, ROOT } from '../kit/qa/qa-lib.mjs';
import { VARIANTS } from '../../src/engine/index.js';

const qa = await createQa('game');
const { check, scenario, shot, newPage, tryClick, open, begin, playHuman, BASE, WIDTHS } = qa;
const HEIGHTS = { 1440: 900, 1280: 800, 1024: 768, 768: 1024, 390: 844, 360: 740 };
const SCREENS = WIDTHS.map((w) => ({ w, h: HEIGHTS[w] || 800 }));
const touchOpts = (w) => (w < 700 ? { hasTouch: true, isMobile: true } : {});
const badText = (page) => page.evaluate(() => /\bundefined\b|\bNaN\b|\[object |\bnull\b/.test(document.body.innerText));
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

// Nothing sticks out of the viewport and no box cuts its own text off.
const AUDIT = () => {
  const vw = document.documentElement.clientWidth;
  const out = { hscroll: document.documentElement.scrollWidth - vw, clipped: [], off: [] };
  const name = (el) => `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? `.${el.className.trim().split(/\s+/).join('.')}` : ''}`;
  const insideScroller = (el) => {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (['auto', 'scroll', 'hidden', 'clip'].includes(cs.overflowX)) { const r = p.getBoundingClientRect(); if (r.left >= -1 && r.right <= vw + 1) return true; }
    }
    return false;
  };
  for (const el of document.querySelectorAll('body *')) {
    if (el.closest('.sr-only') || el.closest('.hand .card')) continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    if (['hidden', 'clip'].includes(cs.overflowX) && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1 && !el.matches('details, .hero__art, picture, .scard, .line, .tplay__card')) out.clipped.push(`${name(el)} "${el.textContent.trim().slice(0, 24)}" in ${el.parentElement ? name(el.parentElement) : '?'} (${el.scrollWidth}>${el.clientWidth})`);
    if (cs.position !== 'fixed' && !el.closest('.overlay, .cover') && (r.right > vw + 1 || r.left < -1) && !insideScroller(el)) out.off.push(`${name(el)} [${Math.round(r.left)},${Math.round(r.right)}]`);
  }
  return out;
};
async function audit(page, label) {
  const a = await page.evaluate(AUDIT);
  check(`${label}: no horizontal scroll, nothing outside the viewport, no clipped text`, a.hscroll <= 0 && a.off.length === 0 && a.clipped.length === 0, `${a.hscroll} | ${a.off.slice(0, 3).join('; ')} | ${a.clipped.slice(0, 3).join('; ')}`);
}

const CONTRAST = () => {
  const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
  const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const blend = (top, bot) => ({ r: top.r * top.a + bot.r * (1 - top.a), g: top.g * top.a + bot.g * (1 - top.a), b: top.b * top.a + bot.b * (1 - top.a), a: 1 });
  const bgOf = (el) => {
    const stack = [];
    for (let e = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.backgroundImage !== 'none') return null; // art behind: cannot judge
      const c = parse(cs.backgroundColor);
      if (c && c.a > 0) { stack.push(c); if (c.a >= 0.99) break; }
    }
    let base = { r: 255, g: 255, b: 255, a: 1 };
    for (const c of stack.reverse()) base = blend(c, base);
    return base;
  };
  const seen = new Map();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const t = walker.currentNode;
    if (!/[A-Za-z0-9]/.test(t.nodeValue)) continue;
    const el = t.parentElement;
    if (!el || el.closest('.sr-only, .hand .card, script, style')) continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    let op = 1; for (let e = el; e; e = e.parentElement) op *= Number(getComputedStyle(e).opacity);
    if (op < 0.99) continue;
    const fg = parse(cs.color); const bg = bgOf(el);
    if (!fg || !bg) continue;
    const f = blend(fg, bg);
    const L1 = lum(f); const L2 = lum(bg);
    const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
    const size = parseFloat(cs.fontSize); const bold = Number(cs.fontWeight) >= 700;
    const need = size >= 24 || (size >= 18.66 && bold) ? 3 : 4.5;
    if (ratio < need) {
      const key = `${el.tagName.toLowerCase()}.${(el.className || '').toString().trim().split(/\s+/)[0]} ${cs.color} on ${cs.backgroundColor}`;
      if (!seen.has(key)) seen.set(key, `${Math.round(ratio * 100) / 100}:1 (need ${need}) "${t.nodeValue.trim().slice(0, 40)}"`);
    }
  }
  return [...seen.entries()].map(([k, v]) => `${k}: ${v}`);
};

await scenario('Social tags of the setup page', async () => {
  const page = await newPage(1440, 900);
  await open(page);
  const meta = (sel) => page.$eval(sel, (m) => m.content);
  const og = await meta('meta[property="og:image"]');
  const file = og.split('/assets/')[1];
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/manifest.json'), 'utf8')).assets.find((a) => a.file === file);
  const ow = Number(await meta('meta[property="og:image:width"]')); const oh = Number(await meta('meta[property="og:image:height"]'));
  check('og:image width and height match the art manifest', !!manifest && manifest.width === ow && manifest.height === oh, JSON.stringify({ ow, oh, manifest: manifest && [manifest.width, manifest.height] }));
  check('twitter:image is the same file', (await meta('meta[name="twitter:image"]')) === og);
  const res = await page.request.get(new URL(await page.getAttribute('a[data-action=rulebook]', 'href'), BASE).href);
  check('the rule book link answers with a PDF', res.status() === 200 && /pdf/.test(res.headers()['content-type'] || '') && (await res.body()).slice(0, 4).toString() === '%PDF');
  check('the descriptions say 2 to 5 players', /2 to 5 players/.test(await meta('meta[name=description]')) && /2 to 5 players/.test(await meta('meta[property="og:description"]')));
  await page.close();
});

await scenario('Setup page text is not clipped: every width, 2 and 5 seats', async () => {
  for (const { w, h } of SCREENS) {
    const page = await newPage(w, h, touchOpts(w));
    await open(page);
    for (const n of [2, 5]) {
      await page.check(`input[name=players][value="${n}"]`);
      await audit(page, `setup page ${w}px with ${n} seats`);
    }
    await page.close();
  }
});

await scenario('Bug dialog text is not clipped at 1440 and 390', async () => {
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    const page = await newPage(w, h, touchOpts(w));
    await open(page);
    await page.click('#bug-button');
    await page.waitForSelector('#bug-form');
    await audit(page, `bug dialog ${w}px`);
    await shot(page, `bug-dialog-${w}`);
    await page.close();
  }
});

await scenario('A full game at each player count: counts, badges, the bar over the table', async () => {
  for (const [n, cards, hands, tricks, level] of [[2, 11, 4, 10, 'medium'], [3, 11, 3, 10, 'easy'], [4, 11, 4, 10, 'hard'], [5, 9, 5, 8, 'medium']]) {
    const page = await newPage(1440, 900);
    await begin(page, { players: n, types: ['human', level, level, level, level].slice(0, n) }, `seed=${n * 7}&botdelay=0`);
    await page.waitForSelector('.hand .card.is-legal', { timeout: 60000 });
    check(`${n}p: ${cards} cards in hand and a "choose your first fall" step`, (await page.locator('.hand .card').count()) === cards && /choose your first fall/i.test(await page.textContent('.handbox__title')));
    const s = await playHuman(page, 200000);
    check(`${n}p: ${hands} hand summaries and ${hands * tricks} trick lines`, s.summaries === hands && (await page.locator('.log__item--trick').count()) === hands * tricks, `${s.summaries}, ${await page.locator('.log__item--trick').count()}`);
    check(`${n}p: the badges say Human once and the bot level for the rest`, (await page.locator('.ranking .badge--human').count()) === 1 && (await page.locator('.ranking .badge--bot').count()) === n - 1 && (await page.locator('.ranking .badge--bot').allTextContents()).every((t) => new RegExp(level, 'i').test(t)));
    check(`${n}p: the end screen has no "undefined", "NaN" or "null" text`, !(await badText(page)));
    await page.click('.end--game [data-action=review]');
    await page.waitForSelector('.endbar');
    await audit(page, `${n}p end bar after "Look at the table"`);
    await page.close();
  }
});

await scenario('All-bot games, mixed levels and every non-standard rules value: no broken text', async () => {
  const mixes = [[2, ['hard', 'medium']], [3, ['hard', 'medium', 'easy']], [4, ['medium', 'medium', 'hard', 'easy']], [5, ['easy', 'easy', 'medium', 'hard', 'easy']]];
  for (const [n, types] of mixes) {
    const page = await newPage(1280, 800);
    await begin(page, { players: n, types }, `seed=${n}&botdelay=0`);
    await page.waitForSelector('.end--game', { timeout: 150000 });
    check(`${n} bots of mixed levels: a ranking with ${n} bot badges, no broken text`, (await page.locator('.ranking .badge--bot').count()) === n && !(await badText(page)));
    await page.close();
  }
  for (const def of VARIANTS) {
    for (const value of def.values.filter((x) => x !== def.default)) {
      const n = def.onlyFor ? def.onlyFor[0] : 4;
      const page = await newPage(1280, 800);
      await begin(page, { players: n, types: ['easy', 'easy', 'easy', 'easy', 'easy'], rules: { [def.name]: value } }, 'seed=5&botdelay=0');
      await page.waitForSelector('.end--game', { timeout: 150000 });
      const flag = await page.textContent('.rules-flag');
      check(`${def.name}=${value}: the flag names it, and nothing reads broken`, flag.includes(`${def.code}-${value}`) && !(await badText(page)), flag);
      await page.close();
    }
  }
});

await scenario('Human games under the unusual rules', async () => {
  const runs = [
    { label: 'FORMAT=shrinking', players: 4, rules: { FORMAT: 'shrinking' }, seed: 8 },
    { label: 'HAND_SIZE=ten, 5 players', players: 5, rules: { HAND_SIZE: 'ten' }, seed: 9 },
    { label: 'DECK_3P=drop_purple, 3 players', players: 3, rules: { DECK_3P: 'drop_purple' }, seed: 10 },
    { label: 'FIRST_FALL=top + LINE_LIMIT=scaled + LEFTOVER=minus1', players: 4, rules: { FIRST_FALL: 'top', LINE_LIMIT: 'scaled', LEFTOVER: 'minus1' }, seed: 12 },
  ];
  for (const r of runs) {
    const page = await newPage(1280, 900);
    await begin(page, { players: r.players, types: ['human', 'easy', 'medium', 'easy', 'easy'], rules: r.rules }, `seed=${r.seed}&botdelay=0`);
    await page.waitForSelector('.hand .card.is-legal');
    check(`${r.label}: flag shown`, (await page.locator('.rules-flag').count()) === 1);
    const midText = await badText(page);
    await shot(page, `${slug(r.label)}-start`);
    const s = await playHuman(page, 200000);
    check(`${r.label}: human plays to the end`, (await page.locator('.end--game').count()) === 1 && s.plays > 10, JSON.stringify(s));
    check(`${r.label}: no "undefined"/"NaN" at the start or at the end`, !midText && !(await badText(page)));
    await page.close();
  }
});

await scenario('Every width: table, hand, discard pile, hand summary, final result', async () => {
  for (const { w, h } of SCREENS) {
    for (const n of [2, 4, 5]) {
      const page = await newPage(w, h, touchOpts(w));
      await begin(page, { players: n, types: ['human', 'medium', 'easy', 'easy', 'easy'] }, 'seed=9&botdelay=0');
      await page.waitForSelector('.hand .card.is-legal');
      await page.waitForTimeout(250);
      const tag = `${n}p ${w}x${h}`;
      await audit(page, `first fall ${tag}`);
      const geo = await page.evaluate(() => {
        const t = document.querySelector('.table').getBoundingClientRect();
        const c = [...document.querySelectorAll('.hand .card')].map((e) => e.getBoundingClientRect());
        const hb = document.querySelector('.handbox').getBoundingClientRect();
        return { tl: t.left, tr: t.right, cards: c.length, handOk: c.every((x) => x.left >= hb.left - 0.5 && x.right <= hb.right + 0.5), cw: Math.min(...c.map((x) => x.width)), vw: innerWidth };
      });
      check(`${tag}: table inside the viewport, all ${geo.cards} hand cards inside the hand box and at least 44 px wide (${Math.round(geo.cw)} px)`, geo.tl >= 0 && geo.tr <= geo.vw && geo.handOk && geo.cw >= 44, JSON.stringify(geo));
      if (n !== 5) await shot(page, `fall-${n}p-${w}x${h}`, { fullPage: true });
      for (let i = 0; i < 3; i++) {
        if (!(await tryClick(page.locator('.hand .card.is-legal').first()))) break;
        if (w < 700) await tryClick(page.locator('.hand .card.is-selected').first(), { timeout: 1500 });
        await page.waitForFunction(() => document.querySelector('.hand .card.is-legal'), null, { timeout: 30000 }).catch(() => {});
      }
      await audit(page, `mid-game ${tag}`);
      // the report button: never on a hand card at the foot of the page, nor over one brought to the middle of the screen
      const hidden = await page.evaluate(async () => {
        const btn = document.getElementById('bug-button').getBoundingClientRect();
        const cards = [...document.querySelectorAll('.hand .card')];
        window.scrollTo(0, document.documentElement.scrollHeight);
        await new Promise((r) => requestAnimationFrame(r));
        const atEnd = cards.filter((c) => { const r = c.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight && r.left < btn.right && btn.left < r.right && r.top < btn.bottom && btn.top < r.bottom; }).length;
        const blocked = [];
        for (const c of cards) {
          c.scrollIntoView({ block: 'center', inline: 'nearest' });
          await new Promise((r) => requestAnimationFrame(r));
          const r = c.getBoundingClientRect();
          for (const [fx, fy] of [[0.5, 0.5], [0.15, 0.15], [0.85, 0.15], [0.15, 0.85], [0.85, 0.85]]) {
            const el = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
            if (!el || !c.contains(el)) { blocked.push(c.dataset.card); break; }
          }
        }
        window.scrollTo(0, 0);
        return { atEnd, blocked };
      });
      check(`${tag}: the report button covers no hand card`, hidden.atEnd === 0 && !hidden.blocked.length, JSON.stringify(hidden));
      await page.click('details[data-panel=discards] summary');
      await audit(page, `discard pile open ${tag}`);
      if (n !== 4) await shot(page, `mid-${n}p-${w}x${h}`, { fullPage: true });
      if (n === 4 && w === 1440) {
        const low = await page.evaluate(CONTRAST);
        check('text contrast on the game screen (solid backgrounds, 4.5:1 / 3:1 large)', low.length === 0, low.slice(0, 6).join(' || '));
      }
      await page.close();
    }
    const page = await newPage(w, h, touchOpts(w));
    await begin(page, { players: 3, types: ['human', 'easy', 'easy'] }, 'seed=13&botdelay=0');
    await page.waitForSelector('.hand .card.is-legal');
    await playHuman(page, 120000);
    check(`${w}x${h}: the game reaches its end`, (await page.locator('.end--game').count()) === 1);
    await audit(page, `final result ${w}x${h}`);
    const inside = (sel) => page.evaluate((s) => { const e = document.querySelector(s).getBoundingClientRect(); return e.left >= 0 && e.right <= innerWidth && e.top >= -1 && e.bottom <= innerHeight + 1; }, sel);
    check(`final result ${w}x${h}: inside the viewport`, await inside('.end--game'));
    await shot(page, `end-${w}x${h}`);
    await page.click('.end--game [data-action=open-stats]');
    await page.waitForSelector('.dialog .st');
    await audit(page, `stats ${w}x${h}`);
    check(`stats dialog ${w}x${h}: within the viewport width`, await page.evaluate(() => { const r = document.querySelector('.dialog').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }));
    await page.close();
  }
});

await scenario('Hand summary at every width', async () => {
  for (const { w, h } of SCREENS) {
    const page = await newPage(w, h, touchOpts(w));
    await begin(page, { players: 3, types: ['human', 'easy', 'easy'] }, 'seed=13&botdelay=0');
    await page.waitForSelector('.hand .card.is-legal');
    for (let guard = 0; guard < 400 && !(await page.locator('#continue').count()); guard++) {
      const legal = page.locator('.hand .card.is-legal');
      if (await legal.count()) { if (await tryClick(legal.first()) && w < 700) await tryClick(page.locator('.hand .card.is-selected').first(), { timeout: 1500 }); } else await page.waitForTimeout(20);
    }
    await audit(page, `hand summary ${w}x${h}`);
    // the Player column: picture then name at the left, centred, and each row's rule unbroken (every cell ends at one height)
    const rows = await page.$$eval('.end--hand .summary tbody tr', (trs) => trs.map((tr) => {
      const th = tr.querySelector('th');
      const cell = th.getBoundingClientRect();
      const pic = th.querySelector('img').getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(th.querySelector('.who > span'));
      const name = range.getBoundingClientRect();
      const bottoms = [...tr.children].map((c) => c.getBoundingClientRect().bottom);
      return {
        rule: Math.max(...bottoms) - Math.min(...bottoms) < 0.6 && getComputedStyle(th).display === 'table-cell',
        left: pic.left - cell.left < 8 && name.left - pic.right >= 0 && name.left - pic.right < 12,
        middle: Math.abs((pic.top + pic.bottom) / 2 - (cell.top + cell.bottom) / 2) < 3,
      };
    }));
    check(`hand summary ${w}x${h}: picture then name at the left, centred, one unbroken rule under each row`, rows.length === 3 && rows.every((r) => r.rule && r.left && r.middle), JSON.stringify(rows));
    const b = await page.evaluate(() => { const r = document.querySelector('.end--hand').getBoundingClientRect(); return { t: r.top, b: r.bottom, l: r.left, r: r.right, vh: innerHeight, vw: innerWidth }; });
    check(`hand summary ${w}x${h}: inside the viewport (it scrolls inside itself when tall)`, b.l >= 0 && b.r <= b.vw && b.t >= -1 && b.b <= b.vh + 1, JSON.stringify(b));
    await shot(page, `hand-summary-${w}x${h}`);
    await page.close();
  }
});

await scenario('Rules dialog', async () => {
  for (const w of [1280, 390, 360]) {
    const page = await newPage(w, 800, touchOpts(w));
    await open(page);
    await page.click('.topnav [data-action=open-rules]');
    await page.waitForSelector('.dialog');
    check(`rules dialog ${w}: its heading and six steps`, /How to play/.test(await page.textContent('.dialog h2')) && (await page.locator('.dialog .how__steps > li').count()) === 6);
    await audit(page, `rules dialog ${w}`);
    await shot(page, `rules-dialog-${w}`);
    await page.click('.dialog .btn--primary');
    await page.click('#start');
    await page.waitForSelector('.hand .card');
    const before = await page.locator('.hand .card').count();
    await page.click('.topbar [data-action=open-rules]');
    await page.waitForSelector('.dialog');
    await page.click('.dialog .btn--primary');
    check(`rules dialog ${w}: opens and closes during a game, which is untouched`, (await page.locator('.dialog').count()) === 0 && (await page.locator('.hand .card').count()) === before && before >= 9);
    await page.close();
  }
});

await scenario('Falling and rising with and without reduced motion', async () => {
  const probe = () => {
    window.__anim = { animated: 0, still: 0 };
    const tick = () => {
      for (const e of document.querySelectorAll('.fx-fall, .fx-rise, .fx-knock, .fx-reveal, .fx-bump')) {
        const t = e.matches('.fx-bump, .fx-knock') ? e : e.querySelector('.cardimg') || e;
        if (getComputedStyle(t).animationName !== 'none') window.__anim.animated++; else window.__anim.still++;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };
  const run = async (reduce) => {
    const page = await newPage(1280, 900, reduce ? { reducedMotion: 'reduce' } : {}, probe);
    await begin(page, { players: 4, types: ['human', 'easy', 'easy', 'easy'] }, 'seed=11&botdelay=200');
    await page.waitForSelector('.hand .card.is-legal');
    for (let i = 0; i < 4; i++) {
      if (!(await tryClick(page.locator('.hand .card.is-legal').first()))) break;
      await page.waitForFunction(() => document.querySelector('.hand .card.is-legal'), null, { timeout: 30000 }).catch(() => {});
    }
    const anim = await page.evaluate(() => window.__anim);
    const running = await page.evaluate(() => [...document.querySelectorAll('*')].filter((e) => getComputedStyle(e).animationName !== 'none').length);
    await page.close();
    return { anim, running };
  };
  const d = await run(false);
  check(`by default the fall and rise effects animate (${d.anim.animated} animated samples)`, d.anim.animated > 0, JSON.stringify(d));
  const r = await run(true);
  check(`reduced motion: the effect elements never animate (${r.anim.still} samples, ${r.anim.animated} animated) and nothing is running`, r.anim.animated === 0 && r.running === 0, JSON.stringify(r));
});

await scenario('Console and server log of this game\'s own run', async () => {
  const real = qa.problems.filter((p) => !/fonts\.(googleapis|gstatic)\.com/.test(p));
  check('no console errors or warnings, no failed requests, no HTTP 4xx', real.length === 0, real.slice(0, 4).join(' || '));
  const files = new Set(qa.requestLog.filter((r) => r.status === 200).map((r) => r.url)).size;
  check(`the game's own files were requested and served (${files})`, files > 20);
});

await qa.report('qa-game');
