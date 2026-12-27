// landing.js - the landing page, which is also the setup screen (a sell sheet with a form in it). Kit file: never
// edited in a game. The kit owns the frame and the form; the game fills the slots through the port:
//
//   setup.heroHtml()            the hero art
//   setup.subLine               the .hero__sub sentence (a string, or a function that returns one)
//   setup.strip                 the at-a-glance strip: [{ icon (inline SVG), value, label }] (or a function returning it)
//   setup.howToPlayHtml(rules)  How to play, inside #how-body (redrawn when the Playtest switches change)
//   setup.extraSectionsHtml()   panels after How to play (optional: a gallery)
//   setup.seatFieldsHtml(seat, setup)  kit 2.1, optional: the game's own fields inside each seat's fieldset, after Player
//   setup.extraFieldsHtml(setup)       kit 2.1, optional: the game's own fields for the whole game, after the seats
//   setup.readExtras(form)             kit 2.1, optional: those fields read into setup.extras (plain JSON), which the page
//                                      hands to engine.startGame as `extras`; never part of the rules or the rules code
//   setup.syncExtras(form)             kit 2.1, optional: keeps those fields consistent on every change of the form
//   setup.onAction(name, setup)        kit 2.2, optional: a click on the game's own [data-action="setup-action"] button (app.js)
//   identity.name, tagline, rulebookUrl, footer, playerCounts, maxSeats, defaultNames; engine.VARIANTS, DEFAULT_RULES,
//   rulesCode, resolveVariants; ui.avatarHtml (seat legends), ui.rulesText (the switches in words).
//
// Kit 2.2, a solo game (identity.maxSeats 1): no player count on show, no seat legend, no Player select, no name box and no
// pass-and-play hint. The form controls stay in the page, hidden, so everything that reads the form reads it as before.
//
// Pure string builders plus form helpers that touch only the form they are given (no global DOM), so every one of
// them runs in Node. The page's wiring is app.js.

import { game } from './adapter.js';
import { esc } from './assets.js';

/** The bot levels offered, in menu order. A level that is not registered is shown but disabled. */
export const LEVELS = [
  { id: 'easy', label: 'Easy' },
  { id: 'medium', label: 'Medium' },
  { id: 'hard', label: 'Hard' },
];

const value = (v) => (typeof v === 'function' ? v() : v);

/** kit 2.2: true for a game with one seat (identity.maxSeats 1). */
export const isSolo = () => game().identity.maxSeats === 1;

/** The setup the page opens with: 4 players when offered (else the most), seat 1 human, the rest Easy, standard rules. */
export function defaultSetup() {
  const { identity, engine } = game();
  const pc = identity.playerCounts;
  const names = identity.defaultNames || [];
  return {
    players: pc.includes(4) ? 4 : pc[pc.length - 1],
    seats: Array.from({ length: identity.maxSeats }, (_, i) => ({ type: i === 0 ? 'human' : 'easy', name: names[i] || '' })),
    rules: { ...engine.DEFAULT_RULES },
    autoPlayForced: false, // off by default so new players see, and click, the only card they may play
  };
}

/** Options for a seat's type select. `levels` is bots.botLevels() (what the registry offers). */
export function seatTypeOptions(levels, selected) {
  const offered = levels.filter((l) => l.offered !== false);
  const have = new Set(offered.map((l) => l.id));
  const known = new Set(LEVELS.map((l) => l.id));
  const extra = offered.filter((l) => !known.has(l.id)).map((l) => ({ id: l.id, label: l.label }));
  const opts = [{ id: 'human', label: 'Human', ok: true }, ...[...LEVELS, ...extra].map((l) => ({ id: l.id, label: `${l.label} bot`, ok: have.has(l.id) }))];
  return opts.map((o) => `<option value="${o.id}"${o.id === selected ? ' selected' : ''}${o.ok ? '' : ' disabled'}>${esc(o.label)}${o.ok ? '' : ' (not available yet)'}</option>`).join('');
}

function offered(levels, id) {
  return id === 'human' || levels.some((l) => l.id === id && l.offered !== false);
}

function seatFieldset(i, levels, setup) {
  const { identity, ui, setup: page } = game();
  const seat = setup.seats[i] || { type: 'easy', name: '' };
  const seatExtra = typeof page.seatFieldsHtml === 'function' ? `\n      ${page.seatFieldsHtml(i, setup)}` : '';
  const solo = isSolo(); // kit 2.2: the one seat of the setup page is the player's, whatever the last game had (Watch the bot)
  const type = solo ? 'human' : (offered(levels, seat.type) ? seat.type : 'easy');
  const avatar = typeof ui.avatarHtml === 'function' ? ui.avatarHtml(i, 'seatform__avatar') : '';
  const named = identity.defaultNames && identity.defaultNames.length > 0;
  const label = named ? '<span>Name</span>' : '<span>Name <small>(optional)</small></span>';
  const placeholder = named ? (identity.defaultNames[i] || `Seat ${i + 1}`) : (i === 0 ? 'You' : `Seat ${i + 1}`);
  const off = solo ? ' hidden' : '';
  const legend = solo ? '' : `\n      <legend>${avatar}Seat ${i + 1}</legend>`;
  return `<fieldset class="seatform" data-seat="${i}"${i >= setup.players ? ' hidden' : ''}>${legend}
      <label class="field"${off}><span>Player</span><select name="type${i}">${seatTypeOptions(levels, type)}</select></label>${seatExtra}
      <label class="field"${off}>${label}<input name="name${i}" type="text" maxlength="16" autocomplete="off" value="${esc(seat.name)}" placeholder="${esc(placeholder)}"></label>
    </fieldset>`;
}

/** The "Playtest rules" panel, generated from the engine's VARIANTS table; '' when the game has no switches. */
export function rulesPanelHtml(setup) {
  const { VARIANTS } = game().engine;
  if (!VARIANTS.length) return '';
  const rows = VARIANTS.map((v) => {
    const opts = v.values.map((x) => `<option value="${esc(x)}"${setup.rules[v.name] === x ? ' selected' : ''}>${esc(v.valueLabels[x])}${x === v.default ? ' (standard)' : ''}</option>`).join('');
    return `<div class="rule" data-rule="${v.name}"${v.onlyFor ? ` data-only-for="${v.onlyFor.join(',')}"` : ''}>
        <label for="rule-${v.name}"><span class="rule__id">${v.id}</span> ${esc(v.label)}</label>
        <select name="rule-${v.name}" id="rule-${v.name}">${opts}</select>
        <p class="rule__desc">${esc(v.description)}</p>
      </div>`;
  }).join('');
  return `<details class="rules" id="rules-panel">
      <summary><span>Playtest rules</span> <small id="rules-summary">standard</small></summary>
      <p class="rules__intro">Open design questions, as switches. Each game records which rules it used.</p>
      ${rows}
      <button type="button" class="btn btn--quiet" data-action="reset-rules">Standard rules</button>
    </details>
    <p class="rules-note" id="rules-note" role="status" hidden></p>`;
}

/** The at-a-glance strip. */
export function stripHtml() {
  const items = value(game().setup.strip) || [];
  return `<ul class="stats" aria-label="At a glance">
      ${items.map((x) => `<li>${x.icon || ''}<div><b>${esc(x.value)}</b><span>${esc(x.label)}</span></div></li>`).join('\n      ')}
    </ul>`;
}

/** The whole landing / setup page. `levels` is bots.botLevels(); `setup` the form defaults; `message` an error. */
export function landingHtml(levels, setup = defaultSetup(), message = '') {
  const { identity, setup: page } = game();
  const seats = Array.from({ length: identity.maxSeats }, (_, i) => seatFieldset(i, levels, setup)).join('');
  const radios = identity.playerCounts.map((n) => `<label class="seg"><input type="radio" name="players" value="${n}"${setup.players === n ? ' checked' : ''}${identity.playerCounts.length === 1 ? ' tabindex="-1"' : ''}><span>${n} players</span></label>`).join('');
  const book = identity.rulebookUrl
    ? `\n        <a class="linkbtn" href="${esc(identity.rulebookUrl)}" target="_blank" rel="noopener" data-action="rulebook">Rule book</a>`
    : '';
  const extra = typeof page.extraSectionsHtml === 'function' ? `\n    ${page.extraSectionsHtml()}` : '';
  const fields = typeof page.extraFieldsHtml === 'function' ? `\n        ${page.extraFieldsHtml(setup)}` : '';
  // kit 2.2, one seat: the count and the seat's own controls stay in the form but off the page; the seat shows only when the
  // game has fields of its own in it (setup.seatFieldsHtml)
  const solo = isSolo();
  const noSeats = solo && typeof page.seatFieldsHtml !== 'function';
  const hint = solo ? '' : '\n        <p class="hint">Set every seat to a bot to watch a game. With two or more humans you pass the device, and a cover hides each hand between turns.</p>';
  const watch = solo
    ? 'title="A bot plays a whole game while you watch">Watch the bot'
    : 'title="Every seat becomes a bot and plays a whole game while you watch">Watch the bots';
  return `<div class="landing">
    <nav class="topnav" aria-label="Site">
      <span class="topnav__brand">${esc(identity.name)}</span>
      <span class="topnav__links" id="topnav-links">
        <button type="button" class="linkbtn" data-action="open-rules">How to play</button>${book}
        <button type="button" class="linkbtn" data-action="open-stats">Stats</button>
      </span>
    </nav>
    <header class="hero">
      ${page.heroHtml()}
      <h1 class="sr-only">${esc(identity.name)}</h1>
      <div class="hero__text">
        <p class="hero__hook">${esc(identity.tagline)}</p>
        <p class="hero__sub">${esc(value(page.subLine))}</p>
      </div>
    </header>
    ${stripHtml()}
    <section class="panel setup-panel" aria-labelledby="setup-title">
      <h2 id="setup-title">Set up a game</h2>
      <form id="setup-form" novalidate>
        <fieldset class="players${identity.playerCounts.length === 1 ? ' players--fixed' : ''}"${solo ? ' hidden' : ''}><legend>Players</legend><div class="segs">${radios}</div></fieldset>
        <div class="setup__seats"${noSeats ? ' hidden' : ''}>${seats}</div>${fields}${hint}
        <label class="check"><input type="checkbox" name="autoPlayForced" id="autoPlayForced"${setup.autoPlayForced ? ' checked' : ''}><span><b>Play forced cards for me</b><small>When you have only one card you are allowed to play, play it automatically. Leave this off while you learn which cards are legal.</small></span></label>
        ${rulesPanelHtml(setup)}
        <p class="form-msg" role="alert">${esc(message)}</p>
        <div class="setup__buttons">
          <button type="submit" class="btn btn--primary btn--big" id="start">Start game</button>
          <button type="button" class="btn" id="watch" data-action="watch" ${watch}</button>
        </div>
      </form>
    </section>
    <section class="panel" id="how" aria-labelledby="how-title">
      <h2 id="how-title">How to play</h2>
      <div id="how-body" data-code="${esc(safeCode(setup))}">${page.howToPlayHtml(setup.rules)}</div>
    </section>${extra}
    <footer class="footer">
      <span><b>Game design: Dean Morris</b> &middot; Wombat Game Factory &middot; London, UK</span>
      <span>${esc(identity.footer)}</span>
    </footer>
  </div>`;
}

// ---------- form helpers ----------

/** Reads the form into a setup object (never throws). With setup.readExtras it carries `extras`; without it, no such key. */
export function readSetup(form) {
  const { identity, engine, setup: page } = game();
  const v = (n) => (form.elements[n] ? form.elements[n].value : '');
  const checked = form.querySelector('input[name="players"]:checked');
  const players = checked ? Number(checked.value) : (isSolo() ? 1 : 4);
  const seats = Array.from({ length: identity.maxSeats }, (_, i) => ({ type: v(`type${i}`) || (i === 0 ? 'human' : 'easy'), name: v(`name${i}`).trim() }));
  const rules = {};
  for (const def of engine.VARIANTS) rules[def.name] = v(`rule-${def.name}`) || def.default;
  const auto = form.elements.autoPlayForced;
  const out = { players, seats, rules, autoPlayForced: !!(auto && auto.checked) };
  if (typeof page.readExtras === 'function') {
    try { out.extras = page.readExtras(form) || {}; } catch { out.extras = {}; }
  }
  return out;
}

/** The Playtest switches of a setup in words: the game's ui.rulesText, else the rules code. No closing full stop. */
function rulesWords(setup, code) {
  const { ui } = game();
  const text = typeof ui.rulesText === 'function' ? String(ui.rulesText(setup.rules) || '') : '';
  return text ? text.replace(/\.$/, '') : code;
}

/**
 * Shows only the seats and rule rows that apply, keeps the "non-standard rules" summary and note honest, and redraws
 * How to play (#how-body, beside the form on the landing page) when the rules code changes.
 */
export function syncSetupForm(form) {
  const { ui, engine, setup: page } = game();
  if (typeof page.syncExtras === 'function') {
    try { page.syncExtras(form); } catch { /* the kit's own fields below still sync */ }
  }
  const setup = readSetup(form);
  form.querySelectorAll('fieldset.seatform').forEach((fs) => { fs.hidden = Number(fs.dataset.seat) >= setup.players; });
  form.querySelectorAll('.rule[data-only-for]').forEach((row) => {
    row.hidden = !row.dataset.onlyFor.split(',').map(Number).includes(setup.players);
  });
  const code = safeCode(setup);
  const words = rulesWords(setup, code);
  const inWords = typeof ui.rulesText === 'function';
  const summary = form.querySelector('#rules-summary');
  const note = form.querySelector('#rules-note');
  if (summary) summary.textContent = code === 'std' ? 'standard' : `non-standard: ${words}`;
  if (note) {
    note.hidden = code === 'std';
    if (code === 'std') note.textContent = '';
    else if (inWords) note.textContent = `Playtest rules are on (${words}). This is not the standard game, and the result is recorded with these rules.`;
    else note.textContent = `Non-standard rules are on (${code}). This is a playtest game, not the standard rules, and the result is recorded with these rules.`;
  }
  const root = typeof form.closest === 'function' ? form.closest('.landing') : null;
  const how = root ? root.querySelector('#how-body') : null;
  if (how && how.dataset.code !== code) {
    try { how.innerHTML = page.howToPlayHtml(engine.resolveVariants(setup.rules)); how.dataset.code = code; } catch { /* keep what is shown */ }
  }
}

/** The rules code for a setup, 'std' when standard. Never throws. */
export function safeCode(setup) {
  const { engine } = game();
  try { return engine.rulesCode(engine.resolveVariants(setup.rules), setup.players); } catch { return 'std'; }
}

/** Typed names made unique (case-insensitive): two "Harbour"s become "Harbour" and "Harbour 2". */
export function uniqueNames(names) {
  const seen = new Map();
  return names.map((n) => {
    if (!n) return n;
    const key = n.toLowerCase();
    const k = (seen.get(key) || 0) + 1;
    seen.set(key, k);
    return k === 1 ? n : `${n} ${k}`;
  });
}

/** How many humans a setup seats (over the seats in play only). */
export function humanCount(setup) {
  return setup.seats.slice(0, setup.players).filter((s) => s.type === 'human').length;
}

/** Watch the bots: the same setup with every seat a bot, Medium when it is offered, else Easy. */
export function watchBots(setup, levels) {
  const level = levels.some((l) => l.id === 'medium' && l.offered !== false) ? 'medium' : 'easy';
  return { ...setup, seats: setup.seats.map((s) => ({ ...s, type: level })) };
}
