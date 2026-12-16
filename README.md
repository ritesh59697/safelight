# Safelight

**Send the photo. Get paid when it opens.** A freelance photographer delivers finished photos to a client in another country. The client tests the encrypted photo tile by tile before paying, then pays, and a key unlocks the whole picture. If the file is not what they tested, a Soroban contract on Stellar refunds them by checking one tile. No escrow company and no referee holds the file, the key or the money.

**Who it is for:** a freelance photographer delivering to a client abroad. Today that is a transfer link plus trust, or paid-transfer services (WeTransfer paid transfers, FileDue) that hold the file, the key and the money themselves.

**Live demo:** https://safelight-phi.vercel.app (Stellar testnet, throwaway wallets, no sign-up)

**Run it** (Node 20+, internet for Stellar testnet):

```bash
npm start
```

Opens http://localhost:5173. Click **Try the demo** (one browser plays both people), or run it for real between two browsers: one opens **I am the photographer**, the other **I am the client**. They exchange only the sealed file and two short text codes. Everything is Stellar testnet with throwaway wallets, no sign-up.

**Contract:** [`CB6CRIYMB3T2AQBDPXISTWXL4O4FF4H2HM6CU6GEGWSERNM76L4ZU7PS`](https://stellar.expert/explorer/testnet/contract/CB6CRIYMB3T2AQBDPXISTWXL4O4FF4H2HM6CU6GEGWSERNM76L4ZU7PS) on Stellar testnet.

**Real transactions, from `npm run e2e:browsers` (two separate browser contexts, Dec 16 2026):**

| Run | Transactions |
|---|---|
| Honest sale, paid out | [listed](https://stellar.expert/explorer/testnet/tx/bbc73827ac9ffc6b84c3b57a6fd4cad841127568e03f6c2d01fe44664c30398d) · [client paid](https://stellar.expert/explorer/testnet/tx/234b769f0c91905fb15a2523f8c222ff7f67a6e32dffc4ef9d3d6fb1d1c6bfee) · [key revealed](https://stellar.expert/explorer/testnet/tx/a9a7d9486fb1d52ada8175b0aea008b9a62ddab2db8a78bf5929d20f97ccf8f6) · [photographer paid](https://stellar.expert/explorer/testnet/tx/fb25afca6063805d76e34722929afd244df257feb7e7c764232d70220cfc2dae) |
| Wrong corner, refunded | [listed](https://stellar.expert/explorer/testnet/tx/9ab9f96d071b8fe09a19f3275d0549653c5ee5460ec529ef33b1fb4d20a80c54) · [client paid](https://stellar.expert/explorer/testnet/tx/0ab38205f40fedec1a72d149419f878852a8a53da70a658679a4acfc148cd232) · [key revealed](https://stellar.expert/explorer/testnet/tx/ceb2544dc0b42688552c037a077ba31c9e72ee3d415aee5c5ad785ce8769d353) · [wrong tile proven, client refunded](https://stellar.expert/explorer/testnet/tx/23442eebdd535c11c418003cbd6b4ba1b6e37f1ed4f0dcc0117633d492026fae) |

**What is simulated or limited, up front:** in the one-browser demo the photographer's side runs inside the same page (the payments and key release are still real transactions). Wallets are throwaway testnet keys in `localStorage`; there is no Freighter. Test XLM, not USDC. Safelight hosts nothing: the sealed file travels by whatever route the two people choose. A tile with scrambled pixels but the right average colour passes the contract; only the client's check before paying catches it. Details under [Limits](#limits-stated-plainly).

## How it works

1. **Seal.** The photographer's browser cuts the photo into 32 px tiles. Every tile gets its own key and is encrypted. One Merkle leaf per tile commits to the tile's average colour (the blurry preview pixel), the hash of its key, and its ciphertext. The Merkle root and the hash of the master key go on-chain (`list`), together with the client's address and the price.
2. **Send the file.** The photographer downloads a `.safelight` file and sends it to the client (the client's address, copied from their own page, is what the photographer lists the sale for).
3. **Check before paying.** The client's browser rebuilds the fingerprint from the file and compares it with the listing on Stellar (fingerprint, tile count, buyer address). The client taps spots on the blurry photo, which makes a request code (`SLR1.…`). The photographer pastes it and the app answers with the keys of exactly those tiles (`SLK1.…`, capped before payment). The client's browser opens each tile and checks it against the fingerprint and its preview colour. A swapped region that gets tapped stops the sale.
4. **Pay, reveal.** `pay` locks the price in the contract. The photographer's page sees the payment on Stellar and calls `reveal`, publishing the master key. The client's page reads the key from the contract and checks every tile at once.
5. **Settle or refund.** If every tile is right, the photographer calls `settle` after a short complaint window. If any tile differs from its committed preview or key, one `dispute` call with that tile and its Merkle path makes the contract re-check it and refund the client. The contract sees one tile, never the photo.

## Commands

| Command | What it does |
|---|---|
| `npm start` | Installs and opens the app |
| `npm test` | TypeScript tests: sealing byte-for-byte equal to `tools/seal.py`, inspection of honest / swapped / rogue-key files, container format, hand-over codes |
| `npm run test:contract` | Builds the WASM (needs the Rust toolchain and stellar-cli), then 9 Rust tests against it |
| `npm run e2e:browsers` | **Two separate browser contexts** (a photographer and a client, own storage, own wallets) run the honest and the refund sale on testnet, exchanging only the file and the two codes (about 6 minutes). Needs a Chromium: it finds the one Playwright caches, or set `SAFELIGHT_CHROME`. `SAFELIGHT_SHOTS=dir` saves screenshots |
| `npm run e2e` | Both paths against the testnet contract with no browser |
| `npm run deploy` | Builds and deploys the contract, writes the id to `deployments/testnet.json` (`SAFELIGHT_DEPLOYER` = a funded stellar-cli identity). Testnet resets now and then; the app says so when the contract is gone |

Everything configurable lives in `deployments/testnet.json` (contract id, RPC, explorer, price, windows, tile size, max photo edge, free-look budget, poll interval); any value can be overridden with `VITE_SAFELIGHT_<NAME>`, for example `VITE_SAFELIGHT_MAX_EDGE=6000`.

## Measured

In the Browser pane of the Claude desktop app (Chromium), Apple-silicon Mac, Dec 16 2026. Sealing runs in a Web Worker.

| Photo | Tiles | Sealed file | Encrypt + hash | Merkle tree | Open and check all |
|---|---|---|---|---|---|
| 2048 x 1344 (2.8 MP, default long edge 2048) | 2,688 | 8.4 MB | 0.34 s | 0.11 s | 0.34 s |
| 5984 x 3968 (23.7 MP, `MAX_EDGE=6000`) | 23,188 | 72.0 MB | 2.66 s | 0.91 s | 2.62 s |

The 23.7 MP run went as far as delivery in the browser; its refund path was not run at that size. A dispute costs about 1% of the testnet instruction limit at 32 px tiles (contract test `cost_by_tile_size`).

## Limits, stated plainly

- **Scrambled pixels with the right average colour pass the contract.** Only the client's check before paying catches them, and a person judges whether opened tiles look sharp. A small scrambled area can be missed. Static is hard to see in plain sky. Tap the subject and fine detail.
- **Raw pixels, not JPEG files.** The browser decodes the photo and Safelight seals those pixels, scaled to a long edge of 2048 px by default. The client downloads a PNG of the pixels, not the original JPEG.
- **The key is public after reveal.** Anyone with the encrypted file can open it. In real use the encrypted file must go to the buyer privately.
- **Payment is not instant.** The photographer waits out the complaint window (45 s in the demo; a real deal would use hours or days).
- **It proves the file matches the committed file, not that the photo is good.**
- A seller who never reveals: the client can take the money back after the reveal window (`Take 5 XLM back` appears in the app, `reclaim` in the contract). This path is not covered by an automated test in the browser.
- **Keys by copy-paste.** Opening 120 tiles produces a keys code of about 5,000 characters. It pastes fine into email or chat but is not "short". Photographer-side requests are capped at 5% of the tiles (minimum 100) before payment.
- **The sealed file goes by any route you choose** (email, drive link). Safelight hosts nothing. It is a .safelight file the size of the photo's pixels (8 MB at the default 2048 px edge, 72 MB at 24 MP).
- **Photographer must stay online** until the client pays, with the page open, so it can publish the key. A photographer's reload keeps the sale and the key (localStorage) but not the sealed file.
- Polling, not push: each side checks Stellar every 4 seconds.

## What is simulated

- **One-browser demo:** the photographer's side (handing out tile keys, publishing the key) runs inside the same page, through the same functions and the same two codes the two-browser mode uses. The payments, key release and refund are real testnet transactions either way.
- **Wallets** are throwaway keypairs in `localStorage`, one per role per browser. No Freighter or other wallet. Testnet only, never mainnet.
- Test XLM, not USDC.
- **Browsers:** on Dec 16 2026 the honest sale and the refund both passed on the live site in the Chromium, Firefox and WebKit (Safari) engines, on one computer.
- **Not tested:** two machines on different networks (the e2e uses two browser contexts on one computer), a real phone, the "photographer never reveals" refund in the browser, the refund path at 24 MP.

## Code map

`contract/src/lib.rs` the Soroban contract · `src/core/seal.ts` seal, inspect, container (same bytes as `tools/seal.py` and the contract) · `src/core/handover.ts` the two text codes · `src/flow.ts` what each person does · `src/chain/safelight.ts` contract calls · `src/worker.ts` hashing off the main thread · `src/views.ts` `src/styles.css` `index.html` the interface · `tools/` Python reference sealer and inspector, deploy, e2e, two-browser run.

## Sample photographs

Two CC0 landscape photographs from Wikimedia Commons, no people (credit in [public/samples/SOURCES.md](public/samples/SOURCES.md)). The tiny test images in `testvectors/` are crops of the same two.

Name note: "Safelight" is also used by some photo software; "Darkslide" is the backup name.

## License

Code: [MIT](LICENSE). Sample photographs: CC0, credited in [public/samples/SOURCES.md](public/samples/SOURCES.md).
