// options-port.mjs - a TEST-ONLY port that adds kit 2.1's optional fields to a game's own port, so the kit can prove them
// on any game, whether or not the game sets them. Kit file; the game's own port.js is never touched.
//
// withOptions(real) returns a port-like object: the game's own groups, plus
//   setup.seatFieldsHtml / extraFieldsHtml   a "probe" select in every seat and one for the whole game (after the game's own
//                                            fields, if it has any)
//   setup.readExtras / syncExtras            read them into extras.probe (beside the game's own extras), count each sync
//   engine.startGame                         records the extras it was given; hands the game its own extras without the probe
//   engine.cardAction                        the game's own card action (or { type: 'play', card }) with probe: true added
//                                            when the page's option 'kit-probe' is on; the probe flag is taken off again
//                                            before the game's engine sees the action (getActionBlockReason, applyAction)
//   ui.handBoxHtml                           the game's hand box plus a [data-action="option"][data-option="kit-probe"] button
//                                            on the player's own turn, drawn from vm.kitProbeOn (added by ui.vmExtra)
//   ui.previewCard                           records how many arguments it got and whether the action carried the probe
//   ui.onFrame                               counts every render of the game screen
// What it saw is kept in globalThis.__kitProbe (probe()), so a Node test and a page can both read it.
// It imports nothing: the scratch site's port.js imports it in the browser and in the bot Worker.

export const OPTION = 'kit-probe';

/** What the wrapper saw. */
export function probe() {
  if (!globalThis.__kitProbe) {
    globalThis.__kitProbe = { syncs: 0, frames: 0, frameRoots: [], starts: [], optionPlays: 0, previews: [] };
  }
  return globalThis.__kitProbe;
}
export function resetProbe() {
  globalThis.__kitProbe = null;
  return probe();
}

const field = (form, name) => (form && form.elements && form.elements[name] ? form.elements[name].value : '');
const select = (name, value, label) => `<label class="field"><span>${label}</span><select name="${name}">${['up', 'down'].map((v) => `<option value="${v}"${v === value ? ' selected' : ''}>${v === 'up' ? 'Up' : 'Down'}</option>`).join('')}</select></label>`;
const probeOf = (setup) => (setup && setup.extras && setup.extras.probe) || {};
const own = (fn, ...args) => (typeof fn === 'function' ? fn(...args) : '');

/** The game's port with kit 2.1's optional fields added (see the header). */
export function withOptions(real) {
  const R = { engine: real.engine || {}, setup: real.setup || {}, ui: real.ui || {} };
  const ownExtras = typeof R.setup.readExtras === 'function';
  const strip = (action) => {
    if (!action || typeof action !== 'object' || !action.probe) return action;
    const { probe: _p, ...rest } = action; // eslint-disable-line no-unused-vars
    return rest;
  };
  const engine = {
    ...R.engine,
    startGame(args) {
      const has = Object.prototype.hasOwnProperty.call(args, 'extras');
      probe().starts.push(has ? JSON.parse(JSON.stringify(args.extras)) : 'no extras key');
      const { extras, ...rest } = args;
      if (has && ownExtras) {
        const { probe: _p, ...mine } = extras || {}; // eslint-disable-line no-unused-vars
        return R.engine.startGame({ ...rest, extras: mine });
      }
      return R.engine.startGame(rest);
    },
    cardAction(state, seat, card, options) {
      const base = typeof R.engine.cardAction === 'function' ? R.engine.cardAction(state, seat, card, options) : { type: 'play', card };
      return options && options[OPTION] ? { ...base, probe: true } : base;
    },
    getActionBlockReason(state, action) { return R.engine.getActionBlockReason(state, strip(action)); },
    applyAction(state, action, opts) {
      if (action && action.probe) probe().optionPlays++;
      return opts === undefined ? R.engine.applyAction(state, strip(action)) : R.engine.applyAction(state, strip(action), opts);
    },
  };
  const setup = {
    ...R.setup,
    seatFieldsHtml(seat, s) {
      const mine = own(R.setup.seatFieldsHtml, seat, s);
      return `${mine}${mine ? '\n      ' : ''}${select(`kit-probe-seat${seat}`, (probeOf(s).seats || [])[seat] || 'up', 'Probe')}`;
    },
    extraFieldsHtml(s) {
      const mine = own(R.setup.extraFieldsHtml, s);
      return `${mine}${mine ? '\n        ' : ''}<fieldset class="kit-probe" id="kit-probe-fields"><legend>Probe</legend>${select('kit-probe-mode', probeOf(s).mode || 'up', 'Probe mode')}</fieldset>`;
    },
    readExtras(form) {
      const mine = ownExtras ? R.setup.readExtras(form) || {} : {};
      const seats = Array.from({ length: (real.identity && real.identity.maxSeats) || 0 }, (_, i) => field(form, `kit-probe-seat${i}`) || 'up');
      return { ...mine, probe: { mode: field(form, 'kit-probe-mode') || 'up', seats } };
    },
    syncExtras(form) {
      if (typeof R.setup.syncExtras === 'function') R.setup.syncExtras(form);
      probe().syncs++;
    },
  };
  const ui = {
    ...R.ui,
    vmExtra(vm, ctx) {
      const mine = typeof R.ui.vmExtra === 'function' ? R.ui.vmExtra(vm, ctx) || {} : {};
      return { ...mine, kitProbeOn: !!((ctx.ui && ctx.ui.options) || {})[OPTION] };
    },
    handBoxHtml(vm) {
      const box = R.ui.handBoxHtml(vm);
      if (!vm.myTurn) return box;
      const on = !!vm.kitProbeOn;
      return `${box}<button type="button" class="btn btn--quiet kit-probe-option${on ? ' is-on' : ''}" data-action="option" data-option="${OPTION}" aria-pressed="${on}">Probe ${on ? 'on' : 'off'}</button>`;
    },
    previewCard(sim, card, ...more) {
      probe().previews.push({ args: 2 + more.length, probe: !!(more[0] && more[0].probe) });
      if (probe().previews.length > 400) probe().previews.splice(0, 200);
      return more.length ? R.ui.previewCard(sim, card, ...more) : R.ui.previewCard(sim, card);
    },
    onFrame(root, vm) {
      if (typeof R.ui.onFrame === 'function') R.ui.onFrame(root, vm);
      const p = probe();
      p.frames++;
      if (p.frameRoots.length < 5) p.frameRoots.push(`${root && root.id}:${vm && vm.board ? 'board' : 'no board'}`);
    },
  };
  return { ...real, engine, setup, ui };
}
