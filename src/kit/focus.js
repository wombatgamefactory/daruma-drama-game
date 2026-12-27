// focus.js - where keyboard focus goes when an overlay appears, the Tab trap inside a modal, and whether the last
// input was the keyboard. Kit file: never edited in a game. It touches the DOM only inside its functions, and
// reads nothing from the game.
//
// GF7 (overlay focus), merged from three games' versions:
//   * an overlay's key is its data-overlay value, and for the pass-and-play cover also its seat ('cover:2'), so each
//     hand-off to a different player takes focus;
//   * focus is recovered when a re-render has left it on <body>;
//   * the target is [data-autofocus] if the overlay has one, else its primary button.
// The kit writes the cover and both end frames itself (overlays.js), so it also sets these attributes.

const OVERLAY = '.overlay, .cover';

/**
 * Which overlay is on screen inside `root`: its data-overlay value ('hand', 'end', ...), 'cover:<seat>' for the
 * pass-and-play cover, 'overlay' / 'cover' for one without the attribute, or '' for none. Call it before a
 * re-render and pass the result to focusOverlay() after it.
 */
export function overlayKey(root) {
  const el = root && root.querySelector ? root.querySelector(OVERLAY) : null;
  if (!el) return '';
  const key = el.dataset.overlay || (el.classList.contains('cover') ? 'cover' : 'overlay');
  return key === 'cover' ? `cover:${el.dataset.seat === undefined ? '' : el.dataset.seat}` : key;
}

/**
 * Moves focus into the overlay now showing in `root`, unless the same overlay was showing before the re-render
 * (`hadKey`, from overlayKey) and focus is still somewhere sensible. Returns true if it moved focus.
 */
export function focusOverlay(root, hadKey) {
  const now = overlayKey(root);
  if (!now) return false;
  const active = typeof document !== 'undefined' ? document.activeElement : null;
  const lost = !active || active === document.body;
  if (now === hadKey && !lost) return false;
  const target = root.querySelector('.overlay [data-autofocus], .cover [data-autofocus], .overlay .btn--primary, .cover .btn--primary');
  if (!target) return false;
  target.focus({ preventScroll: false });
  return true;
}

/**
 * Keeps Tab inside whichever modal is open: `roots` is searched in order for a .dialog, then an .end, then a .cover.
 * Call it from a keydown handler; it does nothing for another key, and returns true when it moved focus.
 */
export function trapTab(event, roots) {
  if (!event || event.key !== 'Tab') return false;
  let modal = null;
  for (const r of roots || []) {
    if (!r || !r.querySelector) continue;
    modal = r.querySelector('.dialog') || r.querySelector('.overlay .end, .cover');
    if (modal) break;
  }
  if (!modal) return false;
  const items = [...modal.querySelectorAll('button, a[href], input, select')].filter((x) => !x.disabled);
  if (!items.length) return false;
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement;
  if (!modal.contains(active)) { event.preventDefault(); first.focus(); return true; }
  if (event.shiftKey && active === first) { event.preventDefault(); last.focus(); return true; }
  if (!event.shiftKey && active === last) { event.preventDefault(); first.focus(); return true; }
  return false;
}

/**
 * Starts tracking whether the last input was the keyboard (so a re-render may hand focus back to the hand).
 * The listeners are on the capture phase, so the flag is already right when the page's own handlers run.
 * `onPointer` is called after every pointer press. Returns a function that says whether the keyboard was last.
 */
export function trackKeyboard({ onPointer } = {}) {
  let keyboard = false;
  document.addEventListener('pointerdown', (e) => { keyboard = false; if (onPointer) onPointer(e); }, true);
  document.addEventListener('keydown', () => { keyboard = true; }, true);
  return () => keyboard;
}
