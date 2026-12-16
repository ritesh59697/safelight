// Sealing and inspection, byte-for-byte compatible with contract/src/lib.rs and tools/seal.py.
// Leaf  = sha256(0x00 || u32be index || preview[3] || sha256(tileKey) || cipher)
// Node  = sha256(0x01 || left || right); odd levels are padded with 32 zero bytes.
// Tile key = sha256(masterKey || u32be index); cipher = tile XOR sha256(tileKey || u32be counter) stream.
import { sha256 } from "@noble/hashes/sha2";

export const CH = 3;
export const HASH = 32;

export interface Sealed {
  side: number;
  columns: number;
  rows: number;
  tiles: number;
  previews: Uint8Array; // 3 bytes per tile: the average colour committed on-chain
  keyHashes: Uint8Array; // 32 bytes per tile
  ciphers: Uint8Array; // side*side*3 bytes per tile
}

const u32 = (n: number) => new Uint8Array([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const cat = (...p: Uint8Array[]) => {
  const out = new Uint8Array(p.reduce((n, a) => n + a.length, 0));
  let o = 0;
  for (const a of p) { out.set(a, o); o += a.length; }
  return out;
};
export const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
export const fromHex = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));
export const equal = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

export const tileKey = (master: Uint8Array, index: number) => sha256(cat(master, u32(index)));

/** XOR the tile with the SHA-256 counter-mode stream. Same call encrypts and decrypts. */
export function crypt(key: Uint8Array, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length);
  const seed = new Uint8Array(HASH + 4);
  seed.set(key);
  const view = new DataView(seed.buffer);
  for (let c = 0, o = 0; o < data.length; c++, o += HASH) {
    view.setUint32(HASH, c);
    const stream = sha256(seed);
    const end = Math.min(HASH, data.length - o);
    for (let i = 0; i < end; i++) out[o + i] = data[o + i] ^ stream[i];
  }
  return out;
}

/** Floor of the mean of each channel, as the contract computes it. */
export function average(tile: Uint8Array): Uint8Array {
  const sums = [0, 0, 0];
  for (let i = 0; i < tile.length; i++) sums[i % CH] += tile[i];
  const n = tile.length / CH;
  return Uint8Array.from(sums, (s) => Math.floor(s / n));
}

/** Cut RGB pixels (row-major) into side x side tiles, row-major; partial edge tiles are dropped. */
export function cutTiles(rgb: Uint8Array, width: number, height: number, side: number) {
  const columns = Math.floor(width / side), rows = Math.floor(height / side);
  const tiles: Uint8Array[] = [];
  for (let ty = 0; ty < rows; ty++)
    for (let tx = 0; tx < columns; tx++) {
      const t = new Uint8Array(side * side * CH);
      for (let j = 0; j < side; j++) {
        const from = ((ty * side + j) * width + tx * side) * CH;
        t.set(rgb.subarray(from, from + side * CH), j * side * CH);
      }
      tiles.push(t);
    }
  return { tiles, columns, rows };
}

export interface SealOptions {
  /** Photo the client sees as the blurry preview. */
  shown: Uint8Array;
  /** Photo that is actually encrypted. Equal to `shown` for an honest seller. */
  sent: Uint8Array;
  width: number;
  height: number;
  side: number;
  master: Uint8Array;
  /** Commit tile keys the master key does not produce (test of the on-chain check). */
  rogueKeys?: Uint8Array[];
}

export function seal(o: SealOptions): { sealed: Sealed; tileKeys: Uint8Array[] } {
  const shown = cutTiles(o.shown, o.width, o.height, o.side);
  const sent = cutTiles(o.sent, o.width, o.height, o.side);
  const n = sent.tiles.length, size = o.side * o.side * CH;
  const sealed: Sealed = {
    side: o.side, columns: sent.columns, rows: sent.rows, tiles: n,
    previews: new Uint8Array(n * CH), keyHashes: new Uint8Array(n * HASH), ciphers: new Uint8Array(n * size),
  };
  const tileKeys: Uint8Array[] = [];
  for (let i = 0; i < n; i++) {
    const k = o.rogueKeys ? o.rogueKeys[i] : tileKey(o.master, i);
    tileKeys.push(k);
    sealed.previews.set(average(shown.tiles[i]), i * CH);
    sealed.keyHashes.set(sha256(k), i * HASH);
    sealed.ciphers.set(crypt(k, sent.tiles[i]), i * size);
  }
  return { sealed, tileKeys };
}

const cipherOf = (s: Sealed, i: number) => s.ciphers.subarray(i * s.side * s.side * CH, (i + 1) * s.side * s.side * CH);
const previewOf = (s: Sealed, i: number) => s.previews.subarray(i * CH, (i + 1) * CH);
const keyHashOf = (s: Sealed, i: number) => s.keyHashes.subarray(i * HASH, (i + 1) * HASH);

export const leaf = (s: Sealed, i: number) =>
  sha256(cat(new Uint8Array([0]), u32(i), previewOf(s, i), keyHashOf(s, i), cipherOf(s, i)));

/** All Merkle levels, leaves first, odd levels padded with zeros. */
export function merkle(s: Sealed): Uint8Array[][] {
  let level: Uint8Array[] = Array.from({ length: s.tiles }, (_, i) => leaf(s, i));
  const levels = [level];
  while (level.length > 1) {
    if (level.length % 2) level.push(new Uint8Array(HASH));
    const next: Uint8Array[] = [];
    for (let i = 0; i < level.length; i += 2) next.push(sha256(cat(new Uint8Array([1]), level[i], level[i + 1])));
    levels.push(next);
    level = next;
  }
  return levels;
}

export const rootOf = (levels: Uint8Array[][]) => levels[levels.length - 1][0];
export const pathOf = (levels: Uint8Array[][], i: number) => levels.slice(0, -1).map((l, d) => l[(i >> d) ^ 1]);

/** What the contract's `dispute` needs for tile i. */
export function proofFor(s: Sealed, levels: Uint8Array[][], i: number) {
  return { index: i, preview: previewOf(s, i), tileKeyHash: keyHashOf(s, i), cipher: cipherOf(s, i), path: pathOf(levels, i) };
}

export type TileCheck = "ok" | "wrong-key" | "wrong-colour";

/** Same test as the contract's dispute: opened key must match the committed hash and the average colour. */
export function checkTile(s: Sealed, i: number, key: Uint8Array): { status: TileCheck; pixels?: Uint8Array } {
  if (!equal(sha256(key), keyHashOf(s, i))) return { status: "wrong-key" };
  const pixels = crypt(key, cipherOf(s, i));
  if (!equal(average(pixels), previewOf(s, i))) return { status: "wrong-colour", pixels };
  return { status: "ok", pixels };
}

/** After the reveal: decrypt everything; return the photo's RGB and the first bad tile (if any). */
export function openAll(s: Sealed, master: Uint8Array, onProgress?: (done: number) => void) {
  const side = s.side, size = side * side * CH;
  const rgb = new Uint8Array(s.columns * side * s.rows * side * CH);
  const bad: number[] = [];
  for (let i = 0; i < s.tiles; i++) {
    const r = checkTile(s, i, tileKey(master, i));
    if (r.status !== "ok") bad.push(i);
    const pixels = r.pixels ?? new Uint8Array(size);
    const tx = i % s.columns, ty = Math.floor(i / s.columns);
    for (let j = 0; j < side; j++)
      rgb.set(pixels.subarray(j * side * CH, (j + 1) * side * CH), ((ty * side + j) * s.columns * side + tx * side) * CH);
    if (onProgress && i % 2000 === 0) onProgress(i);
  }
  return { rgb, bad };
}

// ---- binary container: 4-byte header length, JSON header, then previews | keyHashes | ciphers ----
export interface FileMeta { sale?: string; contract?: string; network?: string }

export function pack(s: Sealed, meta: FileMeta = {}): Uint8Array {
  const head = new TextEncoder().encode(JSON.stringify({ v: 1, side: s.side, columns: s.columns, rows: s.rows, tiles: s.tiles, ...meta }));
  return cat(u32(head.length), head, s.previews, s.keyHashes, s.ciphers);
}

function header(b: Uint8Array) {
  if (b.length < 8) throw new Error("not a Safelight file");
  const len = new DataView(b.buffer, b.byteOffset).getUint32(0);
  if (4 + len > b.length) throw new Error("not a Safelight file");
  try { return { len, h: JSON.parse(new TextDecoder().decode(b.subarray(4, 4 + len))) }; } catch { throw new Error("not a Safelight file"); }
}
/** Which sale a sealed file belongs to (written by the photographer's app). */
export const readMeta = (b: Uint8Array): FileMeta => header(b).h;

export function unpack(b: Uint8Array): Sealed {
  const { len, h } = header(b);
  let o = 4 + len;
  const take = (n: number) => { const v = b.subarray(o, o + n); o += n; return v; };
  const size = h.side * h.side * CH;
  const s: Sealed = { side: h.side, columns: h.columns, rows: h.rows, tiles: h.tiles,
    previews: take(h.tiles * CH), keyHashes: take(h.tiles * HASH), ciphers: take(h.tiles * size) };
  if (o !== b.length) throw new Error("sealed file has the wrong length");
  return s;
}
