// A late SQL reply for contract A must not replace contract B's result, coverage or copied value.
// The real Builder page, build.js and WASM run in Chromium; only the RPC/Sourcify lookup (resolve.js)
// and the indexer (build-worker.js, which holds A's reply until released) are fixtures.
//
// Not part of `npm test`: it needs Playwright and the live /play/ assets.
//   npx astro build && PLAYWRIGHT=/path/to/playwright/index.mjs node scripts/builder-late-reply.browser.mjs
// CHROMIUM=/path/to/chrome overrides the browser binary.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = await import(process.env.PLAYWRIGHT ?? "playwright");
const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const live = "https://nuthatch-play.vercel.app";

const resolver = `
export const chainId = async () => 1;
export const blockNumber = async () => 1000;
export const resolveContract = async ({ address, alias, start }) => ({
  alias, address, start_block: start, implementation: null, name: null,
  abi: [{ type: "event", name: "Transfer", anonymous: false, inputs: [
    { name: "from", type: "address", indexed: true },
    { name: "to", type: "address", indexed: true },
    { name: "value", type: "uint256", indexed: false },
  ] }],
});`;

// A's count is 3 and B's is 7. A nest starting at block 100 ends at 200; one starting at 500 ends at 900.
const worker = `
const control = new BroadcastChannel("fixture");
let held = null;
control.onmessage = ({ data }) => {
  if (data === "release" && held) { postMessage(held.reply); held = null; control.postMessage("released"); }
  if (data === "advance") postMessage({ type: "progress", through: 900, finalized: 900, logs: 10, segments: 0, ms: 1 });
};
onmessage = ({ data }) => {
  if (data.type === "index") {
    postMessage({ type: "indexed", logs: 10, finalized: data.from === 100 ? 200 : 900, segments: 0, bytes: 0, tails: 0, ms: 1, mem_mib: 1 });
  } else if (data.type === "query") {
    const a = data.sql.includes("contract_a");
    const reply = data.sql.includes("broken")
      ? { type: "error", id: data.id, error: "late failure for A" }
      : { type: "rows", id: data.id, text: JSON.stringify({ count: a ? "3" : "7" }), ms: 1 };
    if (a) { held = { reply }; control.postMessage("held"); } else postMessage(reply);
  }
};`;

const types = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
};
const server = createServer(async (request, response) => {
  try {
    let path = new URL(request.url, "http://localhost").pathname;
    let body;
    if (path === "/play/resolve.js") body = resolver;
    else if (path === "/play/build-worker.js") body = worker;
    else if (path.startsWith("/play/") && !path.endsWith("/")) {
      const upstream = await fetch(live + path.slice("/play".length));
      if (!upstream.ok) throw new Error(`${path}: HTTP ${upstream.status}`);
      body = Buffer.from(await upstream.arrayBuffer());
    } else {
      if (path.endsWith("/")) path += "index.html";
      body = await readFile(join(dist, path));
    }
    response.writeHead(200, {
      "content-type": types[extname(path)] ?? "application/octet-stream",
    });
    response.end(body);
  } catch {
    response.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://localhost:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });

async function open() {
  const context = await browser.newContext({
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  await page.goto(`${origin}/play/build/`);
  await page.locator("#status", { hasText: "Ready." }).waitFor();
  await page.evaluate(() => {
    window.fixture = new BroadcastChannel("fixture");
    window.heard = [];
    window.fixture.onmessage = ({ data }) => window.heard.push(data);
  });
  return page;
}
async function add(page, alias, digit, start) {
  await page.fill("#address", "0x" + digit.repeat(40));
  await page.fill("#alias", alias);
  await page.fill("#start", String(start));
  await page.click("#add");
  await page.locator("#status", { hasText: `Added ${alias}` }).waitFor();
}
async function index(page, finalized) {
  await page.click("#index");
  await page
    .locator("#progress", { hasText: `finalized block ${finalized}` })
    .waitFor();
}
async function run(page, sql) {
  await page.fill("#q", sql);
  await page.click("#query");
}
const heard = (page, message) =>
  page.waitForFunction((m) => window.heard.includes(m), message);
async function release(page) {
  await page.evaluate(() => window.fixture.postMessage("release"));
}
async function assertB(page, range) {
  assert.deepEqual(
    await page.locator("#result td").allTextContents(),
    ["7"],
    "visible result",
  );
  assert.equal(
    await page.textContent("#qstatus"),
    "1 rows in 1 ms",
    "query status",
  );
  const coverage = await page.textContent("#result-coverage");
  assert.match(coverage, range, "coverage");
  assert.doesNotMatch(coverage, /\b(100|200)\b/, "no block of A's range");
  await page.evaluate(() => navigator.clipboard.writeText("nothing copied"));
  await page.locator("#result td").selectText();
  await page.keyboard.press("Control+C");
  assert.equal(
    await page.evaluate(() => navigator.clipboard.readText()),
    "7",
    "copied value",
  );
}

try {
  // One nest, two contracts: A's query is still running when B's is asked and answered.
  for (const [name, sqlA] of [
    ["late rows", 'SELECT count(*) AS count FROM "contract_a__transfer"'],
    ["late error", 'SELECT broken FROM "contract_a__transfer"'],
  ]) {
    const page = await open();
    await add(page, "contract_a", "a", 100);
    await add(page, "contract_b", "b", 100);
    await index(page, 200);
    await run(page, sqlA);
    await heard(page, "held");
    await page.evaluate(() => window.fixture.postMessage("advance"));
    await page.locator("#progress", { hasText: "900 of 900" }).waitFor();
    await run(page, 'SELECT count(*) AS count FROM "contract_b__transfer"');
    await page.locator("#result td", { hasText: "7" }).waitFor();
    await release(page);
    await heard(page, "released");
    await page.waitForTimeout(200);
    await assertB(page, /Sealed through 900 of 900/);
    console.log(`ok - same nest, ${name}`);
    await page.context().close();
  }

  // A is removed and B indexed in its place, with its own block range.
  const page = await open();
  await add(page, "contract_a", "a", 100);
  await index(page, 200);
  await run(page, 'SELECT count(*) AS count FROM "contract_a__transfer"');
  await heard(page, "held");
  await page.getByRole("button", { name: "Remove" }).click();
  await add(page, "contract_b", "b", 500);
  await index(page, 900);
  await run(page, 'SELECT count(*) AS count FROM "contract_b__transfer"');
  await page.locator("#result td", { hasText: "7" }).waitFor();
  await release(page);
  await page.waitForTimeout(200);
  await assertB(page, /from block 500 to finalized block 900/);
  console.log("ok - nest replaced");
} finally {
  await browser.close();
  server.close();
}
