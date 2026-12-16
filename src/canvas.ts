// The photo stage: one canvas for pixels, one on top for marks. The client sees one smoothed pixel per
// tile, plus every tile opened so far.
import { checkTile } from "./core/seal";
import { rgbToImageData, type Raw } from "./image";
import { $, S } from "./state";

const photo = $<HTMLCanvasElement>("photo"), marks = $<HTMLCanvasElement>("marks"), frame = $("frame");
export const photoCanvas = photo;

const size = (w: number, h: number) => { for (const c of [photo, marks]) { c.width = w; c.height = h; } };

export function drawPlain(raw: Raw) {
  size(raw.width, raw.height);
  photo.getContext("2d")!.putImageData(rgbToImageData(raw.rgb, raw.width, raw.height), 0, 0);
  marks.getContext("2d")!.clearRect(0, 0, raw.width, raw.height);
}

export function drawBlurry() {
  const s = S.sealed!, w = s.columns * s.side, h = s.rows * s.side;
  size(w, h);
  const small = new OffscreenCanvas(s.columns, s.rows);
  small.getContext("2d")!.putImageData(rgbToImageData(s.previews, s.columns, s.rows), 0, 0);
  const ctx = photo.getContext("2d")!;
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
  ctx.drawImage(small, 0, 0, w, h);
  for (const i of S.opened) drawTile(i);
  drawMarks();
}

/** Full photo after the key is public. */
export function drawFull(rgb: Uint8Array) {
  const s = S.sealed!;
  size(s.columns * s.side, s.rows * s.side);
  photo.getContext("2d")!.putImageData(rgbToImageData(rgb, photo.width, photo.height), 0, 0);
}

// Tile keys the client has been given, so a redraw can repaint opened tiles.
const given = new Map<number, Uint8Array>();
export const rememberKey = (i: number, k: Uint8Array) => given.set(i, k);
export const forgetKeys = () => given.clear();

export const tileRect = (i: number) => { const s = S.sealed!; return { x: (i % s.columns) * s.side, y: Math.floor(i / s.columns) * s.side, n: s.side }; };

export function drawTile(i: number, key = given.get(i)!) {
  const s = S.sealed!, r = checkTile(s, i, key);
  if (!r.pixels) return;
  const { x, y, n } = tileRect(i);
  photo.getContext("2d")!.putImageData(rgbToImageData(r.pixels, n, n), x, y);
}

export function drawMarks() {
  const ctx = marks.getContext("2d")!; ctx.clearRect(0, 0, marks.width, marks.height);
  if (!S.sealed) return;
  const line = Math.max(2, marks.width / 500);
  ctx.fillStyle = "rgba(255,255,255,.35)"; ctx.strokeStyle = "#0f5fa8"; ctx.lineWidth = line;
  for (const i of S.sel) { const { x, y, n } = tileRect(i); ctx.fillRect(x, y, n, n); ctx.strokeRect(x + line / 2, y + line / 2, n - line, n - line); }
  ctx.fillStyle = "rgba(200,48,40,.4)"; ctx.strokeStyle = "#c83028";
  for (const i of [...S.blocked, ...S.bad]) { const { x, y, n } = tileRect(i); ctx.fillRect(x, y, n, n); }
  for (const i of S.blocked.size ? S.blocked : S.bad.slice(0, 1)) { const { x, y, n } = tileRect(i); ctx.strokeRect(x + line / 2, y + line / 2, n - line, n - line); }
}

export function flash(tiles: number[]) {
  const s = S.sealed!, rect = photo.getBoundingClientRect(), fr = frame.getBoundingClientRect(), k = rect.width / photo.width;
  const xs = tiles.map((i) => i % s.columns), ys = tiles.map((i) => Math.floor(i / s.columns));
  const d = document.createElement("div"); d.className = "flash";
  d.style.cssText = `left:${rect.left - fr.left + Math.min(...xs) * s.side * k}px;top:${rect.top - fr.top + Math.min(...ys) * s.side * k}px;width:${(Math.max(...xs) - Math.min(...xs) + 1) * s.side * k}px;height:${(Math.max(...ys) - Math.min(...ys) + 1) * s.side * k}px`;
  frame.append(d); setTimeout(() => d.remove(), 800);
}

export function tileAt(e: MouseEvent): { cx: number; cy: number } | null {
  const s = S.sealed; if (!s) return null;
  const r = photo.getBoundingClientRect();
  return { cx: Math.min(s.columns - 1, Math.floor(((e.clientX - r.left) / r.width) * s.columns)), cy: Math.min(s.rows - 1, Math.floor(((e.clientY - r.top) / r.height) * s.rows)) };
}
