// What two people send each other when there is no server: a short text code each way.
//   client -> photographer  "SLR1.…"  which tiles the client wants to look at
//   photographer -> client  "SLK1.…"  the keys of exactly those tiles
import { fromHex, toHex } from "./seal";

const REQUEST = "SLR1.", KEYS = "SLK1.";
const KEY = 32;

const b64 = (b: Uint8Array) => {
  let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const unb64 = (t: string) => {
  const s = atob(t.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};
const word = (n: number) => new Uint8Array([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const readWord = (b: Uint8Array, o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const idBytes = (id: bigint) => fromHex(id.toString(16).padStart(16, "0"));
const idOf = (b: Uint8Array) => BigInt("0x" + toHex(b.subarray(0, 8)));
const clean = (code: string, prefix: string) => {
  const c = code.trim().replace(/\s+/g, "");
  if (!c.startsWith(prefix)) throw new Error(prefix === REQUEST ? "That is not a request code. It starts with SLR1." : "That is not a keys code. It starts with SLK1.");
  try { return unb64(c.slice(prefix.length)); } catch { throw new Error("The code is damaged. Copy it again in full."); }
};

export function encodeRequest(id: bigint, tiles: number[]): string {
  const uniq = [...new Set(tiles)].sort((a, b) => a - b);
  const out = new Uint8Array(8 + uniq.length * 4);
  out.set(idBytes(id)); uniq.forEach((t, i) => out.set(word(t), 8 + i * 4));
  return REQUEST + b64(out);
}

export function decodeRequest(code: string, tileCount: number): { id: bigint; tiles: number[] } {
  const b = clean(code, REQUEST);
  if (b.length < 12 || (b.length - 8) % 4) throw new Error("The request code is damaged. Copy it again in full.");
  const tiles: number[] = [];
  for (let o = 8; o < b.length; o += 4) { const t = readWord(b, o); if (t >= tileCount) throw new Error("The request names a tile that is not in this photo."); tiles.push(t); }
  return { id: idOf(b), tiles };
}

export function encodeKeys(id: bigint, entries: [number, Uint8Array][]): string {
  const out = new Uint8Array(8 + entries.length * (4 + KEY));
  out.set(idBytes(id));
  entries.forEach(([t, k], i) => { out.set(word(t), 8 + i * (4 + KEY)); out.set(k, 12 + i * (4 + KEY)); });
  return KEYS + b64(out);
}

export function decodeKeys(code: string): { id: bigint; entries: [number, Uint8Array][] } {
  const b = clean(code, KEYS);
  if (b.length < 8 + 4 + KEY || (b.length - 8) % (4 + KEY)) throw new Error("The keys code is damaged. Copy it again in full.");
  const entries: [number, Uint8Array][] = [];
  for (let o = 8; o < b.length; o += 4 + KEY) entries.push([readWord(b, o), b.slice(o + 4, o + 4 + KEY)]);
  return { id: idOf(b), entries };
}

/** How many tiles the photographer will open for a client before payment: a share of the photo, never fewer than `min`. */
export const freeTiles = (tiles: number, percent: number, min: number) => Math.min(tiles, Math.max(min, Math.ceil((tiles * percent) / 100)));
