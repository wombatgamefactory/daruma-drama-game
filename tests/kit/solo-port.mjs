// solo-port.mjs - a TEST-ONLY port that narrows the demo to ONE seat and gives it a game that can be lost, so the kit can
// prove kit 2.2's solo fields. Kit file; the demo's own port.js is never touched. It imports nothing: the scratch site's
// port.js (fixtures/solo-site-port.js) imports it in the browser and in the bot Worker.
//
// The one seat plays its deal alone, so it takes every trick (8 of them). The game is won by reaching a target of tricks,
// 9 to start with: lost first, then "Try again" asks for 8 and is won.
//
// soloPort(real) returns the demo's groups with:
//   identity                  playerCounts [1], maxSeats 1
//   engine                    startGame reads extras.target into state.solo; a finished game short of it has no winner
//   ui.gameEndText, nextGame, onGameEnd
//   setup.extraFieldsHtml, readExtras, onAction    a target select and a button that puts it back
//   bugReport.seatView        true: the cards out of play are hidden from the player
// What it saw is kept in globalThis.__kitSolo (soloProbe()), so a Node test and a page can both read it.

export const TARGET = 9;

export function soloProbe() {
  if (!globalThis.__kitSolo) globalThis.__kitSolo = { ends: [], resets: 0, asked: 0 };
  return globalThis.__kitSolo;
}

const targetOf = (setup) => (setup && setup.extras && setup.extras.target) || TARGET;
const field = (form, name) => (form && form.elements && form.elements[name] ? form.elements[name].value : '');

export function soloPort(real) {
  const R = { engine: real.engine, setup: real.setup || {}, ui: real.ui || {} };
  const engine = {
    ...R.engine,
    startGame(args) {
      const { extras, ...rest } = args;
      const out = R.engine.startGame(rest);
      out.state.solo = { target: (extras && extras.target) || TARGET };
      return out;
    },
    applyAction(state, action, opts) {
      const events = opts === undefined ? R.engine.applyAction(state, action) : R.engine.applyAction(state, action, opts);
      if (state.phase === 'over' && state.result && state.solo && state.result.winningScore < state.solo.target) {
        state.result = { ...state.result, winners: [] };
        for (const ev of events) if (ev.type === real.deal.events.gameEnd) ev.winners = [];
      }
      return events;
    },
    describeEvent(ev, names) {
      if (ev.type === real.deal.events.gameEnd) return `${ev.winners.length ? 'Target reached' : 'Target missed'}: ${ev.winningScore} tricks.`;
      return R.engine.describeEvent(ev, names);
    },
  };
  const ui = {
    ...R.ui,
    gameEndText(vm) {
      const res = vm.state.result;
      const won = res.winners.length > 0;
      return { kicker: won ? 'Target reached' : 'Target missed', headline: won ? 'You made it' : 'Not this time', line: `${res.winningScore} tricks taken, ${vm.state.solo.target} needed.`, won };
    },
    nextGame(state, setup) {
      soloProbe().asked++;
      const won = state.result.winners.length > 0;
      return { label: won ? 'Next target' : 'Try again', extras: { ...(setup.extras || {}), target: state.solo.target + (won ? 1 : -1) } };
    },
    onGameEnd(state, info) {
      soloProbe().ends.push({ human: info.human, target: state.solo.target, won: state.result.winners.length > 0, extras: info.extras || null });
    },
  };
  const setup = {
    ...R.setup,
    extraFieldsHtml(s) {
      const mine = typeof R.setup.extraFieldsHtml === 'function' ? `${R.setup.extraFieldsHtml(s)}\n        ` : '';
      const options = Array.from({ length: 12 }, (_, i) => i + 1).map((n) => `<option value="${n}"${n === targetOf(s) ? ' selected' : ''}>${n}</option>`).join('');
      return `${mine}<fieldset class="kit-solo" id="kit-solo-fields"><legend>Target</legend><label class="field"><span>Tricks to take</span><select name="kit-solo-target">${options}</select></label><button type="button" class="btn btn--quiet" data-action="setup-action" data-name="kit-solo-reset">Put the target back</button> <small id="kit-solo-resets">Put back ${soloProbe().resets} times</small></fieldset>`;
    },
    readExtras(form) {
      const mine = typeof R.setup.readExtras === 'function' ? R.setup.readExtras(form) || {} : {};
      return { ...mine, target: Number(field(form, 'kit-solo-target')) || TARGET };
    },
    onAction(name, s) {
      if (name !== 'kit-solo-reset') return false;
      soloProbe().resets++;
      return { extras: { ...(s.extras || {}), target: TARGET } };
    },
  };
  return {
    ...real,
    identity: { ...real.identity, playerCounts: [1], maxSeats: 1 },
    engine,
    ui,
    setup,
    bugReport: { ...real.bugReport, seatView: true },
  };
}
