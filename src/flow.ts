// What each person does. The photographer's and client's functions never share secrets except through
// the two text codes and the sealed file, so the one-page demo and the two-browser run use the same code.
import { StrKey } from "@stellar/stellar-sdk";
import * as chain from "./chain/safelight";
import { config } from "./config";
import { decodeKeys, decodeRequest, encodeKeys, encodeRequest, freeTiles } from "./core/handover";
import { checkTile, fromHex, tileKey, toHex } from "./core/seal";
import { drawBlurry, drawFull, drawMarks, drawPlain, drawTile, flash, forgetKeys, rememberKey, tileAt } from "./canvas";
import { loadCover, loadPhoto, pasteRegion, type Raw } from "./image";
import { $, mb, myWallet, render, S, SAMPLES, secs, short, type Mode, type PhotographerSale } from "./state";
import { loadWallet, resetWallets } from "./wallets";

export const OPEN_RADIUS = 3, RANDOM_TILES = 24;

// ---------- worker ----------
const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
const ask = <T = any>(msg: object, want: string, on?: (m: any) => void, transfer: Transferable[] = []) =>
  new Promise<T>((res, rej) => {
    const h = (e: MessageEvent) => {
      if (e.data.type === want) { worker.removeEventListener("message", h); res(e.data); }
      else if (e.data.type === "failed") { worker.removeEventListener("message", h); rej(new Error(e.data.message)); }
      else on?.(e.data);
    };
    worker.addEventListener("message", h);
    worker.postMessage(msg, transfer);
  });

const log: chain.Log = (s) => { S.steps.push(s); render(); };
const priceStroops = () => BigInt(config.priceXlm) * chain.STROOPS;
const sampleUrl = (id = S.sampleId) => `${import.meta.env.BASE_URL}samples/${id}`;
const isFinal = (st: chain.SaleState) => st === "Settled" || st === "Refunded";

export async function guard(label: string, fn: () => Promise<void>) {
  S.busy = label; S.error = ""; render();
  try { await fn(); } catch (e) { S.error = e instanceof Error ? e.message : String(e); } finally { S.busy = ""; await refreshBalances(); render(); }
}
export async function refreshBalances() {
  for (const r of ["seller", "buyer"] as const) { const k = S.wallets[r]; if (k) S.balances[r] = await chain.balanceXlm(k.publicKey()).catch(() => S.balances[r] ?? 0); }
}

// ---------- saved photographer sale (survives a reload; the master key never leaves this browser) ----------
const SAVED = () => `safelight.sale.${config.network}`;
function saveSale() {
  const p = S.ps; if (!p || S.mode !== "photographer") return;
  localStorage.setItem(SAVED(), JSON.stringify({ id: p.id.toString(), master: toHex(p.master), seller: p.seller, buyer: p.buyer, tiles: p.tiles, side: p.side, price: p.price.toString(), released: [...p.released] }));
}
function restoreSale(): PhotographerSale | null {
  try {
    const j = JSON.parse(localStorage.getItem(SAVED()) ?? "null"); if (!j) return null;
    return { id: BigInt(j.id), master: fromHex(j.master), seller: j.seller, buyer: j.buyer, tiles: j.tiles, side: j.side, price: BigInt(j.price), released: new Set<number>(j.released) };
  } catch { return null; }
}
export const forgetSale = () => localStorage.removeItem(SAVED());

// ---------- entering a mode ----------
export async function enter(mode: Mode) {
  stopPolling();
  Object.assign(S, { mode, stage: "boot", error: "", busy: "", caption: "", chip: "", sealed: null, raw: null, ps: null, fileBytes: null, onchain: null, steps: [], metrics: [],
    requestInput: "", keysOut: "", requestOut: "", keysInput: "", outcome: "", bad: [], termsOk: [], rawOpened: null, deadline: 0, notice: "" });
  S.sel.clear(); S.opened.clear(); S.blocked.clear(); forgetKeys();
  document.body.dataset.mode = mode; render();
  try {
    S.contractOk = await chain.contractExists();
    const roles = mode === "demo" ? (["seller", "buyer"] as const) : mode === "photographer" ? (["seller"] as const) : (["buyer"] as const);
    S.notice = "Creating a throwaway testnet wallet and funding it from Friendbot…"; render();
    for (const r of roles) S.wallets[r] = await loadWallet(r);
    S.notice = ""; await refreshBalances();
    if (mode === "client") { S.stage = "c-start"; return; }
    S.upload = null; S.stage = "p-setup";
    const saved = mode === "photographer" ? restoreSale() : null;
    if (saved) {
      const on = await chain.getSale(S.wallets.seller!.publicKey(), saved.id).catch(() => null);
      if (on && on.seller === S.wallets.seller!.publicKey() && !isFinal(on.state)) {
        S.ps = saved; S.id = saved.id; S.onchain = on; S.deadline = on.deadline;
        S.stage = on.state === "Revealed" ? "p-revealed" : "p-listed"; S.notice = "Picked up your open sale. The sealed file is not kept after a reload; the client already has their copy."; startPolling(); return;
      }
      forgetSale();
    }
    await previewChoice();
  } catch (e) { S.error = e instanceof Error ? e.message : String(e); S.stage = mode === "client" ? "c-start" : "p-setup"; }
  finally { S.notice = ""; render(); }
}

export function newWallets() { resetWallets(); forgetSale(); location.reload(); }

// ---------- photographer ----------
async function chosenPhoto() { return loadPhoto(S.upload ?? sampleUrl(), config.maxEdge, config.tileSide); }

export async function previewChoice() {
  S.raw = await chosenPhoto(); drawPlain(S.raw);
  S.chip = "Your photo";
  S.metrics = [["Photo", `${S.raw.width} x ${S.raw.height} px (${((S.raw.width * S.raw.height) / 1e6).toFixed(1)} MP)`]];
}

export function buyerAddress(): string {
  if (S.mode === "demo") return S.wallets.buyer!.publicKey();
  const a = S.buyerInput.trim();
  if (!StrKey.isValidEd25519PublicKey(a)) throw new Error("Paste the client's address. It starts with G and is 56 characters long. They copy it from their own Safelight page.");
  return a;
}

export async function sealAndList() {
  const seller = S.wallets.seller!, buyer = buyerAddress(), side = config.tileSide, raw: Raw = S.raw ?? (await chosenPhoto());
  let sent = raw.rgb;
  if (S.cheat) {
    const other = SAMPLES.find((x) => x.id !== S.sampleId)!;
    sent = pasteRegion(raw, await loadCover(sampleUrl(other.id), raw.width, raw.height), 0.62, 0.55);
  }
  const master = crypto.getRandomValues(new Uint8Array(32));
  S.stage = "p-sealing"; S.error = ""; S.busy = ""; render();
  const t0 = performance.now();
  const done = await ask({ type: "seal", shown: raw.rgb, sent, width: raw.width, height: raw.height, side, master }, "sealed");
  S.sealed = done.sealed; S.root = done.root;
  const fileBytes = S.sealed!.ciphers.length + S.sealed!.previews.length + S.sealed!.keyHashes.length;
  S.steps = []; S.opened.clear(); S.blocked.clear(); S.sel.clear(); S.bad = []; S.outcome = ""; forgetKeys();
  S.busy = "Listing on Stellar…"; render();
  S.id = await chain.list(seller, chain.termsOf(seller.publicKey(), buyer, priceStroops(), S.sealed!, S.root, master), log);
  S.ps = { id: S.id, master, seller: seller.publicKey(), buyer, tiles: S.sealed!.tiles, side, price: priceStroops(), released: new Set() };
  saveSale();
  S.metrics = [
    ["Photo", `${raw.width} x ${raw.height} px (${((raw.width * raw.height) / 1e6).toFixed(1)} MP)`],
    ["Tiles", `${S.sealed!.tiles.toLocaleString()} of ${side} x ${side} px`], ["Sealed file", mb(fileBytes)],
    ["Encrypt + hash", secs(done.msSeal)], ["Merkle tree", secs(done.msTree)], ["Seal and list on Stellar", secs(performance.now() - t0)],
  ];
  S.busy = "";
  if (S.mode === "demo") { await enterInspect(); return; }
  const packed = await ask<{ bytes: Uint8Array }>({ type: "pack", meta: { sale: S.id.toString(), contract: config.contract, network: config.network } }, "packed");
  S.fileBytes = packed.bytes; S.fileName = `safelight-sale-${S.id}.safelight`;
  S.stage = "p-listed"; S.chip = "Your photo"; S.caption = `<b>Listed.</b> Send the sealed file to the client. It is encrypted, so the photo stays yours until they pay.`;
  startPolling(); downloadFile();
}

export function downloadFile() {
  if (!S.fileBytes) return;
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([S.fileBytes as BlobPart])); a.download = S.fileName; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/** The photographer's app answers a client's request with the keys of exactly those tiles, within the free-look budget. */
export function serveKeys(code: string): { code: string; count: number; opened: number; allowed: number } {
  const p = S.ps; if (!p) throw new Error("There is no open sale in this browser.");
  const req = decodeRequest(code, p.tiles);
  if (req.id !== p.id) throw new Error(`This request is for sale ${req.id}, not your sale ${p.id}.`);
  const fresh = req.tiles.filter((t) => !p.released.has(t)), allowed = freeTiles(p.tiles, config.freeTilePct, config.freeTileMin);
  if (p.released.size + fresh.length > allowed) throw new Error(`That would open ${p.released.size + fresh.length} tiles. Before payment you open at most ${allowed} (${config.freeTilePct}% of the photo), so the client cannot take the photo for free.`);
  for (const t of fresh) p.released.add(t);
  saveSale();
  return { code: encodeKeys(p.id, req.tiles.map((t) => [t, tileKey(p.master, t)])), count: req.tiles.length, opened: p.released.size, allowed };
}

export function answerRequest() {
  S.error = "";
  try { const r = serveKeys(S.requestInput); S.keysOut = r.code; S.keysCount = r.count; S.notice = `${r.opened} of ${r.allowed} free tiles used.`; }
  catch (e) { S.keysOut = ""; S.error = e instanceof Error ? e.message : String(e); }
  render();
}

// ---------- client ----------
export async function loadFile(file: File) {
  S.error = ""; S.busy = "Reading the sealed file…"; render();
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const done = await ask({ type: "load", bytes }, "loaded", undefined, [bytes.buffer]);
    if (!done.meta.sale) throw new Error("This file has no sale id. Ask the photographer for the .safelight file their app downloaded.");
    if (done.meta.contract !== config.contract) throw new Error(`This file belongs to another contract (${short(String(done.meta.contract))}). This page is set to ${short(config.contract)} on ${config.network}.`);
    S.sealed = done.sealed; S.root = done.root; S.id = BigInt(done.meta.sale);
    S.steps = []; S.opened.clear(); S.blocked.clear(); S.sel.clear(); S.bad = []; forgetKeys();
    S.metrics = [["Sealed file", mb(file.size)], ["Tiles", `${S.sealed!.tiles.toLocaleString()} of ${S.sealed!.side} x ${S.sealed!.side} px`], ["Rebuild fingerprint", secs(done.msTree)]];
    await enterInspect();
  } catch (e) { S.sealed = null; S.error = e instanceof Error ? e.message : String(e); }
  finally { S.busy = ""; render(); }
}

/** Compare the file with what the photographer committed on Stellar, then continue from wherever the sale is. */
async function enterInspect() {
  const buyer = S.wallets.buyer!.publicKey(), s = S.sealed!;
  const on = await chain.getSale(buyer, S.id).catch(() => { throw new Error(`Sale ${S.id} was not found on Stellar ${config.network}. Check that the file is the latest one.`); });
  S.onchain = on; S.deadline = on.deadline;
  const price = Number(on.price) / Number(chain.STROOPS);
  S.termsOk = [
    { label: "The fingerprint on Stellar matches this file", ok: on.root === toHex(S.root) },
    { label: `${on.tiles.toLocaleString()} tiles of ${on.side} px, as in the file`, ok: on.tiles === s.tiles && on.side === s.side },
    { label: `${price} XLM, payable only from your address`, ok: on.buyer === buyer },
  ];
  S.chip = "Client's view";
  drawBlurry();
  if (on.state === "Listed") { S.stage = "c-inspect"; S.caption = `<b>Tap the photo</b> where it matters, such as the peak or the shoreline. Your browser checks every spot the photographer opens.`; }
  else if (on.state === "Paid") { S.stage = "c-waiting"; startPolling(); }
  else if (on.state === "Revealed") await openWithKey(on.key!);
  else { S.stage = "done"; S.outcome = on.state === "Refunded" ? "refunded" : "settled"; }
}

export function selectAround(e: MouseEvent) {
  if (S.stage !== "c-inspect" || !S.sealed) return;
  const t = tileAt(e); if (!t) return;
  const s = S.sealed;
  for (let y = Math.max(0, t.cy - OPEN_RADIUS); y <= Math.min(s.rows - 1, t.cy + OPEN_RADIUS); y++)
    for (let x = Math.max(0, t.cx - OPEN_RADIUS); x <= Math.min(s.columns - 1, t.cx + OPEN_RADIUS); x++) { const i = y * s.columns + x; if (!S.opened.has(i)) S.sel.add(i); }
  drawMarks(); render();
}
export function selectRandom() {
  const s = S.sealed!, buf = crypto.getRandomValues(new Uint32Array(RANDOM_TILES * 4));
  let n = 0; for (const v of buf) { if (n >= RANDOM_TILES) break; const i = v % s.tiles; if (!S.opened.has(i) && !S.sel.has(i)) { S.sel.add(i); n++; } }
  drawMarks(); render();
}
export function clearSelection() { S.sel.clear(); S.requestOut = ""; drawMarks(); render(); }

/** Demo: the photographer's side answers inside this page. Two browsers: the client copies the code to the photographer. */
export function requestKeys() {
  S.error = "";
  const code = encodeRequest(S.id, [...S.sel]);
  if (S.mode === "demo") {
    try { applyKeys(serveKeys(code).code); } catch (e) { S.error = e instanceof Error ? e.message : String(e); }
  } else S.requestOut = code;
  render();
}

export function applyKeys(code: string) {
  const got = decodeKeys(code);
  if (got.id !== S.id) throw new Error(`These keys are for sale ${got.id}, not ${S.id}.`);
  const s = S.sealed!, shown: number[] = [];
  let ok = 0, stopped = 0;
  for (const [i, key] of got.entries) {
    if (i >= s.tiles || S.opened.has(i) || S.blocked.has(i)) continue;
    if (checkTile(s, i, key).status === "ok") { S.opened.add(i); rememberKey(i, key); ok++; shown.push(i); } else { S.blocked.add(i); stopped++; }
    S.sel.delete(i);
  }
  for (const i of shown) drawTile(i);
  drawMarks(); if (got.entries.length) flash(got.entries.map(([i]) => i));
  S.requestOut = ""; S.keysInput = "";
  if (stopped) S.caption = `<b>Stop. ${stopped} opened tile${stopped > 1 ? "s do" : " does"} not match the preview the photographer committed to.</b> Do not pay for this file.`;
  else S.caption = `<b>${ok} tile${ok === 1 ? "" : "s"} opened and checked</b> against the fingerprint on Stellar. ${S.opened.size} of ${s.tiles.toLocaleString()} so far (${((S.opened.size / s.tiles) * 100).toFixed(1)}%).`;
}

export function applyPastedKeys() { try { S.error = ""; applyKeys(S.keysInput); } catch (e) { S.error = e instanceof Error ? e.message : String(e); } render(); }

export async function pay() {
  const buyer = S.wallets.buyer!;
  S.stage = "c-paying"; render();
  await chain.pay(buyer, S.id, log);
  if (S.mode === "demo") {
    S.caption = "Payment is locked in the contract. The photographer's side now publishes the key."; render();
    await chain.reveal(S.wallets.seller!, S.id, S.ps!.master, log); // simulated: in real use the photographer's own browser does this
    await openWithKey(S.ps!.master);
  } else { S.stage = "c-waiting"; S.caption = "<b>Paid.</b> The money is locked in the contract. The photographer's page publishes the key as soon as it sees your payment."; startPolling(); }
}

async function openWithKey(master: Uint8Array) {
  const buyer = S.wallets.buyer!.publicKey();
  S.deadline = (await chain.getSale(buyer, S.id)).deadline;
  S.stage = "c-opening"; S.progress = 0; S.caption = "Key published. Decrypting every tile and checking each one…"; render();
  const r = await ask({ type: "open", master }, "opened", (m) => { if (m.type === "progress") { S.progress = m.done / S.sealed!.tiles; render(); } });
  S.bad = r.bad; S.rawOpened = r.rgb;
  drawFull(r.rgb);
  S.metrics.push(["Open and check all", secs(r.ms)]);
  if (S.bad.length) { S.stage = "c-fraud"; S.caption = `<b>${S.bad.length.toLocaleString()} tiles do not match their preview.</b> They are tinted red. One of them is enough proof.`; }
  else { S.stage = "c-delivered"; S.caption = "<b>Every tile matches.</b> The whole photo is yours. The photographer is paid when the complaint window closes."; startPolling(); }
  drawMarks();
}

export async function fileProof() {
  const p = await ask({ type: "proof", index: S.bad[0] }, "proof");
  await chain.dispute(S.wallets.buyer!, S.id, p.proof, log);
  S.stage = "done"; S.outcome = "refunded"; S.caption = "<b>Refunded.</b> The contract opened that one tile itself and found it did not match.";
}

export async function takeMoneyBack() {
  await retryEarly(() => chain.reclaim(S.wallets.buyer!, S.id, log));
  S.stage = "done"; S.outcome = "refunded"; S.caption = "<b>Refunded.</b> The photographer did not publish the key in time.";
}

// The ledger clock can trail this computer's clock by a few seconds: retry "too early" briefly.
async function retryEarly(fn: () => Promise<unknown>) {
  for (let attempt = 0; ; attempt++) {
    try { await fn(); return; }
    catch (e) { if (!(e instanceof chain.ContractError && e.code === 6) || attempt >= 6) throw e; await new Promise((r) => setTimeout(r, 3000)); }
  }
}

export async function collect() {
  await retryEarly(() => chain.settle(S.wallets.seller!, S.id, log));
  S.stage = "done"; S.outcome = "settled"; S.caption = "<b>Photographer paid.</b> No complaint arrived in time.";
}

export function downloadPhoto() {
  const s = S.sealed!, c = document.createElement("canvas"); c.width = s.columns * s.side; c.height = s.rows * s.side;
  const p = $<HTMLCanvasElement>("photo"); c.getContext("2d")!.drawImage(p, 0, 0);
  c.toBlob((b) => { const a = document.createElement("a"); a.href = URL.createObjectURL(b!); a.download = `safelight-${c.width}x${c.height}.png`; a.click(); });
}

export const again = () => enter(S.mode!);

// ---------- two browsers: each side watches the sale on Stellar ----------
let timer = 0, polling = false;
export const stopPolling = () => { clearInterval(timer); timer = 0; };
export function startPolling() { stopPolling(); timer = window.setInterval(() => void tick(), config.pollSec * 1000); void tick(); }

async function tick() {
  if (polling || S.mode === "demo" || !S.mode) return;
  const watch = S.stage === "p-listed" || S.stage === "p-revealed" || S.stage === "c-waiting" || S.stage === "c-delivered";
  if (!watch) { stopPolling(); return; }
  polling = true;
  try {
    const who = (myWallet() as { publicKey(): string }).publicKey(), on = await chain.getSale(who, S.id);
    S.onchain = on; S.deadline = on.deadline;
    if (S.stage === "p-listed") {
      if (on.state === "Paid") { S.caption = "<b>The client paid.</b> Publishing the key…"; render(); await chain.reveal(S.wallets.seller!, S.id, S.ps!.master, log); S.stage = "p-revealed"; S.caption = "<b>Key published.</b> The client can open the photo now. You can collect once their complaint window closes."; }
      else if (on.state === "Revealed") S.stage = "p-revealed";
      else if (isFinal(on.state)) finish(on.state);
    } else if (S.stage === "p-revealed") { if (isFinal(on.state)) finish(on.state); }
    else if (S.stage === "c-waiting") {
      if (on.state === "Revealed" && on.key) { stopPolling(); await openWithKey(on.key); }
      else if (isFinal(on.state)) finish(on.state);
    } else if (S.stage === "c-delivered" && isFinal(on.state)) finish(on.state);
  } catch (e) { S.error = e instanceof Error ? e.message : String(e); }
  finally { polling = false; render(); }
}
function finish(state: chain.SaleState) {
  stopPolling(); S.stage = "done"; S.outcome = state === "Refunded" ? "refunded" : "settled"; forgetSale();
  S.caption = state === "Refunded" ? "<b>Refunded.</b> The client's money went back." : "<b>Photographer paid.</b>";
}
