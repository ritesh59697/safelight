import { describe, expect, it } from "vitest";
import { decodeKeys, decodeRequest, encodeKeys, encodeRequest, freeTiles } from "../src/core/handover";
import { pack, readMeta, seal, tileKey, unpack } from "../src/core/seal";

describe("hand-over codes", () => {
  it("round-trips a request, dropping duplicates", () => {
    const code = encodeRequest(12345678901234n, [5, 3, 5, 99, 0]);
    expect(code.startsWith("SLR1.")).toBe(true);
    expect(decodeRequest(code, 100)).toEqual({ id: 12345678901234n, tiles: [0, 3, 5, 99] });
  });
  it("round-trips keys, even with whitespace from a chat app", () => {
    const k = tileKey(new Uint8Array(32).fill(7), 4);
    const code = encodeKeys(9n, [[4, k], [8, k]]);
    const back = decodeKeys(` ${code.slice(0, 20)}\n${code.slice(20)} `);
    expect(back.id).toBe(9n);
    expect(back.entries.map(([i]) => i)).toEqual([4, 8]);
    expect(back.entries[0][1]).toEqual(k);
  });
  it("rejects wrong, damaged and out-of-range codes with plain messages", () => {
    expect(() => decodeRequest("hello", 10)).toThrow(/not a request code/);
    expect(() => decodeKeys(encodeRequest(1n, [1]))).toThrow(/not a keys code/);
    expect(() => decodeRequest("SLR1.AAAA", 10)).toThrow(/damaged/);
    expect(() => decodeRequest(encodeRequest(1n, [10]), 10)).toThrow(/not in this photo/);
  });
  it("keeps the free-look budget between a minimum and the whole photo", () => {
    expect(freeTiles(2688, 5, 100)).toBe(135);
    expect(freeTiles(300, 5, 100)).toBe(100);
    expect(freeTiles(40, 5, 100)).toBe(40);
  });
});

describe("sealed file header", () => {
  it("carries the sale id and still unpacks", () => {
    const rgb = new Uint8Array(16 * 16 * 3).map((_, i) => i % 251);
    const { sealed } = seal({ shown: rgb, sent: rgb, width: 16, height: 16, side: 8, master: new Uint8Array(32).fill(1) });
    const file = pack(sealed, { sale: "42", contract: "C123", network: "testnet" });
    expect(readMeta(file)).toMatchObject({ sale: "42", contract: "C123", network: "testnet", tiles: 4 });
    expect(unpack(file).tiles).toBe(4);
    expect(() => readMeta(new Uint8Array(3))).toThrow(/not a Safelight file/);
  });
});
