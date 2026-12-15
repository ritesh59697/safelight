# Safelight

Pay for a photo and get it in one step, with no referee. The client sees the real photo before paying, and the money only moves if the file matches what they saw.

**Who it is for:** a freelance photographer delivering final photos to a client in another country. Today that is a transfer link plus trust, or an escrow where a human settles disputes. Paid-transfer services (WeTransfer paid transfers, FileDue) hold the file, the key and the money themselves. Here nobody does: a Soroban contract on Stellar holds the money, and the file itself decides a dispute.

## How it works

1. **Seal.** The photographer's browser cuts the photo into 32 px tiles. Every tile gets its own key and is encrypted. One Merkle leaf per tile commits to the tile's average colour (the blurry preview pixel), the hash of its key, and its ciphertext. The Merkle root and the hash of the master key go on-chain (`list`).
2. **Inspect, before paying.** The client sees only the blurry mosaic. Tapping a spot (or opening random tiles) makes the photographer hand over those tiles' keys; the client's browser decrypts them and checks each against the root and its preview colour. A swapped region that gets tapped stops the sale.
3. **Pay, reveal.** `pay` locks the price in the contract. `reveal` publishes the master key. The browser decrypts and checks every tile at once.
4. **Settle or refund.** If every tile is right, the photographer calls `settle` after a short complaint window. If any tile differs from its committed preview or key, one `dispute` call with that tile and its Merkle path makes the contract re-check it and refund the client. The contract sees one tile, never the photo.

## Run it

Needs Node 20+ and internet (testnet, Friendbot, public Soroban RPC).

```bash
cd safelight
npm start
```

Opens http://localhost:5173. Two throwaway testnet wallets are created in the browser and funded by Friendbot. Honest run: pick a photo, **Seal and list**, tap faces, **Pay**, wait for the window, **Collect**. Refund run: tick **Cheat** before sealing, tap only the left side (or open random tiles to see the sale stopped), pay, then **Prove it and get refunded**.

| Command | What it does |
|---|---|
| `npm test` | TypeScript tests: sealing byte-for-byte equal to `tools/seal.py` (ciphertext, previews, key hashes, root, every Merkle path), inspection of honest / swapped-region / rogue-key files, container format |
| `npm run test:contract` | Builds the WASM (needs the Rust toolchain and stellar-cli), then 9 Rust tests against it |
| `npm run e2e` | Both paths against the deployed testnet contract with fresh wallets, no browser (about 2 minutes) |
| `npm run deploy` | Builds and deploys the contract, writes the id to `deployments/testnet.json` (`SAFELIGHT_DEPLOYER` = a funded stellar-cli identity). Testnet resets now and then; the app says so when the contract is gone |

Everything configurable lives in `deployments/testnet.json` (contract id, RPC, explorer, price, windows, tile size, max photo edge); any value can be overridden with `VITE_SAFELIGHT_<NAME>`, for example `VITE_SAFELIGHT_MAX_EDGE=6000`.

## On-chain evidence (Stellar testnet)

Contract `CB6CRIYMB3T2AQBDPXISTWXL4O4FF4H2HM6CU6GEGWSERNM76L4ZU7PS`, see [testnet-receipts.json](testnet-receipts.json) for the CLI run. From `npm run e2e` on Dec 16 2026, with fresh wallets:

- Honest sale paid out: [2c8c6dff…6023](https://stellar.expert/explorer/testnet/tx/2c8c6dff813691f6d42bb667d942eb7e11c54e1787bf135da9ac466265636023); a false complaint and an early collect were both refused by the contract.
- Swapped-region sale refunded: [fc3fd161…d776](https://stellar.expert/explorer/testnet/tx/fc3fd1616056f61383a5c20d030c1aa7d8a392b1d31f1362406bc2cc9a60d776)

Both flows were also run by hand in the browser app (honest payout and refund on the 2.8 MP sample).

## Measured

In the Browser pane of the Claude desktop app (Chromium), Apple-silicon Mac, Dec 16 2026. Sealing runs in a Web Worker.

| Photo | Tiles | Sealed file | Encrypt + hash | Merkle tree | Open and check all |
|---|---|---|---|---|---|
| 2048 x 1344 (2.8 MP, default long edge 2048) | 2,688 | 8.4 MB | 0.33 s | 0.11 s | 0.37 s |
| 5600 x 3744 (21 MP, `MAX_EDGE=6000`) | 20,475 | 63.6 MB | 2.35 s | 0.80 s | 2.34 s |

The 21 MP run went as far as delivery in the browser; its refund path was not run at that size. A dispute costs about 1% of the testnet instruction limit at 32 px tiles (contract test `cost_by_tile_size`).

## Limits, stated plainly

- **Scrambled pixels with the right average colour pass the contract.** Only the client's check before paying catches them, and a person judges whether opened tiles look sharp. A small scrambled area can be missed. Static is hard to see in plain sky. Tap faces and the subject.
- **Raw pixels, not JPEG files.** The browser decodes the photo and Safelight seals those pixels, scaled to a long edge of 2048 px by default. The client downloads a PNG of the pixels, not the original JPEG.
- **The key is public after reveal.** Anyone with the encrypted file can open it. In real use the encrypted file must go to the buyer privately.
- **Payment is not instant.** The photographer waits out the complaint window (45 s in the demo; a real deal would use hours or days).
- **It proves the file matches the committed file, not that the photo is good.**
- A seller who never reveals is refunded to the client after the reveal window (`reclaim` exists in the contract; there is no button for it in the app).

## What is simulated

- **The hand-over of the sealed file and tile keys** between photographer and client happens inside one page. There is no file hosting, no IPFS, no messaging. The client code only uses what the client would hold: the sealed file, the sale id, and the keys the photographer opens.
- **The photographer's `reveal` call** fires automatically after the client pays.
- **Wallets** are two demo keypairs in `localStorage`. No Freighter or other wallet. Testnet only, never mainnet.
- Test XLM, not USDC.

## Code map

`contract/src/lib.rs` the Soroban contract · `src/core/seal.ts` seal, inspect, container (same bytes as `tools/seal.py` and the contract) · `src/chain/safelight.ts` contract calls · `src/worker.ts` hashing off the main thread · `src/main.ts` the app · `tools/` Python reference sealer and inspector, deploy, e2e.

## Sample photographs

Two CC0 photographs from Wikimedia Commons (credit in [public/samples/SOURCES.md](public/samples/SOURCES.md)). They show real people at a public event; they are used under CC0 only to demonstrate the flow.

Name note: "Safelight" is also used by some photo software; "Darkslide" is the backup name.
