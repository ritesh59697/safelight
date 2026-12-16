// Two people, two separate browser contexts (separate storage, separate wallets), no shared memory:
// the photographer and the client only exchange the sealed file and two text codes, as real users would.
// Runs against Stellar testnet. Usage: npm run e2e:browsers   (SAFELIGHT_CHROME=path to use a specific Chromium)
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const port = process.env.SAFELIGHT_PORT ?? "5199", base = `http://localhost:${port}/`;
const shots = process.env.SAFELIGHT_SHOTS; // optional folder for screenshots
if (shots) mkdirSync(shots, { recursive: true });

function chromePath() {
  if (process.env.SAFELIGHT_CHROME) return process.env.SAFELIGHT_CHROME;
  const own = chromium.executablePath();
  if (existsSync(own)) return own;
  const cache = join(homedir(), "Library/Caches/ms-playwright"), alt = join(homedir(), ".cache/ms-playwright");
  for (const dir of [cache, alt]) if (existsSync(dir))
    for (const d of readdirSync(dir).filter((x) => x.startsWith("chromium"))) {
      for (const sub of ["chrome-headless-shell-mac-arm64/chrome-headless-shell", "chrome-linux/headless_shell", "chrome-linux/chrome"]) { const p = join(dir, d, sub); if (existsSync(p)) return p; }
    }
  throw new Error("No Chromium found. Run `npx playwright-core install chromium` or set SAFELIGHT_CHROME.");
}

const server = spawn("npx", ["vite", "--port", port, "--strictPort"], { stdio: "ignore" });
const stop = () => server.kill();
process.on("exit", stop);
for (let i = 0; i < 60; i++) { try { if ((await fetch(base)).ok) break; } catch { /* not up yet */ } await new Promise((r) => setTimeout(r, 500)); }

const browser = await chromium.launch({ executablePath: chromePath() });
const pages = [];
const log = (m) => console.log(`  ${m}`);
const fail = (m) => { throw new Error(m); };
const ok = (c, m) => { if (!c) fail(m); log(`ok  ${m}`); };
const T = { timeout: 120_000 };
const mobile = process.env.SAFELIGHT_MOBILE === "1", suffix = mobile ? "-375" : "";
const shoot = (page, name, fullPage = false) => (shots ? page.screenshot({ path: join(shots, `${name}${suffix}.png`), fullPage }) : undefined);
const textOf = (page, sel) => page.locator(sel).first().innerText();
const ledger = (page) => page.$$eval("#ledger li", (ls) => ls.filter((l) => l.querySelector("a")).map((l) => `${l.querySelector("span").textContent}: ${l.querySelector("a").href}`));

async function newPerson(role) {
  const ctx = await browser.newContext({ acceptDownloads: true, viewport: mobile ? { width: 375, height: 812 } : { width: 1440, height: 900 }, deviceScaleFactor: mobile ? 2 : 1 });
  const page = await ctx.newPage(); pages.push([role, page]);
  page.on("pageerror", (e) => fail(`${role} page error: ${e.message}`));
  await page.goto(`${base}#${role}`);
  return page;
}

async function landing() {
  const ctx = await browser.newContext({ viewport: mobile ? { width: 375, height: 812 } : { width: 1440, height: 900 }, deviceScaleFactor: mobile ? 2 : 1 }), page = await ctx.newPage();
  await page.goto(base); await page.waitForFunction(() => document.getElementById("heroEdge")?.textContent);
  await shoot(page, "landing", true);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  ok(!wide, `landing page has no sideways scroll at ${mobile ? 375 : 1440}px`);
  await ctx.close();
}

async function sale({ cheat }) {
  console.log(cheat ? "\nDishonest file: wrong corner, found after reveal, refunded" : "\nHonest sale: seal, hand over, check, pay, unlock, collect");
  const client = await newPerson("client"), photographer = await newPerson("photographer");
  await client.waitForSelector("#addr", T);
  const address = await textOf(client, "#addr");
  if (!cheat) { await client.locator("#try").scrollIntoViewIfNeeded(); await shoot(client, "client-start"); }
  ok(/^G[A-Z2-7]{55}$/.test(address), "client page shows its own testnet address");

  await photographer.waitForSelector("#buyer", T);
  await photographer.fill("#buyer", address);
  if (cheat) { await photographer.click(".adv summary"); await photographer.check("#cheat"); }
  const download = photographer.waitForEvent("download", T);
  await photographer.click("[data-act=seal]");
  const file = join(tmpdir(), `safelight-e2e-${Date.now()}.safelight`);
  await (await download).saveAs(file);
  await photographer.waitForSelector("text=Listed on Stellar", T);
  ok(true, "photographer sealed, listed on Stellar and downloaded the sealed file");
  if (!cheat) await shoot(photographer, "photographer-listed");

  // The client's browser never saw the photographer's page, memory or keys. It gets one file.
  await client.setInputFiles("#file", file);
  await client.waitForSelector(".checks", T);
  const checks = await client.$$eval(".checks li", (l) => l.map((x) => x.className));
  ok(checks.length === 3 && checks.every((c) => c === "yes"), "client's browser checked the file against the on-chain listing (3 of 3 match)");

  // Pick tiles: the peak side for an honest file, only the left side when the right corner is wrong.
  await client.locator("#photo").scrollIntoViewIfNeeded();
  const box = await client.locator("#photo").boundingBox();
  for (const [fx, fy] of cheat ? [[0.2, 0.5], [0.3, 0.3]] : [[0.45, 0.4], [0.8, 0.78]]) await client.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
  if (!cheat) await client.click("[data-act=random]");
  await client.click("[data-act=request]");
  const request = await client.inputValue("#reqOut");
  ok(request.startsWith("SLR1."), `client made a request code (${request.length} characters)`);

  // Over-asking is refused by the photographer's app.
  await photographer.fill("#req", request.slice(0, 5) + "AAAA");
  await photographer.click("[data-act=answer]");
  ok((await textOf(photographer, ".note.bad")).length > 0, "a damaged request is refused with a message");

  await photographer.fill("#req", request);
  await photographer.click("[data-act=answer]");
  const keys = await photographer.inputValue("#keysOut");
  ok(keys.startsWith("SLK1."), `photographer's app answered with keys (${keys.length} characters)`);

  await client.fill("#keysIn", keys);
  await client.click("[data-act=applykeys]");
  await client.waitForSelector("text=tiles opened, all match", T);
  ok(true, "client opened the tiles and each one matched the fingerprint");
  if (shots) await client.screenshot({ path: join(shots, `client-checked${cheat ? "-cheat" : ""}.png`), fullPage: false });

  await client.click("[data-act=pay]");
  if (!cheat) { await client.waitForSelector("text=Waiting for the key", T); await shoot(client, "client-waiting"); }
  await photographer.waitForSelector("text=The client can open the photo", T);
  ok(true, "photographer's page saw the payment on Stellar and published the key by itself");

  if (cheat) {
    await client.waitForSelector("text=The file is not the preview", T);
    ok(true, "client found the wrong tiles after the key went public");
    if (shots) await client.screenshot({ path: join(shots, "client-fraud.png") });
    await client.click("[data-act=proof]");
    await client.waitForSelector("text=You were refunded", T);
    ok(true, "contract opened one tile and refunded the client");
    await photographer.waitForSelector("text=The client was refunded", T);
    ok(true, "photographer's page learned of the refund from Stellar");
  } else {
    await client.waitForSelector("text=The photo is yours", T);
    ok(true, "client's page opened the photo from the public key and every tile matched");
    if (shots) await client.screenshot({ path: join(shots, "client-delivered.png") });
    await photographer.waitForSelector("[data-act=collect]:not([disabled])", T);
    await photographer.click("[data-act=collect]");
    await photographer.waitForSelector("text=You were paid", T);
    ok(true, "photographer collected after the complaint window");
    await client.waitForSelector("text=Sale complete", T);
    ok(true, "client's page saw the sale settle");
    if (shots) await photographer.screenshot({ path: join(shots, "photographer-paid.png") });
  }
  const links = [...new Set([...(await ledger(photographer)), ...(await ledger(client))])];
  console.log("  transactions:"); for (const l of links) console.log(`    ${l}`);
  await client.context().close(); await photographer.context().close();
}

try { await landing(); if (process.env.ONLY !== "cheat") await sale({ cheat: false }); if (process.env.ONLY !== "honest") await sale({ cheat: true }); console.log("\nTwo-browser run passed."); }
catch (e) {
  console.error(`\nFAILED: ${e.message}`); process.exitCode = 1;
  if (shots) for (const [role, page] of pages.slice(-2)) await page.screenshot({ path: join(shots, `failed-${role}.png`) }).catch(() => {});
}
finally { await browser.close(); stop(); }
