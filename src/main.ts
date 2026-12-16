import { config } from "./config";
import * as chain from "./chain/safelight";
import { checkTile, tileKey, toHex, type Sealed } from "./core/seal";
import { loadCover, loadPhoto, pasteRegion, rgbToImageData, type Raw } from "./image";
import { loadWallets, resetWallets, type Wallets } from "./wallets";

type Stage = "boot" | "setup" | "sealing" | "inspect" | "paying" | "opening" | "delivered" | "fraud" | "done";
const SAMPLES = [
  { id: "lake-mountain.jpg", name: "Lake and mountain, 5184 x 3456" },
  { id: "greek-lake.jpg", name: "Greek mountain lake, 6960 x 4640" },
];
const OPEN_RADIUS = 3, RANDOM_TILES = 24;

const S = {
  stage: "boot" as Stage, error: "", busy: "", wallets: null as Wallets | null, balances: [0, 0], contractOk: true,
  sampleId: SAMPLES[0].id, upload: null as File | null, cheat: false,
  raw: null as Raw | null, sealed: null as Sealed | null, master: new Uint8Array(32), root: new Uint8Array(32), id: 0n,
  termsOk: [] as { label: string; ok: boolean }[], opened: new Set<number>(), blocked: new Set<number>(), bad: [] as number[],
  steps: [] as { label: string; hash: string }[], deadline: 0, outcome: "" as "" | "settled" | "refunded", progress: 0,
  metrics: [] as [string, string][], caption: "", rawOpened: null as Uint8Array | null,
};

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const icon = (n: string) => `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const short = (s: string) => `${s.slice(0, 6)}…${s.slice(-4)}`;
const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`;
const secs = (ms: number) => `${(ms / 1000).toFixed(2)} s`;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

const photo = $<HTMLCanvasElement>("photo"), marks = $<HTMLCanvasElement>("marks"), frame = $("frame");
const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
const ask = <T,>(msg: object, want: string, on?: (m: any) => void, transfer: Transferable[] = []) =>
  new Promise<T>((res) => {
    const h = (e: MessageEvent) => { if (e.data.type === want) { worker.removeEventListener("message", h); res(e.data); } else on?.(e.data); };
    worker.addEventListener("message", h);
    worker.postMessage(msg, transfer);
  });

const log: chain.Log = (s) => { S.steps.push(s); render(); };

// ---------- canvas ----------
function sizeCanvases(w: number, h: number) { for (const c of [photo, marks]) { c.width = w; c.height = h; } }
function drawPlain(raw: Raw) { sizeCanvases(raw.width, raw.height); photo.getContext("2d")!.putImageData(rgbToImageData(raw.rgb, raw.width, raw.height), 0, 0); marks.getContext("2d")!.clearRect(0, 0, raw.width, raw.height); }

/** The client's view: one smoothed pixel per tile, plus every tile opened so far. */
function drawBlurry() {
  const s = S.sealed!, w = s.columns * s.side, h = s.rows * s.side;
  sizeCanvases(w, h);
  const small = new OffscreenCanvas(s.columns, s.rows);
  small.getContext("2d")!.putImageData(rgbToImageData(s.previews, s.columns, s.rows), 0, 0);
  const ctx = photo.getContext("2d")!;
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
  ctx.drawImage(small, 0, 0, w, h);
  for (const i of S.opened) drawTile(i);
  drawMarks();
}
function tileRect(i: number) { const s = S.sealed!; return { x: (i % s.columns) * s.side, y: Math.floor(i / s.columns) * s.side, n: s.side }; }
function drawTile(i: number) {
  const s = S.sealed!, key = tileKey(S.master, i), r = checkTile(s, i, key);
  if (!r.pixels) return;
  const { x, y, n } = tileRect(i);
  photo.getContext("2d")!.putImageData(rgbToImageData(r.pixels, n, n), x, y);
}
function drawMarks() {
  const ctx = marks.getContext("2d")!; ctx.clearRect(0, 0, marks.width, marks.height);
  const line = Math.max(2, marks.width / 500);
  ctx.fillStyle = "rgba(238,113,103,.4)"; ctx.strokeStyle = "#ee7167"; ctx.lineWidth = line;
  for (const i of [...S.blocked, ...S.bad]) { const { x, y, n } = tileRect(i); ctx.fillRect(x, y, n, n); }
  for (const i of S.blocked.size ? S.blocked : S.bad.slice(0, 1)) { const { x, y, n } = tileRect(i); ctx.strokeRect(x + line / 2, y + line / 2, n - line, n - line); }
}
function flash(tiles: number[]) {
  const s = S.sealed!, rect = photo.getBoundingClientRect(), fr = frame.getBoundingClientRect(), k = rect.width / photo.width;
  const xs = tiles.map((i) => i % s.columns), ys = tiles.map((i) => Math.floor(i / s.columns));
  const d = document.createElement("div"); d.className = "flash";
  d.style.cssText = `left:${rect.left - fr.left + Math.min(...xs) * s.side * k}px;top:${rect.top - fr.top + Math.min(...ys) * s.side * k}px;width:${(Math.max(...xs) - Math.min(...xs) + 1) * s.side * k}px;height:${(Math.max(...ys) - Math.min(...ys) + 1) * s.side * k}px`;
  frame.append(d); setTimeout(() => d.remove(), 800);
}

// ---------- client taps: the photographer's app opens those tiles, the client's app checks them ----------
function openTiles(tiles: number[]) {
  const s = S.sealed!;
  let ok = 0, stopped = 0;
  for (const i of tiles) {
    if (S.opened.has(i) || S.blocked.has(i)) continue;
    const key = tileKey(S.master, i); // simulated: the seller hands over the key for exactly these tiles
    const r = checkTile(s, i, key);
    if (r.status === "ok") { S.opened.add(i); ok++; drawTile(i); } else { S.blocked.add(i); stopped++; }
  }
  drawMarks();
  if (tiles.length) flash(tiles);
  if (stopped) S.caption = `<b>Stop. ${stopped} opened tile${stopped > 1 ? "s do" : " does"} not match the preview the photographer committed to.</b> Do not pay for this file.`;
  else if (ok) S.caption = `<b>${ok} tile${ok > 1 ? "s" : ""} opened and checked</b> against the fingerprint on Stellar. ${S.opened.size} of ${s.tiles} so far (${((S.opened.size / s.tiles) * 100).toFixed(1)}%).`;
  render();
}
photo.addEventListener("click", (e) => {
  if (S.stage !== "inspect" || !S.sealed) return;
  const s = S.sealed, r = photo.getBoundingClientRect();
  const cx = Math.min(s.columns - 1, Math.floor(((e.clientX - r.left) / r.width) * s.columns)), cy = Math.min(s.rows - 1, Math.floor(((e.clientY - r.top) / r.height) * s.rows));
  const tiles: number[] = [];
  for (let y = Math.max(0, cy - OPEN_RADIUS); y <= Math.min(s.rows - 1, cy + OPEN_RADIUS); y++)
    for (let x = Math.max(0, cx - OPEN_RADIUS); x <= Math.min(s.columns - 1, cx + OPEN_RADIUS); x++) tiles.push(y * s.columns + x);
  openTiles(tiles);
});

// ---------- actions ----------
async function guard(label: string, fn: () => Promise<void>) {
  S.busy = label; S.error = ""; render();
  try { await fn(); } catch (e) { S.error = e instanceof Error ? e.message : String(e); } finally { S.busy = ""; await refreshBalances(); render(); }
}
async function refreshBalances() { if (S.wallets) S.balances = await Promise.all([S.wallets.seller, S.wallets.buyer].map((k) => chain.balanceXlm(k.publicKey()))).catch(() => S.balances); }
const sampleUrl = () => `${import.meta.env.BASE_URL}samples/${S.sampleId}`;

async function chosenPhoto(): Promise<Raw & { natural: [number, number] }> {
  return loadPhoto(S.upload ?? sampleUrl(), config.maxEdge, config.tileSide);
}

async function previewChoice() {
  S.raw = await chosenPhoto(); drawPlain(S.raw);
  $("chip").textContent = "Photographer's view";
  S.metrics = [["Photo", `${S.raw.width} x ${S.raw.height} px (${((S.raw.width * S.raw.height) / 1e6).toFixed(1)} MP)`]];
}

async function sealAndList() {
  const w = S.wallets!, side = config.tileSide, raw = S.raw ?? (await chosenPhoto());
  let sent = raw.rgb;
  if (S.cheat) {
    const other = SAMPLES.find((x) => x.id !== S.sampleId)!;
    sent = pasteRegion(raw, await loadCover(`${import.meta.env.BASE_URL}samples/${other.id}`, raw.width, raw.height), 0.62, 0.55);
  }
  S.master = crypto.getRandomValues(new Uint8Array(32));
  S.stage = "sealing"; render();
  const t0 = performance.now();
  const done: any = await ask({ type: "seal", shown: raw.rgb, sent, width: raw.width, height: raw.height, side, master: S.master }, "sealed");
  S.sealed = done.sealed as Sealed; S.root = done.root;
  const fileBytes = S.sealed.ciphers.length + S.sealed.previews.length + S.sealed.keyHashes.length;
  const price = BigInt(config.priceXlm) * chain.STROOPS;
  S.steps = []; S.opened.clear(); S.blocked.clear(); S.bad = []; S.outcome = "";
  S.id = await chain.list(w.seller, chain.termsOf(w.seller.publicKey(), w.buyer.publicKey(), price, S.sealed, S.root, S.master), log);
  S.metrics = [
    ["Photo", `${raw.width} x ${raw.height} px (${((raw.width * raw.height) / 1e6).toFixed(1)} MP)`],
    ["Tiles", `${S.sealed.tiles.toLocaleString()} of ${side} x ${side} px`],
    ["Sealed file", mb(fileBytes)],
    ["Encrypt + hash", secs(done.msSeal)], ["Merkle tree", secs(done.msTree)], ["Seal and list on Stellar", secs(performance.now() - t0)],
  ];
  // The client's side starts here: it knows only the sealed file and the sale id.
  const on = await chain.getSale(w.buyer.publicKey(), S.id);
  S.termsOk = [
    { label: "Fingerprint on Stellar matches the file I received", ok: on.root === toHex(S.root) },
    { label: `${on.tiles.toLocaleString()} tiles of ${on.side} px, as in the file`, ok: on.tiles === S.sealed.tiles && on.side === S.sealed.side },
    { label: `Price ${Number(on.price) / Number(chain.STROOPS)} XLM, buyer is my wallet`, ok: on.price === price && on.buyer === w.buyer.publicKey() },
  ];
  S.stage = "inspect"; S.caption = "<b>Tap the photo</b> where it matters, such as the peak or the shoreline. Each tap asks the photographer for the keys to those tiles.";
  drawBlurry(); $("chip").textContent = "Client's view";
}

async function payAndOpen() {
  const w = S.wallets!;
  S.stage = "paying"; render();
  await chain.pay(w.buyer, S.id, log);
  S.caption = "Payment is locked in the contract. The photographer's app now reveals the key.";
  render();
  await chain.reveal(w.seller, S.id, S.master, log); // simulated: in real use the photographer's own browser does this
  S.deadline = (await chain.getSale(w.buyer.publicKey(), S.id)).deadline;
  S.stage = "opening"; S.progress = 0; S.caption = "Key revealed. Decrypting every tile and checking each one…"; render();
  const r: any = await ask({ type: "open", master: S.master }, "opened", (m) => { if (m.type === "progress") { S.progress = m.done / S.sealed!.tiles; render(); } });
  S.bad = r.bad;
  const s = S.sealed!;
  sizeCanvases(s.columns * s.side, s.rows * s.side);
  photo.getContext("2d")!.putImageData(rgbToImageData(r.rgb, photo.width, photo.height), 0, 0);
  S.metrics.push(["Open and check all", secs(r.ms)]);
  $("chip").textContent = "Client's view";
  if (S.bad.length) { S.stage = "fraud"; S.caption = `<b>${S.bad.length.toLocaleString()} tiles do not match their preview.</b> They are tinted red. One of them is enough proof.`; }
  else { S.stage = "delivered"; S.caption = "<b>Every tile matches.</b> The whole photo is yours. The photographer is paid when the complaint window closes."; }
  drawMarks(); S.rawOpened = r.rgb;
}

async function fileProof() {
  const w = S.wallets!;
  const p: any = await ask({ type: "proof", index: S.bad[0] }, "proof");
  await chain.dispute(w.buyer, S.id, p.proof, log);
  S.stage = "done"; S.outcome = "refunded"; S.caption = "<b>Refunded.</b> The contract opened that one tile itself and found it did not match.";
}
async function collect() {
  // The ledger clock can trail this computer's clock by a few seconds: retry "too early" briefly.
  for (let attempt = 0; ; attempt++) {
    try { await chain.settle(S.wallets!.seller, S.id, log); break; }
    catch (e) { if (!(e instanceof chain.ContractError && e.code === 6) || attempt >= 6) throw e; await new Promise((r) => setTimeout(r, 3000)); }
  }
  S.stage = "done"; S.outcome = "settled"; S.caption = "<b>Photographer paid.</b> No complaint arrived in time.";
}
function download() {
  const s = S.sealed!, c = document.createElement("canvas"); c.width = photo.width; c.height = photo.height;
  c.getContext("2d")!.putImageData(rgbToImageData(S.rawOpened!, c.width, c.height), 0, 0);
  c.toBlob((b) => { const a = document.createElement("a"); a.href = URL.createObjectURL(b!); a.download = `safelight-${s.columns * s.side}x${s.rows * s.side}.png`; a.click(); });
}
function restart() { S.stage = "setup"; S.sealed = null; S.raw = null; S.steps = []; S.caption = ""; S.error = ""; S.bad = []; S.opened.clear(); S.blocked.clear(); S.outcome = ""; $("chip").textContent = ""; init(true); }

document.addEventListener("click", (e) => {
  const t = (e.target as HTMLElement).closest<HTMLElement>("[data-act]"); if (!t) return;
  const a = t.dataset.act!, w = S.wallets;
  if (a === "seal") guard("Sealing and listing on Stellar…", sealAndList);
  else if (a === "random") { const s = S.sealed!, n = new Set<number>(); const buf = crypto.getRandomValues(new Uint32Array(RANDOM_TILES * 4)); for (const v of buf) { if (n.size >= RANDOM_TILES) break; n.add(v % s.tiles); } openTiles([...n]); }
  else if (a === "pay") guard("Paying…", payAndOpen);
  else if (a === "proof") guard("Filing the proof…", fileProof);
  else if (a === "collect") guard("Collecting…", collect);
  else if (a === "download") download();
  else if (a === "again") restart();
  else if (a === "reset") { resetWallets(); location.reload(); }
  void w;
});
document.addEventListener("change", (e) => {
  const t = e.target as HTMLInputElement | HTMLSelectElement;
  if (t.id === "sample") { S.sampleId = t.value; S.upload = null; guard("Loading photo…", previewChoice); }
  else if (t.id === "upload") { S.upload = (t as HTMLInputElement).files?.[0] ?? null; guard("Loading photo…", previewChoice); }
  else if (t.id === "cheat") S.cheat = (t as HTMLInputElement).checked;
});

// ---------- rendering ----------
const wait = () => Math.max(0, Math.ceil((S.deadline * 1000 - Date.now()) / 1000) + 2);
function actions(): string {
  const busy = S.busy ? `<div class="note">${S.busy}</div>` : "";
  const err = S.error ? `<div class="note bad">${icon("alert")}<span>${esc(S.error)}</span></div>` : "";
  const off = S.busy ? "disabled" : "";
  switch (S.stage) {
    case "boot": return `<div class="card"><h1>Safelight</h1><p>Setting up two demo wallets on Stellar testnet…</p>${err}</div>`;
    case "setup": return `<div class="card">
      <h1>Sell the photo. Keep the proof.</h1>
      <p>A client abroad sees the real photo, tile by tile, before paying. The money moves only if the file matches what they saw. No referee.</p>
      <p class="who">Photographer</p>
      <div class="field"><label for="sample">Photo</label><select id="sample">${SAMPLES.map((x) => `<option value="${x.id}" ${x.id === S.sampleId && !S.upload ? "selected" : ""}>${x.name}</option>`).join("")}</select>
      <label for="upload">or your own (long edge is scaled to ${config.maxEdge} px)</label><input type="file" id="upload" accept="image/*"></div>
      <label class="check"><input type="checkbox" id="cheat" ${S.cheat ? "checked" : ""}><span>Cheat: send a different picture in the bottom-right corner, but show the original as the preview</span></label>
      ${busy}${err}
      <button class="primary" data-act="seal" ${off || !S.contractOk ? "disabled" : ""}>${icon("lock")}Seal and list for ${config.priceXlm} XLM</button>
      ${S.contractOk ? "" : `<div class="note bad">${icon("alert")}<span>No contract at ${short(config.contract)} on this network (testnet resets). Run <code>npm run deploy</code>.</span></div>`}
    </div>`;
    case "sealing": return `<div class="card"><h1>Sealing</h1><p>Cutting the photo into tiles, encrypting each with its own key, and building the fingerprint. ${S.busy ? "Then listing it on Stellar." : ""}</p>${err}</div>`;
    case "inspect": return `<div class="card">
      <p class="who">Client · checks before paying</p>
      <ul class="checks">${S.termsOk.map((c) => `<li class="${c.ok ? "yes" : "no"}">${icon(c.ok ? "check" : "x")}${c.label}</li>`).join("")}</ul>
      <p>Tap the photo to open spots. For a wider net, open ${RANDOM_TILES} random tiles.</p>
      <div class="row"><button data-act="random" ${off}>${icon("unlock")}Open ${RANDOM_TILES} random tiles</button></div>
      ${S.blocked.size ? `<div class="note bad">${icon("alert")}<span>A tile you opened does not match its preview. Paying would be a mistake.</span></div>` : S.opened.size ? `<div class="note ok">${icon("shield")}<span>${S.opened.size} tiles opened, all match.</span></div>` : ""}
      ${busy}${err}
      <button class="primary" data-act="pay" ${off || S.termsOk.some((c) => !c.ok) ? "disabled" : ""}>Pay ${config.priceXlm} XLM</button>
      <p class="who">Payment stays locked in the contract until the key is revealed and the complaint window closes.</p>
    </div>`;
    case "paying": return `<div class="card"><p class="who">Client and photographer</p><h1>Paying, then revealing the key</h1><p>Two transactions: the client locks the price, the photographer publishes the key.</p>${err}</div>`;
    case "opening": return `<div class="card"><p class="who">Client</p><h1>Opening every tile</h1><div class="bar"><i style="width:${(S.progress * 100).toFixed(0)}%"></i></div>${err}</div>`;
    case "delivered": {
      const left = wait();
      return `<div class="card"><p class="who">Client and photographer</p><h1>Delivered</h1>
        <div class="note ok">${icon("shield")}<span>All ${S.sealed!.tiles.toLocaleString()} tiles match the fingerprint.</span></div>
        <button data-act="download">${icon("download")}Download the full photo (PNG)</button>
        <p>${left > 0 ? `The photographer can collect in <b>${left} s</b>, once the complaint window closes.` : "The complaint window is closed."}</p>
        ${busy}${err}
        <button class="primary" data-act="collect" ${off || left > 0 ? "disabled" : ""}>Photographer collects ${config.priceXlm} XLM</button></div>`;
    }
    case "fraud": return `<div class="card"><p class="who">Client</p><h1>The file is not the preview</h1>
      <div class="note bad">${icon("alert")}<span>${S.bad.length.toLocaleString()} tiles fail the check. Tile ${S.bad[0]} goes to the contract as proof.</span></div>
      ${busy}${err}
      <button class="danger" data-act="proof" ${off}>Prove it and get refunded</button></div>`;
    case "done": return `<div class="card"><h1>${S.outcome === "refunded" ? "Client refunded" : "Photographer paid"}</h1>
      <p>${S.outcome === "refunded" ? `${config.priceXlm} XLM went back to the client. The contract checked one tile and nothing else.` : `${config.priceXlm} XLM went to the photographer. Nobody approved it.`}</p>
      ${err}<div class="row"><button class="primary" data-act="again">${icon("reset")}Run it again</button></div></div>`;
  }
}
function render() {
  $("actions").innerHTML = actions();
  $("caption").innerHTML = S.caption;
  $("veil").classList.toggle("on", S.stage === "boot");
  $("veil").innerHTML = S.stage === "boot" ? `<div><strong>Opening the darkroom</strong><span>Creating two throwaway testnet wallets and funding them.</span></div>` : "";
  $("ledger").innerHTML = S.steps.length ? S.steps.map((s) => `<li><span>${s.label}</span><a href="${config.explorerTx}${s.hash}" target="_blank" rel="noopener">${short(s.hash)}${icon("link")}</a></li>`).join("") : `<li class="empty">Every step is a Stellar transaction. They appear here.</li>`;
  const w = S.wallets;
  $("wallets").innerHTML = w ? [["Photographer", w.seller.publicKey(), S.balances[0]], ["Client", w.buyer.publicKey(), S.balances[1]]].map(([n, k, b]) =>
    `<div class="wallet"><span>${n}</span><span>${(b as number).toLocaleString(undefined, { maximumFractionDigits: 2 })} XLM</span><a href="${config.explorerAccount}${k}" target="_blank" rel="noopener">${short(k as string)}</a></div>`).join("") +
    `<button class="mini" data-act="reset">${icon("reset")}New wallets</button>` : "";
  $("metrics").innerHTML = S.metrics.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("");
}
setInterval(() => { if (S.stage === "delivered") render(); }, 1000);

async function init(wallets = false) {
  try {
    S.contractOk = await chain.contractExists();
    if (!wallets || !S.wallets) { render(); S.wallets = await loadWallets(); }
    await refreshBalances();
    S.stage = "setup"; S.upload = null; render();
    await previewChoice(); render();
  } catch (e) { S.error = e instanceof Error ? e.message : String(e); S.stage = "setup"; render(); }
}
render();
init();
