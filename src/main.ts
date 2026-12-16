import { config } from "./config";
import { drawMarks, photoCanvas } from "./canvas";
import * as flow from "./flow";
import { drawHero } from "./landing";
import { $, S, setRenderer, type Mode } from "./state";
import * as v from "./views";

const app = $("app"), pick = $("pick");
let lastPanel = "";

/** Re-render everything, keeping the focused field and its caret when the markup is rebuilt. */
function render() {
  const mode = S.mode;
  app.hidden = !mode; pick.hidden = !!mode;
  document.querySelectorAll<HTMLElement>(".tabs [data-start]").forEach((t) => t.setAttribute("aria-selected", String(t.dataset.start === mode)));
  $("modeNote").textContent = v.modeNote();
  if (mode) {
    const html = v.panel();
    if (html !== lastPanel) {
      const a = document.activeElement as HTMLInputElement | HTMLTextAreaElement | null, id = a?.id && $("panel").contains(a) ? a.id : "";
      const at = id ? a!.selectionStart : null;
      $("panel").innerHTML = html; lastPanel = html;
      if (id) { const el = document.getElementById(id) as HTMLInputElement | null; if (el) { el.focus(); if (at !== null && el.setSelectionRange) try { el.setSelectionRange(at, at); } catch { /* not a text field */ } } }
    }
    $("rail").innerHTML = v.rail();
    $("caption").innerHTML = S.caption;
    $("edge").innerHTML = v.edge();
    const empty = v.emptyStage(); $("empty").innerHTML = empty;
    $("frame").classList.toggle("blank", !!empty);
  }
  $("ledger").innerHTML = v.ledger(); $("wallets").innerHTML = v.wallets(); $("metrics").innerHTML = v.metrics();
}
setRenderer(render);
setInterval(() => { if (S.stage === "c-delivered" || S.stage === "p-revealed" || S.stage === "c-waiting") render(); }, 1000);

// ---------- events ----------
const start = (mode: Mode) => { history.replaceState(null, "", `#${mode}`); void flow.enter(mode); $("try").scrollIntoView({ behavior: "smooth", block: "start" }); };
document.addEventListener("click", (e) => {
  const t = e.target as HTMLElement;
  const go = t.closest<HTMLElement>("[data-start]");
  if (go) { e.preventDefault(); start(go.dataset.start as Mode); return; }
  const a = t.closest<HTMLElement>("[data-act]"); if (!a) return;
  switch (a.dataset.act) {
    case "sample": S.sampleId = a.dataset.id!; S.upload = null; void flow.guard("Loading photo…", flow.previewChoice); break;
    case "seal": void flow.guard(S.mode === "demo" ? "Sealing and listing on Stellar…" : "Sealing…", flow.sealAndList).then(() => void 0); break;
    case "random": flow.selectRandom(); break;
    case "clear": flow.clearSelection(); break;
    case "request": flow.requestKeys(); break;
    case "applykeys": flow.applyPastedKeys(); break;
    case "answer": flow.answerRequest(); break;
    case "file": flow.downloadFile(); break;
    case "pay": void flow.guard("Paying…", flow.pay); break;
    case "proof": void flow.guard("Filing the proof…", flow.fileProof); break;
    case "reclaim": void flow.guard("Taking the money back…", flow.takeMoneyBack); break;
    case "collect": void flow.guard("Collecting…", flow.collect); break;
    case "download": flow.downloadPhoto(); break;
    case "again": void flow.again(); break;
    case "reset": flow.newWallets(); break;
    case "copy": { const el = document.getElementById(a.dataset.for!) as HTMLTextAreaElement | HTMLElement; void navigator.clipboard.writeText("value" in el ? (el as HTMLTextAreaElement).value : el.textContent ?? ""); a.lastChild!.textContent = "Copied"; setTimeout(() => (a.lastChild!.textContent = "Copy"), 1500); break; }
  }
});
document.addEventListener("input", (e) => {
  const t = e.target as HTMLInputElement | HTMLTextAreaElement;
  if (t.id === "req") { S.requestInput = t.value; S.keysOut = ""; const b = document.querySelector<HTMLButtonElement>('[data-act="answer"]'); if (b) b.disabled = !t.value.trim(); }
  else if (t.id === "keysIn") { S.keysInput = t.value; const b = document.querySelector<HTMLButtonElement>('[data-act="applykeys"]'); if (b) b.disabled = !t.value.trim(); }
  else if (t.id === "buyer") S.buyerInput = t.value;
});
document.addEventListener("change", (e) => {
  const t = e.target as HTMLInputElement;
  if (t.id === "upload") { S.upload = t.files?.[0] ?? null; void flow.guard("Loading photo…", flow.previewChoice); }
  else if (t.id === "cheat") S.cheat = t.checked;
  else if (t.id === "file" && t.files?.[0]) void flow.loadFile(t.files[0]);
});
// Dropping a sealed file onto the stage.
const frame = $("frame");
frame.addEventListener("dragover", (e) => { if (S.stage === "c-start") { e.preventDefault(); frame.classList.add("over"); } });
frame.addEventListener("dragleave", () => frame.classList.remove("over"));
frame.addEventListener("drop", (e) => { frame.classList.remove("over"); const f = e.dataTransfer?.files[0]; if (S.stage === "c-start" && f) { e.preventDefault(); void flow.loadFile(f); } });
photoCanvas.addEventListener("click", (e) => flow.selectAround(e));
window.addEventListener("resize", () => drawMarks());

const link = $<HTMLAnchorElement>("contractLink"); link.href = config.explorerContract + config.contract; link.textContent = config.contract;
render();
void drawHero();
const first = location.hash.slice(1);
if (first === "demo" || first === "photographer" || first === "client") { void flow.enter(first); requestAnimationFrame(() => $("try").scrollIntoView()); }
