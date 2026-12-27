// app.js - the page shell: the one module script index.html loads. Kit file: never edited in a game.
//
// It composes the kit's modules and reaches the game only through adapter.js:
//   boot         analytics abandon tracking, the bug reporter, the image fallback, the art manifest, body[data-ready]
//   sessions     the seed (?seed counts up per game), the controller, the hooks, Quit with a confirm, Play again,
//                Change setup, Watch the bots
//   playback     the game's frames (ui.buildFrames) through playback.js, the speed control, a click on the table
//                (.area-centre) skips a pause, both deal-end modes (a modal frame, or a resting engine phase)
//   render       the setup page (landing.js), the pass-and-play cover, or the game screen: top bar, rules flag,
//                .game[data-busy] > .col.col--main > ui.tableHtml + ui.handBoxHtml, ui.sideHtml, and the overlay
//   hints        the #preview line under the hand, from the kit's view-model (hints on an all-manual copy, GF3),
//                hover, focus and touch (GF4: touch is the last pointer, not only the media query; GF5: a tapped
//                card is armed only for its own turn), and ui.onPreview for the game's own marks
//   input        click routing on data-action, the setup form, Escape, arrows / Home / End in the hand, the Tab trap,
//                focus into overlays (focus.js) and back to the hand for a keyboard player (GF8)
//   bots         one decision at a time through the Worker (bot-driver.js), paced by the speed, six attempts
//   GF14         when a deal end closes with two or more humans seated, the next human to act gets a cover
//   kit 2.1      optional port fields: setup extras (setup.readExtras) handed to the session; per-turn options
//                ([data-action="option"][data-option] buttons flip ui.options, cleared after every action) and
//                engine.cardAction(state, seat, card, options) for the action a card click sends; ui.onFrame(root, vm)
//                after every render of the game screen
//   kit 2.2      optional port fields: ui.nextGame(state, setup) is asked once per finished game for the words on "Play
//                again" and the next setup's extras (Play again, and Change setup from that finished game, use them);
//                a [data-action="setup-action"][data-name] button on the setup page calls setup.onAction(name, setup) and, when
//                that answers, the setup page is redrawn where it stands (ui.gameEndText and ui.onGameEnd: overlays.js, hooks.js)
//
// Every part is a separately exported kit module, so a game that cannot use this file can still compose them in a
// thin main.js of its own (the fallback; see README.md). Importing this file in Node does nothing: boot() runs only
// when there is a document with #app.

import { game } from './adapter.js';
import { createController } from './controller.js';
import { createBotDecider } from './bot-driver.js';
import { loadManifest, installImageFallback } from './assets.js';
import * as analytics from './analytics.js';
import { installBugReporter, logEvent } from './bug-report.js';
import { createHooks, hasStarted } from './hooks.js';
import { createPlayback, delayFromQuery, seedFromQuery, modalAutoMs, dealEndClosed } from './playback.js';
import { makeVm } from './viewmodel.js';
import { topbarHtml, rulesFlagHtml, coverHtml, dealEndFrameHtml, gameEndFrameHtml, endBarHtml } from './overlays.js';
import { createDialogs } from './dialogs.js';
import { overlayKey, focusOverlay, trapTab, trackKeyboard } from './focus.js';
import { landingHtml, syncSetupForm, readSetup, defaultSetup, uniqueNames, safeCode, watchBots } from './landing.js';

/** "The hand had focus" and "what to focus on your turn" (design defaults; ui.focus is reserved). */
export const HAND_FOCUS = '.hand, .decision';
export const FIRST_FOCUS = '.hand .card.is-legal, .decision .btn--primary';
/** A click inside this element skips a playback pause (ui.skipTarget is reserved). */
export const SKIP_TARGET = '.area-centre';

/** Starts the page. Called once, at the bottom of this file, when the page has a document with #app. */
export function boot(doc = document) {
  const G = game();
  const modalMode = G.dealEndMode === 'modal';
  const endPhase = modalMode ? null : G.deal.endPhase;

  if (/\{\{/.test(doc.title)) doc.title = G.identity.name; // before the init tool has filled the page in

  const app = doc.getElementById('app');
  const dialogRoot = doc.getElementById('dialog-root');
  const live = doc.getElementById('live');
  const body = doc.body;

  // Touch: a device with no hover, or any device whose last pointer press was a finger (a touch laptop, a tablet
  // with a mouse). On touch a first tap on a card previews it and a second tap plays it (GF4).
  const coarseMedia = typeof matchMedia === 'function' && matchMedia('(hover: none)').matches;
  let touchSeen = false;
  const isCoarse = () => coarseMedia || touchSeen;

  const hooks = createHooks();
  const decider = createBotDecider();
  let seedCounter = seedFromQuery(location.search);

  let ctl = null; // the running session's controller, or null on the landing page
  let lastSetup = defaultSetup();
  let setupMessage = '';
  let pump = null; // { stamp, sid, cancelled }: the bot turn being played
  let sid = 0; // session counter
  let nextUp = { sid: -1, value: null }; // kit 2.2: ui.nextGame's answer for the finished game of session `sid`
  let processedEvents = null;
  let shownBoard = null; // the table as last shown (equals ui.boardFromState once playback has finished)
  let logEntries = [];

  const ui = {
    selected: null, // touch screens: the card tapped once
    preview: null, // the card whose hint is on show
    note: '', // refusal text under the hand
    endClosed: false, // "Look at the table" closed the game-end panel
    wantHandFocus: false,
    panels: {}, // details open/closed memory
    frame: null, // the playback frame being shown, or null for the live table
    modal: null, // modal mode: the deal end waiting for Continue
    options: {}, // kit 2.1: the per-turn options a [data-action="option"] button flips; cleared after every action
    cache: { hints: new Map(), reasons: new Map(), board: null },
  };

  // True while the last input was the keyboard (so a re-render may hand focus back to the hand).
  const keyboardUser = trackKeyboard({
    onPointer: (e) => { ui.wantHandFocus = false; touchSeen = !!e && e.pointerType === 'touch'; },
  });

  const dialogs = createDialogs({
    root: dialogRoot,
    app,
    rules: () => (ctl ? ctl.state.rules : lastSetup.rules),
    onRulesOpened: hooks.onRulesOpened,
    onStatsOpened: hooks.onStatsOpened,
    onStatsExported: hooks.onStatsExported,
  });

  function addLog(entry) {
    logEntries.push(entry);
    live.textContent = entry.text;
  }

  const playback = createPlayback({
    delay: delayFromQuery(location.search),
    modal: () => modalMode,
    alive: () => !!ctl,
    log: (f, isModal) => {
      if (f.log) addLog({ text: f.log, kind: f.logKind || 'info' });
      if (isModal && typeof G.ui.dealEndLog === 'function') addLog({ text: G.ui.dealEndLog(f.modal.event, ctl.names), kind: G.deal.logKind });
    },
    show: (f, isModal) => {
      ui.frame = f;
      ui.modal = isModal ? f.modal : null;
      render();
    },
    modalAuto: () => modalAutoMs(ctl.humanSeats.length, playback.delay()),
    afterModal: () => {
      ui.modal = null;
      // Pass and play: whoever played last must not read the next hand off the same screen (GF14).
      dealEndClosed(ctl);
    },
    finish: () => {
      ui.frame = null;
      ui.modal = null;
      // Back to the live table; resync from the state in case anything ever drifted.
      shownBoard = G.ui.boardFromState(ctl.state, ctl.humanSeats);
      render();
    },
  });

  function startPlayback(events) {
    const frames = G.ui.buildFrames(shownBoard, events, ctl) || [];
    if (frames.length) shownBoard = frames[frames.length - 1].board;
    playback.push(frames);
  }

  // ---------- sessions ----------
  function freshSeed() {
    if (seedCounter !== null) return seedCounter++;
    return Math.floor(Math.random() * 2147483646) + 1; // the UI is the one place the clock-free page may draw a seed
  }

  function endSession() {
    hooks.leave();
    if (pump) pump.cancelled = true;
    pump = null;
    decider.cancelAll();
    sid += 1;
    playback.reset(); // stops a running playback loop
    ui.frame = null;
    ui.modal = null;
    ctl = null;
  }

  function startSession(setup) {
    endSession();
    const seats = setup.seats.slice(0, setup.players);
    const typed = uniqueNames(seats.map((s) => s.name));
    try {
      ctl = createController({
        seats: seats.map((s, i) => ({ type: s.type, name: typed[i] })),
        seed: freshSeed(),
        rules: { ...setup.rules },
        autoPlayForced: !!setup.autoPlayForced,
        ...(setup.extras !== undefined ? { extras: setup.extras } : {}), // kit 2.1: only a game with setup.readExtras has them
      });
    } catch (err) {
      ctl = null;
      setupMessage = err.message;
      renderLanding(setup);
      return false;
    }
    lastSetup = setup;
    setupMessage = '';
    Object.assign(ui, { selected: null, preview: null, note: '', endClosed: false, wantHandFocus: false, options: {} });
    logEntries = [];
    for (const l of ctl.log) logEntries.push({ text: l.text, kind: l.event.type === G.deal.events.start ? G.deal.logKind : 'info' });
    shownBoard = G.ui.boardFromState(ctl.state, ctl.humanSeats);
    processedEvents = ctl.lastEvents;
    ctl.subscribe(onChange);
    hooks.start(ctl);
    window.scrollTo(0, 0); // the setup page is long: a game must open at its top, not where "Start game" was
    render();
    return true;
  }

  function onChange() {
    if (!ctl) return;
    if (ctl.lastEvents !== processedEvents) {
      processedEvents = ctl.lastEvents;
      ui.note = '';
      ui.selected = null;
      ui.preview = null;
      ui.options = {}; // an option is for one decision
      hooks.events(processedEvents);
      startPlayback(processedEvents);
      return;
    }
    render();
  }

  // ---------- after a game (kit 2.2) ----------
  /** ui.nextGame's answer for the finished game on screen ({ label?, extras? }), asked once per game; null otherwise. */
  function nextOf() {
    if (!ctl || !ctl.isFinished() || typeof G.ui.nextGame !== 'function') return null;
    if (nextUp.sid !== sid) {
      let value = null;
      try { value = G.ui.nextGame(ctl.state, lastSetup); } catch (err) { logEvent('hook-failed', `ui.nextGame: ${err && err.message ? err.message : err}`); }
      nextUp = { sid, value: value && typeof value === 'object' ? value : null };
    }
    return nextUp.value;
  }
  /** The setup "Play again" starts, and "Change setup" draws: the last one, with the next extras when the game gave some. */
  function followingSetup() {
    const next = nextOf();
    return next && next.extras !== undefined ? { ...lastSetup, extras: next.extras } : lastSetup;
  }

  /** The setup page drawn again where it stands, after the game's own button changed something (setup.onAction). */
  function redrawSetup(setup, name) {
    lastSetup = setup;
    const top = window.scrollY;
    const open = !!(doc.getElementById('rules-panel') || {}).open;
    app.innerHTML = landingHtml(G.bots.botLevels(), setup, setupMessage);
    const form = doc.getElementById('setup-form');
    if (form) syncSetupForm(form);
    if (open && doc.getElementById('rules-panel')) doc.getElementById('rules-panel').open = true;
    window.scrollTo(0, top);
    const again = [...app.querySelectorAll('[data-action="setup-action"]')].find((b) => b.dataset.name === name);
    if (again) again.focus({ preventScroll: true });
  }

  function handleSetupAction(el) {
    const form = el.closest('form');
    if (!form || typeof G.setup.onAction !== 'function') return;
    const setup = readSetup(form);
    let out = null;
    try { out = G.setup.onAction(el.dataset.name, setup); } catch (err) { logEvent('hook-failed', `setup.onAction: ${err && err.message ? err.message : err}`); }
    if (out) redrawSetup(out.extras !== undefined ? { ...setup, extras: out.extras } : setup, el.dataset.name);
  }

  // ---------- landing ----------
  function renderLanding(setup = lastSetup) {
    endSession();
    body.dataset.screen = 'landing';
    body.dataset.covered = '0';
    app.innerHTML = landingHtml(G.bots.botLevels(), setup, setupMessage);
    const form = doc.getElementById('setup-form');
    if (form) syncSetupForm(form);
    window.scrollTo(0, 0);
  }

  // ---------- game screen ----------
  function buildVm() {
    const board = ui.frame ? ui.frame.board : shownBoard;
    const vm = makeVm({ ctl, ui, board, log: logEntries });
    ui.cache = { hints: vm.hints, reasons: vm.reasons, board };
    return vm;
  }

  function overlayHtml(vm, over) {
    if (modalMode && ui.modal) return dealEndFrameHtml(vm, ui.modal);
    if (!modalMode && vm.board && vm.board.phase === endPhase) {
      const frame = dealEndFrameHtml(vm, null);
      if (frame) return frame;
    }
    if (over && !ui.frame && !ui.endClosed) return gameEndFrameHtml(vm, nextOf());
    return '';
  }

  function gameHtml(vm) {
    const over = vm.state.phase === 'over';
    const overlay = overlayHtml(vm, over);
    return `${topbarHtml({ speedLabel: playback.speedLabel() })}
    <div class="game${over && ui.endClosed ? ' game--ended' : ''}" data-busy="${ui.frame ? 1 : 0}">
      ${over && ui.endClosed && !ui.frame ? endBarHtml(vm, nextOf()) : ''}
      ${rulesFlagHtml(vm)}
      <div class="col col--main">
        ${G.ui.tableHtml(vm)}
        ${G.ui.handBoxHtml(vm)}
      </div>
      ${G.ui.sideHtml(vm)}
    </div>${overlay}`;
  }

  function render() {
    if (!ctl) return;
    body.dataset.screen = 'game';
    const st = ctl.state;
    const hadOverlay = overlayKey(app);
    const active = doc.activeElement;
    const hadHandFocus = !!(active && active.closest && active.closest(HAND_FOCUS));

    if (!ui.frame && !ui.modal && ctl.needsHandoff() && st.phase !== 'over') {
      // Pass-and-play: no hand, trick or log stays in the DOM until the next human confirms.
      app.innerHTML = coverHtml({ names: ctl.names }, st.toAct);
      body.dataset.covered = '1';
      focusOverlay(app, hadOverlay);
      return;
    }

    body.dataset.covered = '0';
    const vm = buildVm();
    // GF5: a card tapped once is armed only for the turn it was tapped in (and only while it is still in the hand).
    if (ui.selected && (!vm.myTurn || !vm.hand || !vm.hand.includes(ui.selected))) {
      ui.selected = null;
      if (vm.ui && typeof vm.ui === 'object') vm.ui.selected = null;
    }
    app.innerHTML = gameHtml(vm);
    refreshPreview();
    if (typeof G.ui.onFrame === 'function') { // kit 2.1: the game's own effects on what was just drawn (a token sliding, a card turning)
      try { G.ui.onFrame(app, vm); } catch (err) { logEvent('hook-failed', `ui.onFrame: ${err && err.message ? err.message : err}`); }
    }
    focusOverlay(app, hadOverlay);
    if (hadHandFocus && keyboardUser()) ui.wantHandFocus = true;
    if ((hadHandFocus || ui.wantHandFocus) && vm.myTurn && !isCoarse()) {
      const first = app.querySelector(FIRST_FOCUS);
      if (first) first.focus({ preventScroll: true });
      ui.wantHandFocus = false;
    }
    body.dataset.busy = ui.frame ? '1' : '0';
    if (!ui.frame) pumpBots();
  }

  // ---------- hints (hover / focus / tap) ----------
  const previewHint = () => (isCoarse() ? 'Tap a card to see what it would do. Tap it again to play it.' : 'Hover or focus a card to see what it would do.');

  /** Fills the hint line under the hand without re-rendering the screen, and lets the game mark its own parts. */
  function refreshPreview() {
    const text = app.querySelector('#preview');
    if (!text || !ctl) return;
    const { hints, reasons } = ui.cache;
    const card = ui.preview || ui.selected;
    let msg = '';
    if (card && reasons.has(card)) {
      const reason = reasons.get(card);
      if (reason) msg = reason;
      else msg = G.ui.previewText(hints.get(card), ctl.names);
    } else if (reasons.size) msg = previewHint();
    text.textContent = msg;
    text.classList.toggle('preview--on', !!(card && msg));
    if (typeof G.ui.onPreview === 'function') {
      const hint = card && reasons.has(card) && !reasons.get(card) ? hints.get(card) : null;
      try { G.ui.onPreview(hint || null, app, { names: ctl.names }); } catch (err) { logEvent('hook-failed', `ui.onPreview: ${err && err.message ? err.message : err}`); }
    }
    app.querySelectorAll('.hand .card.is-selected').forEach((el) => el.classList.remove('is-selected'));
    if (card && isCoarse()) {
      const el = app.querySelector(`.hand .card[data-card="${card}"]`);
      if (el && ui.selected === card) el.classList.add('is-selected');
    }
  }

  function setPreview(card) {
    ui.preview = card;
    refreshPreview();
  }

  // ---------- playing ----------
  function handleCard(card) {
    if (!ctl || ui.frame) return;
    const st = ctl.state;
    const seat = st.toAct;
    if (seat === null || seat === undefined || !ctl.isHumanTurn() || !G.engine.CARD_PHASES.includes(st.phase)) return;
    if (ui.cache.reasons.size === 0) return;
    const reason = G.engine.getPlayBlockReason(st, seat, card);
    if (reason) { ui.selected = null; ui.preview = null; ui.note = reason; logEvent('refused-click', reason); render(); return; }
    if (isCoarse() && ui.selected !== card) { // first tap on a touch screen previews
      ui.selected = card;
      ui.note = '';
      refreshPreview();
      return;
    }
    let action = { type: 'play', card };
    if (typeof G.engine.cardAction === 'function') { // kit 2.1: the game says what a click on this card sends
      try { action = G.engine.cardAction(st, seat, card, { ...ui.options }); } catch (err) {
        logEvent('hook-failed', `engine.cardAction: ${err && err.message ? err.message : err}`);
        ui.note = 'That card could not be played. Please report this.';
        render();
        return;
      }
    }
    const res = ctl.play(action);
    if (!res.ok) { ui.note = res.error; render(); }
  }

  /** kit 2.1: a [data-action="option"][data-option="<name>"] button flips ui.options[name] for the human to act; the game draws it from vm.ui.options. */
  function handleOption(name, el) {
    if (!ctl || ui.frame || !name || !ctl.isHumanTurn() || ctl.isDealEnd()) return;
    const hadFocus = doc.activeElement === el;
    ui.options = { ...ui.options, [name]: !ui.options[name] };
    ui.note = '';
    render();
    if (hadFocus) { // the redraw replaced the button: keep a keyboard player's place on it
      const again = [...app.querySelectorAll('[data-action="option"]')].find((b) => b.dataset.option === name);
      if (again) again.focus({ preventScroll: true });
    }
  }

  /** A decision that is not a card: the action arrives as JSON in data-decision. */
  function handleDecide(json) {
    if (!ctl || ui.frame) return;
    if (ctl.state.toAct === null || !ctl.isHumanTurn()) return;
    let action;
    try { action = JSON.parse(json); } catch { return; }
    const res = ctl.play(action);
    if (!res.ok) { ui.note = res.error; render(); }
  }

  /** Continue at a deal end: closes the modal (modal mode) or sends the continue action (phase mode). */
  function handleContinue() {
    if (keyboardUser()) ui.wantHandFocus = true; // GF8: a keyboard player keeps the hand's focus into the next deal
    if (modalMode) { playback.resolveModal(); return; }
    if (!ctl || ui.frame || !ctl.isDealEnd() || !ctl.isHumanTurn()) return;
    dealEndClosed(ctl); // GF14 (the controller does the same when it applies the continue action)
    const res = ctl.play({ ...G.deal.continueAction });
    if (!res.ok) { ui.note = res.error; render(); }
  }

  // ---------- bots ----------
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function pumpBots() {
    if (!ctl || ui.frame || playback.isRunning() || !ctl.isBotTurn()) return;
    let task = ctl.botTask();
    if (pump && pump.sid === sid && pump.stamp === task.stamp && !pump.cancelled) return;
    if (pump) pump.cancelled = true;
    const me = ctl;
    const p = { stamp: task.stamp, sid, cancelled: false };
    pump = p;
    (async () => {
      let pace = sleep(playback.delay()); // ~0.8 s per bot decision, counted from the start of its turn
      for (let attempt = 0; attempt < 6; attempt++) {
        const result = await decider.decide(task);
        body.dataset.botMode = decider.mode;
        await pace;
        pace = Promise.resolve();
        if (p.cancelled || ctl !== me) return;
        // This question is answered, so its pump is retired BEFORE the answer is applied: applying calls onChange, which
        // can draw the screen and call pumpBots at once, and a free action leaves the next question with the same stamp.
        if (pump === p) pump = null;
        const out = me.applyBotResult(task, result);
        if (out === 'stale') return;
        if (out) return; // applied: onChange started the playback and will ask for the next turn
        if (pump === null) pump = p; // refused (nothing was applied or drawn): still this pump's question, so no second one starts
        task = me.botTask(); // refused: ask again (the failure cap guarantees this ends)
        if (!task) return;
      }
    })();
  }

  // ---------- the setup form ----------
  function variantChanged(name, value) {
    hooks.onVariantChange({ name, value, players: lastSetup.players, rules: { ...lastSetup.rules }, rulesCode: safeCode(lastSetup) });
  }

  // ---------- events ----------
  doc.addEventListener('click', (e) => {
    if (dialogs.handleClick(e)) return; // the dialogs' own actions (open, close, export, clear) and a click on the backdrop
    if (ui.frame && !ui.modal && e.target.closest && e.target.closest(SKIP_TARGET)) playback.wake(); // click the table to skip a pause
    const el = e.target.closest && e.target.closest('[data-action]');
    if (!el) return;
    switch (el.dataset.action) {
      case 'play': handleCard(el.dataset.card); break;
      case 'decide': handleDecide(el.dataset.decision); break;
      case 'reveal': if (ctl) { ui.options = {}; ctl.reveal(Number(el.dataset.seat)); } break;
      case 'option': handleOption(el.dataset.option, el); break;
      case 'continue': handleContinue(); break;
      case 'again': startSession(followingSetup()); break;
      case 'new': setupMessage = ''; lastSetup = followingSetup(); renderLanding(lastSetup); break;
      case 'quit':
        if (hasStarted(ctl) && typeof window.confirm === 'function' && !window.confirm('Leave this game and go back to setup? The game in progress will be lost.')) break;
        setupMessage = '';
        lastSetup = followingSetup();
        renderLanding(lastSetup);
        break;
      case 'review': ui.endClosed = true; render(); break;
      case 'show-end': ui.endClosed = false; render(); break;
      case 'speed':
        playback.cycleSpeed();
        if (ctl) render();
        break;
      case 'watch': {
        const form = el.closest('form');
        if (!form) break;
        const setup = watchBots(readSetup(form), G.bots.botLevels());
        setup.seats.forEach((s, i) => { if (form.elements[`type${i}`]) form.elements[`type${i}`].value = s.type; });
        syncSetupForm(form);
        setupMessage = '';
        startSession(readSetup(form));
        break;
      }
      case 'reset-rules': {
        const form = el.closest('form');
        if (form) {
          for (const v of G.engine.VARIANTS) if (form.elements[`rule-${v.name}`]) form.elements[`rule-${v.name}`].value = G.engine.DEFAULT_RULES[v.name];
          syncSetupForm(form);
          lastSetup = readSetup(form);
          variantChanged(null, null);
        }
        break;
      }
      case 'setup-action': handleSetupAction(el); break; // kit 2.2: the game's own button on the setup page
      case 'rulebook': hooks.onRulesOpened('pdf'); break; // the link itself opens the rule book
      default: break;
    }
  });

  app.addEventListener('submit', (e) => {
    if (e.target.id !== 'setup-form') return;
    e.preventDefault();
    setupMessage = '';
    startSession(readSetup(e.target));
  });

  app.addEventListener('change', (e) => {
    const form = e.target.closest && e.target.closest('#setup-form');
    if (!form) return;
    syncSetupForm(form);
    lastSetup = readSetup(form);
    const name = e.target.name || '';
    if (name.startsWith('rule-')) variantChanged(name.slice(5), e.target.value);
  });

  // The stats screen's rules filter lives in the dialog, outside #app.
  dialogRoot.addEventListener('change', (e) => { dialogs.handleChange(e); });

  // Remember which side panels the player opened or closed (a re-render must not undo it).
  app.addEventListener('toggle', (e) => {
    const d = e.target;
    if (d && d.dataset && d.dataset.panel) ui.panels[d.dataset.panel] = d.open;
  }, true);

  // Hints: pointer hover (mouse and pen only; touch uses tap-to-select) and keyboard focus.
  const cardOf = (t) => (t && t.closest ? t.closest('.hand .card[data-card]') : null);
  app.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return;
    const card = cardOf(e.target);
    if (card && card.dataset.card !== ui.preview) setPreview(card.dataset.card);
  });
  app.addEventListener('pointerout', (e) => {
    if (e.pointerType === 'touch') return;
    if (!cardOf(e.target)) return;
    if (!cardOf(e.relatedTarget)) setPreview(null);
  });
  app.addEventListener('focusin', (e) => {
    const card = cardOf(e.target);
    if (!card) ui.wantHandFocus = false;
    if (card) setPreview(card.dataset.card);
  });
  app.addEventListener('focusout', (e) => {
    if (cardOf(e.target) && !cardOf(e.relatedTarget)) setPreview(null);
  });

  doc.addEventListener('keydown', (e) => {
    if (dialogs.handleKey(e)) return;
    const card = cardOf(e.target);
    if (card && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
      const all = [...app.querySelectorAll('.hand .card[data-card]')];
      const i = all.indexOf(card);
      const j = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : Math.max(0, Math.min(all.length - 1, i + (e.key === 'ArrowRight' ? 1 : -1)));
      if (all[j]) { e.preventDefault(); all[j].focus(); }
      return;
    }
    trapTab(e, [dialogRoot, app]); // keep Tab inside whichever modal is open
  });

  // ---------- start ----------
  analytics.installAbandonTracking();
  installBugReporter(() => ({ ctl, screen: body.dataset.screen || null }));
  installImageFallback();
  loadManifest().then(() => {
    body.dataset.ready = '1';
    renderLanding(defaultSetup());
  });
}

if (typeof document !== 'undefined' && document.getElementById && document.getElementById('app')) boot(document);
