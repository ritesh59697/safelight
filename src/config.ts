import file from "../deployments/testnet.json";

type Env = Record<string, string | undefined>;
const env: Env = (import.meta as unknown as { env?: Env }).env ?? (globalThis as unknown as { process?: { env: Env } }).process?.env ?? {};

/** deployments/testnet.json, any value overridable with VITE_SAFELIGHT_<NAME>. */
const pick = <T extends string | number>(name: string, fallback: T): T => {
  const v = env["VITE_SAFELIGHT_" + name];
  return (v === undefined || v === "" ? fallback : typeof fallback === "number" ? Number(v) : v) as T;
};

export const config = {
  network: file.network,
  passphrase: pick("PASSPHRASE", file.passphrase),
  rpc: pick("RPC", file.rpc),
  friendbot: pick("FRIENDBOT", file.friendbot),
  explorerTx: pick("EXPLORER_TX", file.explorerTx),
  explorerContract: pick("EXPLORER_CONTRACT", file.explorerContract),
  explorerAccount: pick("EXPLORER_ACCOUNT", file.explorerAccount),
  contract: pick("CONTRACT", file.contract),
  priceXlm: pick("PRICE_XLM", file.priceXlm),
  revealWindowSec: pick("REVEAL_WINDOW", file.revealWindowSec),
  disputeWindowSec: pick("DISPUTE_WINDOW", file.disputeWindowSec),
  tileSide: pick("TILE_SIDE", file.tileSide),
  maxEdge: pick("MAX_EDGE", file.maxEdge),
  freeTilePct: pick("FREE_TILE_PCT", file.freeTilePct),
  freeTileMin: pick("FREE_TILE_MIN", file.freeTileMin),
  pollSec: pick("POLL_SEC", file.pollSec),
};
