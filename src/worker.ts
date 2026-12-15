// Heavy hashing off the main thread. Holds the sealed photo and Merkle levels between messages.
import { merkle, openAll, proofFor, rootOf, seal, type Sealed } from "./core/seal";

let sealed: Sealed | null = null;
let levels: Uint8Array[][] = [];

self.onmessage = (e: MessageEvent) => {
  const m = e.data;
  if (m.type === "seal") {
    const t0 = performance.now();
    sealed = seal({ shown: m.shown, sent: m.sent, width: m.width, height: m.height, side: m.side, master: m.master }).sealed;
    const t1 = performance.now();
    levels = merkle(sealed);
    (self as unknown as Worker).postMessage({ type: "sealed", sealed, root: rootOf(levels), msSeal: t1 - t0, msTree: performance.now() - t1 });
  } else if (m.type === "proof") {
    (self as unknown as Worker).postMessage({ type: "proof", proof: proofFor(sealed!, levels, m.index) });
  } else if (m.type === "open") {
    const t0 = performance.now();
    const r = openAll(sealed!, m.master, (done) => (self as unknown as Worker).postMessage({ type: "progress", done }));
    (self as unknown as Worker).postMessage({ type: "opened", rgb: r.rgb, bad: r.bad, ms: performance.now() - t0 }, [r.rgb.buffer]);
  }
};
