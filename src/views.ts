// All markup. Plain functions of the shared state; events are wired in main.ts through data-act attributes.
import { config } from "./config";
import { freeTiles } from "./core/handover";
import { OPEN_RADIUS, RANDOM_TILES } from "./flow";
import { $, esc, icon, myWallet, S, SAMPLES, short, type Stage } from "./state";

const ROLE = { p: `<span class="role p">Photographer</span>`, c: `<span class="role c">Client</span>` };
const price = () => `${config.priceXlm} XLM`;
const off = () => (S.busy ? "disabled" : "");
const secondsLeft = () => Math.max(0, Math.ceil((S.deadline * 1000 - Date.now()) / 1000) + 2);

const note = (kind: "ok" | "bad" | "wait", ic: string, text: string) => `<div class="note ${kind}">${icon(ic)}<span>${text}</span></div>`;
const status = () =>
  (S.busy ? `<div class="note wait"><i class="spin"></i><span>${esc(S.busy)}</span></div>` : "") +
  (S.error ? note("bad", "alert", esc(S.error)) : "") + (S.notice && !S.busy ? `<p class="fine">${esc(S.notice)}</p>` : "");
const turn = (who: "p" | "c", text: string) => `<p class="turn">${ROLE[who]}<span>${text}</span></p>`;
const copyBox = (id: string, value: string, label: string) => `<div class="code"><label for="${id}">${label}</label><textarea id="${id}" readonly rows="3">${esc(value)}</textarea><button class="ghost" data-act="copy" data-for="${id}">${icon("copy")}Copy</button></div>`;
const addressCard = (label: string, pub: string) => `<div class="addr"><span>${label}</span><code id="addr">${pub}</code><button class="ghost" data-act="copy" data-for="addr">${icon("copy")}Copy</button></div>`;

// ---------- the step rail ----------
const STEPS = [["Seal and list", "Photographer"], ["Check the file", "Client"], ["Pay", "Client"], ["Unlock", "Photographer"], ["Settle", "Both"]];
function railIndex(): number {
  const at: Partial<Record<Stage, number>> = { boot: -1, "p-setup": 0, "p-sealing": 0, "p-listed": 1, "c-start": 1, "c-inspect": 1, "c-paying": 2, "c-waiting": 3, "c-opening": 3, "p-revealed": 4, "c-delivered": 4, "c-fraud": 4, done: 5 };
  if (S.stage === "p-listed" && S.onchain && S.onchain.state !== "Listed") return 3;
  return at[S.stage] ?? 0;
}
export function rail() {
  const now = railIndex();
  return STEPS.map(([name, who], i) => `<li class="${i < now ? "done" : i === now ? "now" : ""}"><span class="n">${i < now ? icon("check") : i + 1}</span><b>${name}</b><em>${who}</em></li>`).join("");
}

// ---------- the stage ----------
export function edge(): string {
  const s = S.sealed;
  if (s) return `<span>SALE ${S.id}</span><span>${s.tiles.toLocaleString()} TILES</span><span>${s.columns * s.side} x ${s.rows * s.side} PX</span><span>${S.chip.toUpperCase()}</span>`;
  if (S.raw) return `<span>${S.raw.width} x ${S.raw.height} PX</span><span>${((S.raw.width * S.raw.height) / 1e6).toFixed(1)} MP</span><span>${S.chip.toUpperCase()}</span>`;
  return `<span>NO PHOTO YET</span>`;
}
export function emptyStage(): string {
  if (S.stage === "c-start" || (S.mode === "client" && !S.sealed))
    return `<label class="drop" for="file">${icon("file")}<b>Drop the sealed file here</b><span>or choose it. It ends in .safelight and the photographer sends it to you.</span><input id="file" type="file" accept=".safelight" hidden></label>`;
  if (!S.sealed && !S.raw && (S.stage === "p-listed" || S.stage === "p-revealed")) return `<div class="drop plain">${icon("lock")}<b>Sealed and listed</b><span>The photo itself is not kept in this browser after a reload. The client has the encrypted copy.</span></div>`;
  return "";
}

// ---------- the action panel ----------
export function panel(): string {
  switch (S.stage) {
    case "boot": return `<div class="card">${turn("p", "Getting ready")}<h3>Setting up</h3><p>Creating a throwaway testnet wallet for this browser and funding it. This takes a few seconds.</p>${status()}</div>`;
    case "p-setup": return photographerSetup();
    case "p-sealing": return `<div class="card">${turn("p", "Working")}<h3>Sealing the photo</h3><p>Cutting it into tiles, locking each with its own key, and building the fingerprint. ${S.busy ? "Then listing it on Stellar." : ""}</p>${status()}<div class="bar indet"><i></i></div></div>`;
    case "p-listed": return photographerListed();
    case "p-revealed": return photographerRevealed();
    case "c-start": return clientStart();
    case "c-inspect": return clientInspect();
    case "c-paying": return `<div class="card">${turn("c", "Paying")}<h3>${S.mode === "demo" ? "Paying, then the key" : "Paying"}</h3><p>${S.mode === "demo" ? "Two transactions: you lock the price, then the photographer's side publishes the key." : "One transaction. The price is locked in the contract, not sent to the photographer."}</p>${status()}<div class="bar indet"><i></i></div></div>`;
    case "c-waiting": return clientWaiting();
    case "c-opening": return `<div class="card">${turn("c", "Checking")}<h3>Opening every tile</h3><p>Your browser decrypts each tile and checks it against the fingerprint.</p><div class="bar"><i style="width:${(S.progress * 100).toFixed(0)}%"></i></div>${status()}</div>`;
    case "c-delivered": return delivered();
    case "c-fraud": return `<div class="card">${turn("c", "Your turn")}<h3>The file is not the preview</h3>
      ${note("bad", "alert", `${S.bad.length.toLocaleString()} tiles fail the check, shown in red on the photo. Tile ${S.bad[0]} goes to the contract as proof.`)}
      <p>The contract opens that one tile, sees it does not match what was committed, and sends your ${price()} back.</p>
      ${status()}<button class="danger" data-act="proof" ${off()}>${icon("shield")}Prove it and get refunded</button></div>`;
    case "done": return done();
  }
}

function photographerSetup(): string {
  const two = S.mode === "photographer", w = S.wallets.seller;
  return `<div class="card">${turn("p", "Your turn")}<h3>Choose the photo</h3>
    <div class="thumbs" role="radiogroup" aria-label="Sample photo">${SAMPLES.map((x) => `<button class="thumb" role="radio" aria-checked="${x.id === S.sampleId && !S.upload}" data-act="sample" data-id="${x.id}"><img src="${import.meta.env.BASE_URL}samples/thumbs/${x.id}" alt="${x.name}" width="240" height="160"><span>${x.name}</span></button>`).join("")}</div>
    <label class="file" for="upload">${icon("upload")}<span>${S.upload ? esc(S.upload.name) : "Or use your own photo"}</span><input type="file" id="upload" accept="image/*" hidden></label>
    ${two ? `<div class="field"><label for="buyer">Client's address</label><input id="buyer" value="${esc(S.buyerInput)}" placeholder="G… (they copy it from their page)" spellcheck="false" autocomplete="off"></div>` : ""}
    <details class="adv"><summary>Test a dishonest file</summary><label class="check"><input type="checkbox" id="cheat" ${S.cheat ? "checked" : ""}><span>Put a different picture in the bottom-right corner but keep the original as the preview</span></label></details>
    ${status()}
    <button class="primary" data-act="seal" ${off() || !S.contractOk ? "disabled" : ""}>${icon("lock")}Seal and list for ${price()}</button>
    ${S.contractOk ? "" : note("bad", "alert", `No contract at ${short(config.contract)} on this network (testnet resets). Run <code>npm run deploy</code>.`)}
    ${two && w ? `<p class="fine">Your wallet: <a href="${config.explorerAccount}${w.publicKey()}" target="_blank" rel="noopener">${short(w.publicKey())}</a>, ${(S.balances.seller ?? 0).toLocaleString(undefined, { maximumFractionDigits: 0 })} XLM</p>` : ""}</div>`;
}

function photographerListed(): string {
  const on = S.onchain?.state ?? "Listed", paid = on !== "Listed";
  const left = S.ps ? freeTiles(S.ps.tiles, config.freeTilePct, config.freeTileMin) - S.ps.released.size : 0;
  return `<div class="card">${turn("p", paid ? "Publishing the key" : "Waiting for the client")}<h3>${paid ? "The client paid" : "Listed on Stellar"}</h3>
    ${S.fileBytes ? `<p><b>1.</b> Send the sealed file to the client by any route: email, a drive link, a message. It is encrypted.</p><button data-act="file">${icon("download")}Download the sealed file again</button>` : ""}
    <p><b>${S.fileBytes ? "2." : "1."}</b> When the client wants to look at a few spots, they send you a request code. Paste it here.</p>
    <div class="field"><label for="req">Request code</label><textarea id="req" rows="2" placeholder="SLR1.…" spellcheck="false">${esc(S.requestInput)}</textarea></div>
    <button data-act="answer" ${!S.requestInput.trim() || paid ? "disabled" : ""}>${icon("unlock")}Open those tiles</button>
    ${S.keysOut ? copyBox("keysOut", S.keysOut, `Send this back (${S.keysCount} tiles)`) : ""}
    <p class="fine">${paid ? "" : `You can open up to ${Math.max(0, left)} more tiles before payment.`} When the client pays, this page publishes the key by itself. Keep it open.</p>
    ${status()}</div>`;
}

function photographerRevealed(): string {
  const left = secondsLeft();
  return `<div class="card">${turn("p", "Key published")}<h3>The client can open the photo</h3>
    ${note("ok", "check", "The key is public on Stellar. If the file is honest, the money is yours once the complaint window closes.")}
    <p>${left > 0 ? `You can collect in <b>${left} s</b>.` : "The complaint window is closed."}</p>
    ${status()}<button class="primary" data-act="collect" ${off() || left > 0 ? "disabled" : ""}>Collect ${price()}</button></div>`;
}

function clientStart(): string {
  const w = S.wallets.buyer;
  return `<div class="card">${turn("c", "Your turn")}<h3>Open the file you were sent</h3>
    <p>The photographer needs your address to list the sale. Copy it to them first, then open the sealed file they send back.</p>
    ${w ? addressCard("Your address", w.publicKey()) : ""}
    ${w ? `<p class="fine">${(S.balances.buyer ?? 0).toLocaleString(undefined, { maximumFractionDigits: 0 })} testnet XLM in this browser's wallet. <a href="${config.explorerAccount}${w.publicKey()}" target="_blank" rel="noopener">View on explorer</a></p>` : ""}
    ${status()}</div>`;
}

function clientInspect(): string {
  const two = S.mode === "client", n = S.sel.size, bad = S.blocked.size > 0, ready = S.termsOk.every((c) => c.ok) && !bad;
  const keysBox = two && S.requestOut
    ? `${copyBox("reqOut", S.requestOut, `Send this to the photographer (${n} tiles)`)}
       <div class="field"><label for="keysIn">Their reply</label><textarea id="keysIn" rows="2" placeholder="SLK1.…" spellcheck="false">${esc(S.keysInput)}</textarea></div>
       <button data-act="applykeys" ${S.keysInput.trim() ? "" : "disabled"}>${icon("unlock")}Open the tiles</button>` : "";
  return `<div class="card">${turn("c", two ? "Your turn" : "You are the client")}<h3>Check before you pay</h3>
    <ul class="checks">${S.termsOk.map((c) => `<li class="${c.ok ? "yes" : "no"}">${icon(c.ok ? "check" : "x")}${c.label}</li>`).join("")}</ul>
    <p>Tap the photo where it matters. The photographer opens those tiles, and your browser checks each one.</p>
    <div class="row"><button class="ghost" data-act="random" ${off()}>${icon("dice")}Add ${RANDOM_TILES} random tiles</button>${n ? `<button class="ghost" data-act="clear">Clear</button>` : ""}</div>
    ${!S.requestOut ? `<button data-act="request" ${n && !S.busy ? "" : "disabled"}>${icon("unlock")}${two ? `${n ? `Create a request for ${n} tile${n === 1 ? "" : "s"}` : "Tap the photo to choose spots"}` : n ? `Open ${n} tile${n === 1 ? "" : "s"}` : "Tap the photo to choose spots"}</button>` : ""}
    ${keysBox}
    ${bad ? note("bad", "alert", "A tile you opened does not match its preview. Paying would be a mistake.") : S.opened.size ? note("ok", "shield", `${S.opened.size} tiles opened, all match.`) : ""}
    ${status()}
    <button class="primary" data-act="pay" ${off() || !ready ? "disabled" : ""}>Pay ${price()}</button>
    <p class="fine">Your ${price()} stays in the contract until the key is public and the complaint window closes.</p></div>`;
}

function clientWaiting(): string {
  const left = Math.ceil((S.deadline * 1000 - Date.now()) / 1000), late = S.onchain?.state === "Paid" && S.deadline > 0 && left < -2;
  return `<div class="card">${turn("c", "Waiting for the photographer")}<h3>Paid. Waiting for the key</h3>
    <p>${price()} is locked in the contract. The photographer's page publishes the key as soon as it sees your payment, and this page opens the photo by itself.</p>
    ${late ? `${note("bad", "alert", "The photographer did not publish the key in time. You can take your money back.")}<button class="danger" data-act="reclaim" ${off()}>Take ${price()} back</button>`
      : `<div class="note wait"><i class="spin"></i><span>${S.deadline > 0 ? `Checking Stellar every ${config.pollSec} s. You can take your money back in ${Math.max(0, left)} s if no key appears.` : "Checking Stellar…"}</span></div>`}
    ${status()}</div>`;
}

function delivered(): string {
  const left = secondsLeft(), demo = S.mode === "demo";
  return `<div class="card">${turn("c", "Delivered")}<h3>The photo is yours</h3>
    ${note("ok", "shield", `All ${S.sealed!.tiles.toLocaleString()} tiles match the fingerprint.`)}
    <button data-act="download">${icon("download")}Download the full photo (PNG)</button>
    <p>${left > 0 ? `The photographer can collect in <b>${left} s</b>, once the complaint window closes.` : "The complaint window is closed."}</p>
    ${status()}
    ${demo ? `<button class="primary" data-act="collect" ${off() || left > 0 ? "disabled" : ""}>Collect ${price()} as the photographer</button>` : `<p class="fine">The photographer collects from their own page.</p>`}</div>`;
}

function done(): string {
  const refund = S.outcome === "refunded", two = S.mode !== "demo";
  const who = S.mode === "photographer" ? (refund ? "The client was refunded" : `You were paid ${price()}`) : S.mode === "client" ? (refund ? `You were refunded ${price()}` : "Sale complete") : refund ? "Client refunded" : "Photographer paid";
  return `<div class="card">${turn(refund ? "c" : "p", "Finished")}<h3>${who}</h3>
    <p>${refund ? `${price()} went back to the client. The contract checked one tile and nothing else.` : `${price()} went to the photographer. Nobody approved it.`}</p>
    ${S.error ? status() : ""}<button class="primary" data-act="again">${icon("reset")}${two ? "Start another sale" : "Run it again"}</button></div>`;
}

// ---------- details ----------
export function ledger(): string {
  return S.steps.length ? S.steps.map((s) => `<li><span>${s.label}</span><a href="${config.explorerTx}${s.hash}" target="_blank" rel="noopener">${short(s.hash)}${icon("link")}</a></li>`).join("") : `<li class="empty">Every step is a Stellar transaction. They appear here.</li>`;
}
export function wallets(): string {
  const rows = (["seller", "buyer"] as const).filter((r) => S.wallets[r]).map((r) => {
    const k = S.wallets[r]!.publicKey();
    return `<div class="wallet"><span>${r === "seller" ? "Photographer" : "Client"}</span><span>${(S.balances[r] ?? 0).toLocaleString(undefined, { maximumFractionDigits: 2 })} XLM</span><a href="${config.explorerAccount}${k}" target="_blank" rel="noopener">${short(k)}</a></div>`;
  });
  return rows.join("") + (rows.length ? `<button class="mini" data-act="reset">${icon("reset")}New wallets</button>` : `<p class="fine">Wallets are created when you open a demo.</p>`);
}
export const metrics = () => S.metrics.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("") || `<dt>Nothing yet</dt><dd>Seal a photo to measure it</dd>`;
export const modeNote = () =>
  S.mode === "demo" ? "One browser plays both people. The hand-over is simulated inside this page, but every payment and key release is a real Stellar transaction."
  : S.mode === "photographer" ? "You are the photographer. Open the client page in a second browser, or send the link to a real client."
  : S.mode === "client" ? "You are the client. Your wallet lives in this browser only. The photographer is in another browser." : "";
void $; void myWallet;
