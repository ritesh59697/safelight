// End-to-end run of both paths against the configured testnet contract, with fresh throwaway wallets.
//   npx vite-node tools/e2e.ts [photo.bmp-or-raw-test-vector]  (defaults to testvectors/a.bmp and swap_region.bmp)
import { readFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { config } from "../src/config";
import * as c from "../src/chain/safelight";
import { merkle, openAll, proofFor, rootOf, seal, checkTile, tileKey } from "../src/core/seal";

function bmp(name: string) {
  const d = readFileSync(new URL(`../testvectors/${name}`, import.meta.url));
  const off = d.readUInt32LE(10), w = d.readInt32LE(18), h = d.readInt32LE(22), n = d.readUInt16LE(28) / 8;
  const H = Math.abs(h), stride = Math.floor((w * n + 3) / 4) * 4, rgb = new Uint8Array(w * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < w; x++) { const r = off + (h > 0 ? H - 1 - y : y) * stride + x * n; rgb.set([d[r + 2], d[r + 1], d[r]], (y * w + x) * 3); }
  return { rgb, w, h: H };
}
const log: c.Log = (s) => console.log(`  ${s.label}: ${config.explorerTx}${s.hash}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const assert = (ok: boolean, msg: string) => { if (!ok) { console.error("FAIL: " + msg); process.exit(1); } };

if (!(await c.contractExists())) { console.error(`No contract at ${config.contract} on ${config.rpc}. Run npm run deploy.`); process.exit(1); }
const seller = Keypair.random(), buyer = Keypair.random();
await Promise.all([c.fundWithFriendbot(seller.publicKey()), c.fundWithFriendbot(buyer.publicKey())]);
const price = BigInt(config.priceXlm) * c.STROOPS;
const a = bmp("a.bmp"), swapped = bmp("swap_region.bmp"), side = 8;

async function sale(name: string, sent: Uint8Array) {
  console.log(name);
  const master = crypto.getRandomValues(new Uint8Array(32));
  const { sealed, tileKeys } = seal({ shown: a.rgb, sent, width: a.w, height: a.h, side, master });
  const levels = merkle(sealed), root = rootOf(levels);
  const id = await c.list(seller, c.termsOf(seller.publicKey(), buyer.publicKey(), price, sealed, root, master), log);
  const onChain = await c.getSale(buyer.publicKey(), id);
  assert(onChain.state === "Listed" && onChain.tiles === sealed.tiles, "listed terms match");
  assert(checkTile(sealed, 0, tileKeys[0]).status === "ok", "tile 0 opens before paying");
  await c.pay(buyer, id, log);
  await c.reveal(seller, id, master, log);
  return { id, sealed, levels, master };
}

const honest = await sale("honest sale", a.rgb);
assert(openAll(honest.sealed, honest.master).bad.length === 0, "honest photo opens clean");
const early = await c.settle(seller, honest.id).catch((e) => e);
assert(early instanceof c.ContractError && early.code === 6, "early settle refused (#6)");
const falseDispute = await c.dispute(buyer, honest.id, proofFor(honest.sealed, honest.levels, 5)).catch((e) => e);
assert(falseDispute instanceof c.ContractError && falseDispute.code === 9, "false complaint refused (#9)");
const wait = (await c.getSale(buyer.publicKey(), honest.id)).deadline * 1000 - Date.now();
console.log(`  waiting ${Math.max(0, Math.ceil(wait / 1000)) + 8}s for the complaint window`);
await sleep(Math.max(0, wait) + 8000);
await c.settle(seller, honest.id, log);
assert((await c.getSale(buyer.publicKey(), honest.id)).state === "Settled", "settled");

const cheat = await sale("swapped-region sale", swapped.rgb);
const { bad } = openAll(cheat.sealed, cheat.master);
assert(bad.length > 0, "bad tiles found after reveal");
console.log(`  ${bad.length} bad tiles found; filing the first (${bad[0]})`);
await c.dispute(buyer, cheat.id, proofFor(cheat.sealed, cheat.levels, bad[0]), log);
assert((await c.getSale(buyer.publicKey(), cheat.id)).state === "Refunded", "refunded");
assert(tileKey(cheat.master, 0).length === 32, "sanity");
console.log("both paths passed");
