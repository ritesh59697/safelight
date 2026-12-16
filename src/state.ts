// One shared state object and a render hook. Nothing here talks to the network.
import type { Keypair } from "@stellar/stellar-sdk";
import type { OnChainSale } from "./chain/safelight";
import type { Sealed } from "./core/seal";
import type { Raw } from "./image";

export type Mode = "demo" | "photographer" | "client";
export type Stage =
  | "boot" | "p-setup" | "p-sealing" | "p-listed" | "p-revealed"
  | "c-start" | "c-inspect" | "c-paying" | "c-waiting" | "c-opening" | "c-delivered" | "c-fraud" | "done";

/** What the photographer's side keeps: enough to hand out tile keys and publish the master key. */
export interface PhotographerSale { id: bigint; master: Uint8Array; seller: string; buyer: string; tiles: number; side: number; price: bigint; released: Set<number> }

export const SAMPLES = [
  { id: "lake-mountain.jpg", name: "Lake and mountain", note: "5184 x 3456" },
  { id: "greek-lake.jpg", name: "Greek mountain lake", note: "6960 x 4640" },
];

export const S = {
  mode: null as Mode | null, stage: "boot" as Stage, error: "", busy: "", notice: "",
  wallets: {} as { seller?: Keypair; buyer?: Keypair }, balances: {} as { seller?: number; buyer?: number }, contractOk: true,
  // photographer
  sampleId: SAMPLES[0].id, upload: null as File | null, cheat: false, buyerInput: "",
  raw: null as Raw | null, ps: null as PhotographerSale | null, fileBytes: null as Uint8Array | null, fileName: "",
  requestInput: "", keysOut: "", keysCount: 0,
  // client
  sealed: null as Sealed | null, root: new Uint8Array(32), id: 0n, onchain: null as OnChainSale | null,
  termsOk: [] as { label: string; ok: boolean }[],
  sel: new Set<number>(), opened: new Set<number>(), blocked: new Set<number>(), bad: [] as number[],
  requestOut: "", keysInput: "", rawOpened: null as Uint8Array | null,
  // shared
  steps: [] as { label: string; hash: string }[], deadline: 0, outcome: "" as "" | "settled" | "refunded", progress: 0,
  metrics: [] as [string, string][], caption: "", chip: "",
};

let renderer: () => void = () => {};
export const setRenderer = (fn: () => void) => { renderer = fn; };
export const render = () => renderer();

export const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
export const short = (s: string) => `${s.slice(0, 6)}…${s.slice(-4)}`;
export const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`;
export const secs = (ms: number) => `${(ms / 1000).toFixed(2)} s`;
export const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
export const icon = (n: string) => `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`;
export const myWallet = () => (S.mode === "photographer" ? S.wallets.seller : S.mode === "client" ? S.wallets.buyer : S.wallets.buyer ?? S.wallets.seller);
