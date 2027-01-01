// Local browser test, set up as builder-amounts.test.mjs is, with two more assets in BUILDER_ASSETS:
// build-worker.js, index-it.js and finality.js. RPCs and Sourcify are faked; the indexer is real.
//   NODE_PATH=<directory containing playwright> node --test scripts/builder-backfill-sum.test.mjs
// It takes over a minute: the indexer only re-seals on its fifth 12 s follow cycle.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join } from "node:path";

const { chromium } = createRequire(import.meta.url)("playwright");

const EARLY = 200;
// Past 1800, mainnet's segment span, so finishing cuts a full segment under the visible result.
const LATE = 2100;
const TRANSFERS = [[110, 9007199254740993n], [120, 2n], [250, 10n ** 30n + 7n], [1900, 9007199254740993n]];
const oracle = (head) => String(TRANSFERS.filter(([block]) => block <= head).reduce((sum, [, amount]) => sum + amount, 0n));
const STALE = " Data or indexing status has changed since this query. Rerun for current data.";

const hex = (n) => "0x" + n.toString(16);
const word = (n) => "0x" + BigInt(n).toString(16).padStart(64, "0");

test("a SUM over a partial backfill keeps its coverage until rerun, and stays exact", { timeout: 180_000 }, async (t) => {
  assert.equal(oracle(EARLY), "9007199254740995");
  assert.equal(oracle(LATE), "1000000000000018014398509481995");
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
  t.after(() => browser.close());
  const context = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
  let head = EARLY;

  await context.route((url) => url.hostname !== "127.0.0.1", (route) => route.abort());
  await context.route("**/play/**", (route) => {
    const file = new URL(route.request().url()).pathname.slice("/play/".length);
    if (!/^(pkg\/)?[\w.-]+\.(js|wasm)$/.test(file)) return route.continue();
    return route.fulfill({ path: join(process.env.BUILDER_ASSETS, file) });
  });
  const reply = (route, json) => route.fulfill({ json, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" } });
  await context.route("https://sourcify.dev/**", (route) => reply(route, route.request().url().includes("fields=deployment")
    ? { deployment: { blockNumber: "100" } }
    : { compilation: { name: "Token" }, abi: [{ type: "event", name: "Transfer", anonymous: false, inputs: [
      { name: "from", type: "address", indexed: true },
      { name: "to", type: "address", indexed: true },
      { name: "value", type: "uint256", indexed: false },
    ] }] }));
  await context.route(/rpc\.invalid/, (route) => {
    if (route.request().method() !== "POST") return reply(route, {});
    const { id, method, params } = route.request().postDataJSON();
    const ok = (result) => reply(route, { jsonrpc: "2.0", id, result });
    if (method === "eth_chainId") return ok("0x1");
    if (method === "eth_blockNumber") return ok(hex(head));
    if (method === "eth_getStorageAt") return ok(word(0));
    if (method === "eth_getBlockByNumber") {
      const n = params[0] === "finalized" ? head : Number(params[0]);
      return ok({ number: hex(n), hash: word(n), timestamp: hex(1_700_000_000 + n) });
    }
    if (method === "eth_getLogs") {
      const from = Number(params[0].fromBlock), to = Math.min(Number(params[0].toBlock), head);
      return ok(TRANSFERS.filter(([block]) => block >= from && block <= to).map(([block, amount]) => ({
        address: "0x" + "11".repeat(20), blockNumber: hex(block), blockHash: word(block), blockTimestamp: hex(1_700_000_000 + block),
        transactionHash: word(block), transactionIndex: "0x0", logIndex: "0x0", removed: false, data: word(amount),
        topics: ["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", word(3), word(4)],
      })));
    }
    return reply(route, { jsonrpc: "2.0", id, error: { code: 3, message: "execution reverted" } });
  });

  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(process.env.BUILDER_URL ?? "http://127.0.0.1:4321/play/build/");
  await page.waitForFunction(() => document.querySelector("#status").textContent.startsWith("Ready"));
  await page.fill("#rpc", "https://a.rpc.invalid");
  await page.fill("#address", "0x" + "11".repeat(20));
  await page.click("#add");
  await page.fill("#second", "https://b.rpc.invalid");
  await page.click("#index");
  await page.locator("#q").waitFor();

  const cell = page.locator("#result td");
  const label = page.locator("#result-coverage");
  const rerun = page.locator("#rerun");
  const status = () => page.evaluate(() => ["progress", "sealed"].map((id) => document.getElementById(id).textContent).filter(Boolean).join(" · "));
  const copied = async () => {
    await page.evaluate(() => navigator.clipboard.writeText(""));
    await cell.evaluate((td) => window.getSelection().selectAllChildren(td));
    await page.keyboard.press("ControlOrMeta+c");
    return page.evaluate(() => navigator.clipboard.readText());
  };

  await page.fill("#q", 'SELECT SUM(value_dec) AS total FROM "token__transfer"');
  const early = await status();
  assert.match(early, new RegExp(`to finalized block ${EARLY}:`));
  await page.click("#query");
  await cell.waitFor();
  assert.equal(await cell.textContent(), oracle(EARLY));
  assert.equal(await label.textContent(), `Coverage at query start: ${early}`);
  assert.equal(await rerun.isHidden(), true);

  head = LATE;
  await page.waitForFunction((late) => document.querySelector("#sealed").textContent.includes(`sealed through block ${late} (`), LATE, { timeout: 90_000 });
  await rerun.waitFor();
  assert.equal(await label.textContent(), `Coverage at query start: ${early}${STALE}`);
  assert.equal(await cell.textContent(), oracle(EARLY));
  assert.equal(await copied(), oracle(EARLY));

  // Status read and click in one turn, so no worker message can land between them.
  const late = await page.evaluate(() => {
    const text = ["progress", "sealed"].map((id) => document.getElementById(id).textContent).filter(Boolean).join(" · ");
    document.getElementById("rerun").click();
    return text;
  });
  await cell.waitFor();
  assert.equal(await cell.textContent(), oracle(LATE));
  assert.ok((await label.textContent()).startsWith(`Coverage at query start: ${late}`));
  assert.equal(await rerun.isHidden(), (await status()) === late);
  assert.equal(await copied(), oracle(LATE));
  assert.deepEqual(errors, []);
});
