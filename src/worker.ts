// Heavy hashing off the main thread. Holds the sealed photo and Merkle levels between messages.
import { merkle, openAll, pack, proofFor, readMeta, rootOf, seal, unpack, type FileMeta, type Sealed } from "./core/seal";

let sealed: Sealed | null = null;
let levels: Uint8Array[][] = [];
const post = (m: object, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);

self.onmessage = (e: MessageEvent) => {
  const m = e.data;
  try {
    if (m.type === "seal") {
      const t0 = performance.now();
      sealed = seal({ shown: m.shown, sent: m.sent, width: m.width, height: m.height, side: m.side, master: m.master }).sealed;
      const t1 = performance.now();
      levels = merkle(sealed);
      post({ type: "sealed", sealed, root: rootOf(levels), msSeal: t1 - t0, msTree: performance.now() - t1 });
    } else if (m.type === "load") {
      // The client's side: a sealed file from the photographer. The tree is rebuilt here, so the root is computed, not trusted.
      const bytes = m.bytes as Uint8Array, meta: FileMeta = readMeta(bytes);
      const t0 = performance.now();
      sealed = unpack(bytes);
      levels = merkle(sealed);
      post({ type: "loaded", sealed, root: rootOf(levels), meta, msTree: performance.now() - t0 });
    } else if (m.type === "pack") {
      const bytes = pack(sealed!, m.meta as FileMeta);
      post({ type: "packed", bytes }, [bytes.buffer]);
    } else if (m.type === "proof") {
      post({ type: "proof", proof: proofFor(sealed!, levels, m.index) });
    } else if (m.type === "open") {
      const t0 = performance.now();
      const r = openAll(sealed!, m.master, (done) => post({ type: "progress", done }));
      post({ type: "opened", rgb: r.rgb, bad: r.bad, ms: performance.now() - t0 }, [r.rgb.buffer]);
    }
  } catch (err) {
    post({ type: "failed", message: err instanceof Error ? err.message : String(err) });
  }
};
