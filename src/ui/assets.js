// assets.js - the game's half of the art plumbing: its id table and its typed image helpers.
//
// Every image in the UI is asked for by manifest id (assets/manifest.json): `img('hero-wide')`, `cardImg('gold-7')`.
// Missing art never leaves a broken image: an unknown id, a failed manifest load or a 404 on the file all end in a
// small text chip carrying the id's label.
//
// The generic half (esc, loadManifest, useManifest, assetUrl, builtInIds, chip, img, installImageFallback) is the
// kit's, in src/kit/assets.js, and is re-exported here so the rest of the UI keeps importing './assets.js'. The kit reads
// this file's table through the port (art.builtIn is `() => builtInTable()`: a function, never the table).

import { COLOURS } from '../engine/index.js';
import { img } from '../kit/assets.js';

export { esc, loadManifest, useManifest, assetUrl, builtInIds, chip, img, installImageFallback, resetAssets } from '../kit/assets.js';

// Built-in id -> file table, used until (and if) assets/manifest.json loads. It mirrors the
// manifest, so the page works even if the manifest fetch fails (offline, file://, 404).
const BUILT_IN = {
  'hero-wide': 'hero-wide.webp',
  'key-art-main': 'key-art-main.webp',
  'card-back': 'card-back.webp',
  'score-pile': 'score-pile.webp',
  'table-texture': 'table-texture.webp',
  favicon: 'favicon.png',
};
for (const c of COLOURS) {
  BUILT_IN[`glyph-${c}`] = `glyph-${c}.webp`;
  BUILT_IN[`avatar-${c}`] = `avatar-${c}.webp`;
  for (let n = 1; n <= 11; n++) BUILT_IN[`card-${c}-${n}`] = `cards/card-${c}-${n}.webp`;
}

/** The id -> file table, as a fresh object. The port's art.builtIn returns it. */
export function builtInTable() {
  return { ...BUILT_IN };
}

/** A card face as an <img> (aspect ratio is fixed by CSS). */
export function cardImg(card, { cls = '', alt = '' } = {}) {
  return img(`card-${card}`, { cls: `cardimg ${cls}`.trim(), alt, label: card.replace('-', ' '), w: 280, h: 400 });
}

export function cardBackImg(cls = '') {
  return img('card-back', { cls: `cardimg ${cls}`.trim(), alt: '', label: 'Card back', w: 280, h: 400 });
}

export function glyphImg(colour, cls = '') {
  return img(`glyph-${colour}`, { cls: `glyph ${cls}`.trim(), alt: '', label: colour, w: 160, h: 160 });
}

/** Seat avatar: one picture per seat, in seat order. */
export function avatarId(seat) {
  return `avatar-${COLOURS[seat % COLOURS.length]}`;
}
