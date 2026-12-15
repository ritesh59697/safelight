import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkTile, cutTiles, fromHex, merkle, openAll, pack, pathOf, rootOf, seal, toHex, tileKey, unpack, type Sealed } from "../src/core/seal";

const dir = new URL("../testvectors/", import.meta.url);
const vec = (n: string) => JSON.parse(readFileSync(new URL(n, dir), "utf8"));

// BMP read directly (not through canvas): 24-bit, bottom-up or top-down.
function bmp(name: string) {
  const d = readFileSync(new URL(name, dir));
  const off = d.readUInt32LE(10), w = d.readInt32LE(18), h = d.readInt32LE(22), n = d.readUInt16LE(28) / 8;
  const H = Math.abs(h), stride = Math.floor((w * n + 3) / 4) * 4, rgb = new Uint8Array(w * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < w; x++) {
    const r = off + (h > 0 ? H - 1 - y : y) * stride + x * n;
    rgb.set([d[r + 2], d[r + 1], d[r]], (y * w + x) * 3);
  }
  return { rgb, w, h: H };
}

// Rebuild a Sealed from a Python-produced JSON file.
function fromPython(f: any): Sealed {
  const t = f.tiles, side = f.side, size = side * side * 3;
  const s: Sealed = { side, columns: f.columns, rows: t.length / f.columns, tiles: t.length,
    previews: new Uint8Array(t.length * 3), keyHashes: new Uint8Array(t.length * 32), ciphers: new Uint8Array(t.length * size) };
  t.forEach((x: any, i: number) => { s.previews.set(fromHex(x.preview), i * 3); s.keyHashes.set(fromHex(x.key_hash), i * 32); s.ciphers.set(fromHex(x.cipher), i * size); });
  return s;
}

describe("matches tools/seal.py", () => {
  const a = bmp("a.bmp");
  for (const [file, side, sent] of [["honest_8.json", 8, "a.bmp"], ["honest_16.json", 16, "a.bmp"], ["swap_8.json", 8, "swap_region.bmp"]] as const) {
    it(`${file}: same ciphertext, root and every path`, () => {
      const f = vec(file), master = fromHex(f.key);
      const { sealed } = seal({ shown: a.rgb, sent: bmp(sent).rgb, width: a.w, height: a.h, side, master });
      const py = fromPython(f);
      expect(toHex(sealed.ciphers)).toBe(toHex(py.ciphers));
      expect(toHex(sealed.previews)).toBe(toHex(py.previews));
      expect(toHex(sealed.keyHashes)).toBe(toHex(py.keyHashes));
      const levels = merkle(sealed);
      expect(toHex(rootOf(levels))).toBe(f.root);
      for (let i = 0; i < sealed.tiles; i++) expect(pathOf(levels, i).map(toHex)).toEqual(f.tiles[i].path);
    });
  }
  it("cuts tiles row-major and drops partial edges", () => {
    const rgb = new Uint8Array(5 * 3 * 3).map((_, i) => i % 251);
    const { tiles, columns, rows } = cutTiles(rgb, 5, 3, 2);
    expect([tiles.length, columns, rows]).toEqual([2, 2, 1]);
  });
});

describe("inspection of Python-made files", () => {
  it("honest: every tile opens and matches", () => {
    const f = vec("honest_8.json"), s = fromPython(f), master = fromHex(f.key);
    const { bad } = openAll(s, master);
    expect(bad).toEqual([]);
  });
  it("swapped region: the bad tiles are exactly the ones Python lists", () => {
    const f = vec("swap_8.json");
    expect(openAll(fromPython(f), fromHex(f.key)).bad).toEqual(f.bad);
  });
  it("rogue keys: the opened tile keys are accepted pre-pay, the master key is not", () => {
    const f = vec("rogue_8.json"), s = fromPython(f);
    expect(checkTile(s, 3, fromHex(f.tile_keys[3])).status).toBe("ok"); // looks perfect before paying
    expect(openAll(s, fromHex(f.key)).bad.length).toBe(s.tiles); // useless after the reveal
    expect(checkTile(s, 3, tileKey(fromHex(f.key), 3)).status).toBe("wrong-key");
  });
  it("pre-pay check catches a swapped tile that is opened", () => {
    const f = vec("swap_8.json"), s = fromPython(f), master = fromHex(f.key);
    expect(checkTile(s, f.bad[0], tileKey(master, f.bad[0])).status).toBe("wrong-colour");
  });
});

describe("container", () => {
  it("round-trips", () => {
    const f = vec("honest_8.json"), s = fromPython(f);
    const back = unpack(pack(s));
    expect(toHex(back.ciphers)).toBe(toHex(s.ciphers));
    expect(back.tiles).toBe(s.tiles);
    expect(() => unpack(pack(s).subarray(0, 100))).toThrow();
  });
});
