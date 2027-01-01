// Local browser test. With npm run dev running, stage the assets proxied by vercel.json
// in a scratch directory and use Playwright with Chromium installed (or set CHROMIUM).
//   export BUILDER_ASSETS=$(mktemp -d)
//   mkdir "$BUILDER_ASSETS/pkg"
//   for file in build.js resolve.js tail.js zip.js budget.js chains.js pkg/burrmill_wasm{.js,_bg.wasm}; do
//     curl -fsSL "https://nuthatch-play.vercel.app/$file" -o "$BUILDER_ASSETS/$file"
//   done
//   NODE_PATH=<directory containing playwright> node --test scripts/builder-amounts.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

const { chromium } = createRequire(import.meta.url)("playwright");

test("Builder preserves ERC-20 amounts from query through native copy", async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
  t.after(() => browser.close());
  const page = await browser.newPage({ permissions: ["clipboard-read", "clipboard-write"] });
  const expected = ["9007199254740992", "9007199254740993", ((1n << 256n) - 1n).toString()];
  await page.route("**/play/**", async (route) => {
    const file = new URL(route.request().url()).pathname.slice("/play/".length);
    if (!/^(pkg\/)?[\w.-]+\.(js|wasm)$/.test(file)) return route.continue();
    const path = join(process.env.BUILDER_ASSETS, file);
    if (file !== "build.js") return route.fulfill({ path });
    // Expose the private renderer without changing its parsing or formatting.
    const body = await readFile(path, "utf8") + "\nwindow.renderRows = table;";
    await route.fulfill({ body, contentType: "text/javascript" });
  });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("http://127.0.0.1:4321/play/build/");
  await page.waitForFunction(() => typeof window.renderRows === "function");
  const text = await page.evaluate(async (amounts) => {
    const w = await import("/play/pkg/burrmill_wasm.js");
    await w.default();
    const address = "0x" + "11".repeat(20);
    const abi = [{ type: "event", name: "Transfer", anonymous: false, inputs: [
      { name: "from", type: "address", indexed: true },
      { name: "to", type: "address", indexed: true },
      { name: "value", type: "uint256", indexed: false },
    ] }];
    const files = JSON.parse(w.scaffoldNest(JSON.stringify({
      name: "fixture", chain: "ethereum", chain_id: 1, rpc_urls: ["http://localhost"],
      contracts: [{ address, alias: "token", start_block: 1, abi }],
    })));
    const abis = Object.fromEntries(Object.entries(files).filter(([p]) => p.startsWith("abis/")));
    const decoder = new w.Decoder(files["nuthatch.toml"], JSON.stringify(abis));
    const word = n => "0x" + BigInt(n).toString(16).padStart(64, "0");
    const logs = amounts.map((amount, i) => ({
      address, blockNumber: "0x1", transactionIndex: "0x0", logIndex: "0x" + i,
      blockHash: word(1), transactionHash: word(2), removed: false, data: word(amount),
      topics: ["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", word(3), word(4)],
    }));
    const { rows } = JSON.parse(decoder.decode(JSON.stringify(logs), '{"1":1000}'));
    const nest = new w.Nest(async () => 0, async () => new Uint8Array(), "", '{"tables":{}}', files["schema.json"], 256);
    nest.setTail(JSON.stringify(rows));
    const answer = await nest.queryUpTo("SELECT value FROM token__transfer ORDER BY log_index", 1000000);
    document.querySelector("#out").hidden = document.querySelector("#query-box").hidden = false;
    window.renderRows(answer.text);
    return answer.text;
  }, expected);
  assert.deepEqual(errors, []);
  assert.deepEqual(text.trim().split("\n").map(line => JSON.parse(line).value), expected);
  const cells = page.locator("#result td");
  assert.deepEqual(await cells.allTextContents(), expected);
  for (const [i, amount] of expected.entries()) {
    await page.evaluate(() => navigator.clipboard.writeText(""));
    await cells.nth(i).evaluate(cell => window.getSelection().selectAllChildren(cell));
    await page.keyboard.press("ControlOrMeta+c");
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), amount);
  }
});
