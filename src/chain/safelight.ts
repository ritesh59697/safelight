// Calls to the Safelight Soroban contract (contract/src/lib.rs) on Stellar testnet.
import { Address, Asset, BASE_FEE, Contract, Keypair, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { config } from "../config";
import { toHex, type Sealed } from "../core/seal";
import { sha256 } from "@noble/hashes/sha2";

export const server = new rpc.Server(config.rpc, { timeout: 30_000 });
export const STROOPS = 10_000_000n;
export const nativeToken = () => Asset.native().contractId(config.passphrase);

export const CONTRACT_ERRORS: Record<number, string> = {
  1: "sale not found", 2: "wrong step for this sale", 3: "bad terms", 4: "key does not match the committed hash", 5: "too late",
  6: "too early", 7: "tile is malformed", 8: "tile is not part of the committed photo", 9: "the tile is honest, so there is nothing to dispute",
};

export interface Step { label: string; hash: string }
export type Log = (s: Step) => void;

const sym = (s: string) => xdr.ScVal.scvSymbol(s);
const bytes = (b: Uint8Array) => xdr.ScVal.scvBytes(Buffer.from(b));
const addr = (a: string) => new Address(a).toScVal();
const u32 = (n: number) => nativeToScVal(n, { type: "u32" });
const u64 = (n: number | bigint) => nativeToScVal(BigInt(n), { type: "u64" });

/** Soroban structs are maps with symbol keys in sorted order. */
const struct = (fields: Record<string, xdr.ScVal>) =>
  xdr.ScVal.scvMap(Object.keys(fields).sort().map((k) => new xdr.ScMapEntry({ key: sym(k), val: fields[k] })));

export interface Terms { seller: string; buyer: string; price: bigint; root: Uint8Array; keyHash: Uint8Array; tiles: number; side: number; revealWindow: number; disputeWindow: number }

export const termsOf = (seller: string, buyer: string, price: bigint, s: Sealed, root: Uint8Array, master: Uint8Array): Terms => ({
  seller, buyer, price, root, keyHash: sha256(master), tiles: s.tiles, side: s.side,
  revealWindow: config.revealWindowSec, disputeWindow: config.disputeWindowSec,
});

const termsVal = (t: Terms) => struct({
  seller: addr(t.seller), buyer: addr(t.buyer), token: addr(nativeToken()),
  price: nativeToScVal(t.price, { type: "i128" }), root: bytes(t.root), key_hash: bytes(t.keyHash),
  tiles: u32(t.tiles), side: u32(t.side), reveal_window: u64(t.revealWindow), dispute_window: u64(t.disputeWindow),
});

export class ContractError extends Error {
  constructor(public code: number | null, message: string) { super(message); }
}

function explain(text: string): ContractError {
  const m = /Error\(Contract, #(\d+)\)/.exec(text);
  if (m) return new ContractError(Number(m[1]), CONTRACT_ERRORS[Number(m[1])] ?? `contract error ${m[1]}`);
  return new ContractError(null, text.slice(0, 300));
}

/** Simulate, sign, send and wait. Returns the transaction hash and the decoded return value. */
async function invoke(who: Keypair, method: string, args: xdr.ScVal[], label: string, log?: Log) {
  const account = await server.getAccount(who.publicKey());
  const built = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: config.passphrase })
    .addOperation(new Contract(config.contract).call(method, ...args)).setTimeout(120).build();
  const sim = await server.simulateTransaction(built);
  if (rpc.Api.isSimulationError(sim)) throw explain(sim.error);
  const tx = rpc.assembleTransaction(built, sim).build();
  tx.sign(who);
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") throw explain(JSON.stringify(sent.errorResult ?? sent));
  const done = await server.pollTransaction(sent.hash, { attempts: 40, sleepStrategy: () => 1000 });
  if (done.status !== "SUCCESS") throw explain(`transaction ${sent.hash} ${done.status}`);
  log?.({ label, hash: sent.hash });
  return { hash: sent.hash, value: done.returnValue ? scValToNative(done.returnValue) : undefined };
}

export const list = (seller: Keypair, t: Terms, log?: Log) =>
  invoke(seller, "list", [termsVal(t)], "Photo listed", log).then((r) => BigInt(r.value as bigint | number));
export const pay = (buyer: Keypair, id: bigint, log?: Log) => invoke(buyer, "pay", [u64(id)], "Client paid", log);
export const reveal = (seller: Keypair, id: bigint, master: Uint8Array, log?: Log) => invoke(seller, "reveal", [u64(id), bytes(master)], "Key revealed", log);
export const settle = (who: Keypair, id: bigint, log?: Log) => invoke(who, "settle", [u64(id)], "Photographer paid", log);
export const reclaim = (who: Keypair, id: bigint, log?: Log) => invoke(who, "reclaim", [u64(id)], "Client took the money back", log);
export const dispute = (who: Keypair, id: bigint, p: { index: number; preview: Uint8Array; tileKeyHash: Uint8Array; cipher: Uint8Array; path: Uint8Array[] }, log?: Log) =>
  invoke(who, "dispute", [u64(id), u32(p.index), bytes(p.preview), bytes(p.tileKeyHash), bytes(p.cipher), xdr.ScVal.scvVec(p.path.map(bytes))], "Wrong tile proven, client refunded", log);

export type SaleState = "Listed" | "Paid" | "Revealed" | "Refunded" | "Settled";
export interface OnChainSale { state: SaleState; deadline: number; root: string; tiles: number; side: number; price: bigint; buyer: string; seller: string; keyHash: string; key: Uint8Array | null }

/** Read-only call; `who` only pays for the simulation. */
export async function getSale(who: string, id: bigint): Promise<OnChainSale> {
  const account = await server.getAccount(who);
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: config.passphrase })
    .addOperation(new Contract(config.contract).call("sale", u64(id))).setTimeout(30).build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw explain(sim.error);
  const v = scValToNative((sim as rpc.Api.SimulateTransactionSuccessResponse).result!.retval);
  const hex = (b: Uint8Array) => toHex(new Uint8Array(b));
  return { state: Array.isArray(v.state) ? v.state[0] : v.state, deadline: Number(v.deadline), root: hex(v.terms.root), tiles: v.terms.tiles, side: v.terms.side,
    price: BigInt(v.terms.price), buyer: v.terms.buyer, seller: v.terms.seller, keyHash: hex(v.terms.key_hash), key: v.key ? new Uint8Array(v.key) : null };
}

export async function balanceXlm(account: string): Promise<number> {
  const res = await fetch(config.rpc, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLedgerEntries", params: { keys: [xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(account).xdrAccountId() })).toXDR("base64")] } }) });
  const j = await res.json();
  const entry = j.result?.entries?.[0];
  if (!entry) return 0;
  return Number(xdr.LedgerEntryData.fromXDR(entry.xdr, "base64").account().balance().toString()) / Number(STROOPS);
}

/** True when the configured contract exists on this network (testnet resets). */
export async function contractExists(): Promise<boolean> {
  try {
    const key = xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
      contract: new Address(config.contract).toScAddress(), key: xdr.ScVal.scvLedgerKeyContractInstance(), durability: xdr.ContractDataDurability.persistent() }));
    const r = await server.getLedgerEntries(key);
    return r.entries.length > 0;
  } catch { return false; }
}

export async function fundWithFriendbot(publicKey: string): Promise<void> {
  const r = await fetch(`${config.friendbot}?addr=${encodeURIComponent(publicKey)}`);
  if (!r.ok && !(await r.text()).includes("createAccountAlreadyExist")) throw new Error(`Friendbot failed (${r.status})`);
}
