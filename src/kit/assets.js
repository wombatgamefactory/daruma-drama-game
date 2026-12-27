// assets.js - the generic half of the art plumbing: the one place that turns an art id into an <img>.
// Kit file: never edited in a game. The game's own half is
// src/ui/assets.js: its id table, behind art.builtIn() in the port, and its typed image helpers
// (cardImg, avatarId ...), which call img() and chip() from here. src/ui/assets.js re-exports the
// helpers below, so components.js keeps importing './assets.js'.
//
// Every image in the UI is asked for by manifest id (assets/manifest.json): `img('card-back')`.
// Missing art never leaves a broken image: an unknown id, an id the manifest marks `status: 'missing'`
// (no request is made at all), a failed manifest load or a 404 on the file all end in a small text
// chip carrying the id's label. The page is built to look finished with chips and to improve by
// itself when the art arrives.
//
// The built-in id -> file table (what the page uses until, and if, assets/manifest.json loads) comes
// from the port: game().art.builtIn(). It is read on first use, never at module load (this module sits
// in an import cycle with the port through src/ui/assets.js).

import { game } from './adapter.js';

const BASE = 'assets/';

let table = null; // id -> { file, w, h }; built from the port on first use

function builtIn() {
  const fn = game().art.builtIn;
  return typeof fn === 'function' ? fn() || {} : {};
}

function ensure() {
  if (!table) table = new Map(Object.entries(builtIn()).map(([id, file]) => [id, { file, w: 0, h: 0 }]));
  return table;
}

export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Reads assets/manifest.json ({ assets: [...] } or a bare array). Never throws; on any failure the built-in table stays. */
export async function loadManifest(timeoutMs = 2500) {
  try {
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
    const res = await fetch(`${BASE}manifest.json`, ctl ? { signal: ctl.signal } : undefined);
    if (timer) clearTimeout(timer);
    if (!res.ok) return false;
    const data = await res.json();
    const list = Array.isArray(data) ? data : (data && data.assets);
    if (!Array.isArray(list)) return false;
    const t = ensure();
    for (const a of list) {
      if (a && typeof a.id === 'string' && typeof a.file === 'string') {
        if (a.status === 'missing') t.delete(a.id); // known to be absent: go straight to the chip, no 404
        else t.set(a.id, { file: a.file, w: a.width || 0, h: a.height || 0 });
      }
    }
    return true;
  } catch {
    return false;
  }
}

/** Replaces the table from an already parsed manifest (tests). */
export function useManifest(data) {
  const list = Array.isArray(data) ? data : data.assets;
  const t = ensure();
  t.clear();
  for (const a of list) if (a.status !== 'missing') t.set(a.id, { file: a.file, w: a.width || 0, h: a.height || 0 });
}

/** Back to the port's built-in table (tests: undoes useManifest and loadManifest). */
export function resetAssets() {
  table = null;
}

/** URL for an art id, or null if the id is unknown or marked missing. */
export function assetUrl(id) {
  const a = ensure().get(id);
  return a ? BASE + a.file : null;
}

/** Every id the port's built-in table knows (tests compare it with the manifest). */
export function builtInIds() {
  return Object.keys(builtIn());
}

/** A text chip standing in for art. */
export function chip(label, cls = '') {
  return `<span class="asset-chip ${esc(cls)}" role="img" aria-label="${esc(label)}">${esc(label)}</span>`;
}

/**
 * An <img> for an art id, as an HTML string. Options: alt, cls, label (chip text if the art
 * is missing; defaults to alt or the id), w / h (intrinsic size attributes, stops layout jumps),
 * fallback (an HTML string to use instead of the plain chip when the art is missing).
 */
export function img(id, { alt = '', cls = '', label = '', w = 0, h = 0, fallback = '' } = {}) {
  const url = assetUrl(id);
  const text = label || alt || id;
  if (!url) return fallback || chip(text, cls);
  const size = w && h ? ` width="${w}" height="${h}"` : '';
  return `<img class="${esc(cls)}" src="${url}" alt="${esc(alt)}" data-asset="${esc(id)}" data-label="${esc(text)}"${size} decoding="async" draggable="false">`;
}

/**
 * Once per page: turns any <img data-asset> that fails to load into its text chip.
 * `error` does not bubble, so the listener is a capture listener on the document.
 */
export function installImageFallback(doc = document) {
  doc.addEventListener('error', (e) => {
    const el = e.target;
    if (!el || el.tagName !== 'IMG' || !el.dataset || !el.dataset.asset) return;
    const span = doc.createElement('span');
    span.className = `asset-chip ${el.className || ''}`.trim();
    span.setAttribute('role', 'img');
    span.setAttribute('aria-label', el.dataset.label || el.dataset.asset);
    span.textContent = el.dataset.label || el.dataset.asset;
    el.replaceWith(span);
  }, true);
}
