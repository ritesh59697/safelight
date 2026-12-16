// Demo wallets: throwaway testnet keys kept in this browser's localStorage and funded by Friendbot.
// A browser used for one role holds one wallet; the one-page demo holds both.
import { Keypair } from "@stellar/stellar-sdk";
import { balanceXlm, fundWithFriendbot } from "./chain/safelight";
import { config } from "./config";

export type Role = "seller" | "buyer";
const key = (r: Role) => `safelight.wallet.${config.network}.${r}`;

/** The saved wallet for a role, created and funded on first use, topped up or replaced if it ran low (testnet resets). */
export async function loadWallet(role: Role): Promise<Keypair> {
  const saved = localStorage.getItem(key(role));
  let kp = saved ? Keypair.fromSecret(saved) : Keypair.random();
  if (!saved) localStorage.setItem(key(role), kp.secret());
  if ((await balanceXlm(kp.publicKey())) < config.priceXlm + 5) {
    if (saved) { kp = Keypair.random(); localStorage.setItem(key(role), kp.secret()); }
    await fundWithFriendbot(kp.publicKey());
  }
  return kp;
}

export const resetWallets = () => { for (const r of ["seller", "buyer"] as Role[]) localStorage.removeItem(key(r)); };
