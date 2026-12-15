// Two demo wallets (photographer, client): throwaway testnet keys kept in localStorage, funded by Friendbot.
import { Keypair } from "@stellar/stellar-sdk";
import { balanceXlm, fundWithFriendbot } from "./chain/safelight";
import { config } from "./config";

const STORE = `safelight.wallets.${config.network}`;
export interface Wallets { seller: Keypair; buyer: Keypair }

export async function loadWallets(): Promise<Wallets> {
  const saved = JSON.parse(localStorage.getItem(STORE) ?? "null") as { seller: string; buyer: string } | null;
  const w = saved ? { seller: Keypair.fromSecret(saved.seller), buyer: Keypair.fromSecret(saved.buyer) } : newWallets();
  if (!saved) localStorage.setItem(STORE, JSON.stringify({ seller: w.seller.secret(), buyer: w.buyer.secret() }));
  const need = (await Promise.all([w.seller, w.buyer].map((k) => balanceXlm(k.publicKey())))).map((b) => b < config.priceXlm + 5);
  // A funded wallet that ran low (or a testnet reset) is topped up or recreated.
  if (need.some(Boolean)) {
    const fresh = saved ? newWallets() : w;
    if (saved) localStorage.setItem(STORE, JSON.stringify({ seller: fresh.seller.secret(), buyer: fresh.buyer.secret() }));
    await Promise.all([fresh.seller, fresh.buyer].map((k) => fundWithFriendbot(k.publicKey())));
    return fresh;
  }
  return w;
}

export function resetWallets() { localStorage.removeItem(STORE); }
const newWallets = (): Wallets => ({ seller: Keypair.random(), buyer: Keypair.random() });
