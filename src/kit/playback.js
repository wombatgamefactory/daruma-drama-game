// playback.js - the frame queue: one action's frames shown one after another over the table, each held for its
// `hold` (scaled by the speed setting), a deal-end modal that waits for Continue, a click that skips a pause, and the
// Normal / Fast / Instant speeds. Kit file: never edited in a game.
//
// No DOM and nothing read from the game at load. The page gives it four callbacks:
//
//   const playback = createPlayback({
//     delay: delayFromQuery(location.search),   // ms per bot decision at Normal (default 800; ?botdelay=)
//     modal: () => true,                        // modal mode: a frame with `modal` waits for Continue (phase mode: false)
//     alive: () => !!ctl,                       // false once the session has ended (the loop stops)
//     show: (frame, isModal) => {},             // draw this frame (called for a frame that holds, or a modal)
//     log: (frame) => {},                       // add the frame's log lines (called for every frame, in order)
//     modalAuto: () => Infinity,                // how long a modal waits by itself: Infinity with a human seated
//     afterModal: (frame) => {},                // a modal was closed (the page calls dealEndClosed(ctl): GF14)
//     finish: () => {},                         // the queue is empty: back to the live table
//   });
//   playback.push(frames);   playback.wake();   playback.resolveModal();   playback.reset();   playback.cycleSpeed();
//
// The frame contract (what is read here): frame.hold (ms at Normal speed, Infinity only on a modal frame) and frame.modal.

/** The speed every `hold` is written for: a frame's hold is scaled by delay / NORMAL_MS. */
export const NORMAL_MS = 800;

/** The bot delay from a query string (`?botdelay=0..5000`), or `fallback` when it has none. */
export function delayFromQuery(search, fallback = NORMAL_MS) {
  const params = new URLSearchParams(search || '');
  return params.has('botdelay') ? Math.max(0, Math.min(5000, Number(params.get('botdelay')) || 0)) : fallback;
}

/** The first seed from a query string (`?seed=`), or null: the page then draws a random seed per game. */
export function seedFromQuery(search) {
  const params = new URLSearchParams(search || '');
  return params.has('seed') ? Number(params.get('seed')) || 1 : null;
}

/** The three speeds for a given Normal delay. */
export function speedsFor(normal) {
  return [{ label: 'Normal', ms: normal }, { label: 'Fast', ms: Math.round(normal * 0.4) }, { label: 'Instant', ms: 0 }];
}

/** How long a deal-end modal waits by itself: for ever with a human at the table, else a scaled pause. */
export function modalAutoMs(humans, delay) {
  return humans ? Infinity : Math.max(600, 4500 * (delay / NORMAL_MS));
}

/**
 * GF14: a deal end has been closed (the modal dismissed, or the continue action about to be sent). With two or more
 * humans nobody knows who holds the device now, so the next human to act must get a pass-the-device cover.
 * Returns true when it forgot the shown hand.
 */
export function dealEndClosed(ctl) {
  if (!ctl || !Array.isArray(ctl.humanSeats) || ctl.humanSeats.length < 2) return false;
  ctl.forgetReveal();
  return true;
}

export function createPlayback({
  delay = NORMAL_MS, modal = () => true, alive = () => true, show = () => {}, log = () => {},
  modalAuto = () => Infinity, afterModal = () => {}, finish = () => {},
} = {}) {
  const speeds = speedsFor(delay);
  let speedIdx = 0;
  let botDelay = delay;
  let queue = [];
  let running = false;
  let generation = 0; // reset() starts a new one, which stops a loop that is still waiting
  let waiter = null;
  let modalResolve = null;

  function wait(ms) {
    return new Promise((resolve) => {
      const done = () => { clearTimeout(timer); waiter = null; resolve(); };
      const timer = setTimeout(done, ms);
      waiter = { resolve: done };
    });
  }
  function modalWait(auto) {
    return new Promise((resolve) => {
      const done = () => { clearTimeout(timer); modalResolve = null; resolve(); };
      const timer = auto === Infinity ? 0 : setTimeout(done, auto);
      modalResolve = done;
    });
  }

  async function run() {
    if (running) return;
    running = true;
    const mine = generation;
    const live = () => mine === generation && alive();
    while (queue.length && live()) {
      const f = queue.shift();
      const isModal = !!f.modal && modal();
      log(f, isModal);
      if (f.hold > 0 || isModal) show(f, isModal);
      if (isModal) {
        // A human reads the deal end and clicks on; with only bots playing it moves on by itself.
        await modalWait(modalAuto());
        if (live()) afterModal(f);
      } else if (f.hold > 0 && botDelay > 0) {
        await wait(f.hold * (botDelay / NORMAL_MS));
      }
    }
    if (!live()) { if (mine === generation) running = false; return; }
    running = false;
    finish();
  }

  return {
    /** Queue the frames of one action and start the loop if it is idle. */
    push(frames) {
      queue.push(...frames);
      if (!running) run();
    },
    /** Skip the pause being waited out (a click on the table, or a change of speed). */
    wake() { if (waiter) waiter.resolve(); },
    /** Close the deal-end modal being waited on (Continue). True if there was one. */
    resolveModal() {
      if (!modalResolve) return false;
      modalResolve();
      return true;
    },
    /** Drop everything queued and stop the loop (a session ended). */
    reset() {
      generation += 1;
      queue = [];
      if (waiter) waiter.resolve();
      if (modalResolve) modalResolve();
      running = false;
    },
    isRunning: () => running,
    waitingForModal: () => modalResolve !== null,
    /** The ms per bot decision now (every hold scales with it). */
    delay: () => botDelay,
    speedLabel: () => speeds[speedIdx].label,
    /** Normal, then Fast, then Instant, then Normal again. */
    cycleSpeed() {
      speedIdx = (speedIdx + 1) % speeds.length;
      botDelay = speeds[speedIdx].ms;
      if (waiter) waiter.resolve();
      return speeds[speedIdx];
    },
  };
}
