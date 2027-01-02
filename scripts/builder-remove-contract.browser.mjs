// Removing an indexed contract must not leave its rows to copy or query (nuthatch-org/burrmill-wasm#41).
// The real Builder page, build.js, worker and WASM run in Chromium against two loopback RPCs; only the
// address lookup (resolve.js) is a fixture. A head window is held in flight while the only contract
// with events is removed, then released, and a contract with a different event is added.
//
// Not part of `npm test`: it needs Playwright and the live /play/ assets.
//   npx astro build && PLAYWRIGHT=/path/to/playwright/index.mjs node scripts/builder-remove-contract.browser.mjs
// PLAY=<burrmill-wasm checkout>/web/play serves that checkout's scripts over the live ones.
// CHROMIUM=/path/to/chrome overrides the browser binary.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = await import(process.env.PLAYWRIGHT ?? "playwright");
const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const live = "https://nuthatch-play.vercel.app";

// A emits Ping, B emits Pong, Q has no events at all.
const A = "0x" + "aa".repeat(20);
const B = "0x" + "bb".repeat(20);
const Q = "0x" + "cc".repeat(20);

const resolver = `
const event = (name) => ({ type: "event", name, anonymous: false, inputs: [{ name: "value", type: "uint256", indexed: false }] });
const abis = {
  "${A}": [event("Ping")],
  "${B}": [event("Pong")],
  "${Q}": [{ type: "function", name: "poke", inputs: [], outputs: [], stateMutability: "nonpayable" }],
};
export const chainId = async () => 1;
export const blockNumber = async () => 1000;
export const resolveContract = async ({ address, alias, start }) =>
  ({ alias, address, start_block: start, implementation: null, name: null, abi: abis[address] });`;

const types = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
};
const assets = new Map();
async function asset(path) {
  if (path === "/play/resolve.js") return resolver;
  if (path.startsWith("/play/") && !path.endsWith("/")) {
    const name = path.slice("/play/".length);
    if (process.env.PLAY) {
      const own = await readFile(join(process.env.PLAY, name)).catch(
        () => null,
      );
      if (own) return own;
    }
    if (!assets.has(name)) {
      const upstream = await fetch(`${live}/${name}`);
      if (!upstream.ok) throw new Error(`${path}: HTTP ${upstream.status}`);
      assets.set(name, Buffer.from(await upstream.arrayBuffer()));
    }
    return assets.get(name);
  }
  return readFile(join(dist, path.endsWith("/") ? path + "index.html" : path));
}
const site = createServer(async (request, response) => {
  try {
    const path = new URL(request.url, "http://localhost").pathname;
    const body = await asset(path);
    response.writeHead(200, {
      "content-type":
        types[extname(path.endsWith("/") ? "x.html" : path)] ??
        "application/octet-stream",
    });
    response.end(body);
  } catch {
    response.writeHead(404).end();
  }
});

// The chain: finalized at 1000, head movable. Every eth_getLogs filter is recorded.
let head = 1000;
let hold = false;
const held = [];
const asked = [];
const hex = (n) => "0x" + n.toString(16);
const word = (n) => "0x" + n.toString(16).padStart(64, "0");
const header = (n) => ({
  number: hex(n),
  hash: word(n),
  timestamp: hex(1_700_000_000 + n),
});
function logs({ address, topics, fromBlock, toBlock }) {
  const topic = topics?.[0]?.[0];
  return [
    [A, 950, 111111],
    [B, 960, 222222],
    [A, 1001, 333333],
  ]
    .filter(
      ([from, block]) =>
        [address].flat().includes(from) &&
        block >= Number(fromBlock) &&
        block <= Number(toBlock),
    )
    .map(([from, block, value]) => ({
      address: from,
      topics: [topic],
      data: word(value),
      blockNumber: hex(block),
      blockHash: word(block),
      blockTimestamp: header(block).timestamp,
      transactionHash: word(value),
      transactionIndex: "0x0",
      logIndex: "0x0",
      removed: false,
    }));
}
const rpc = () =>
  createServer((request, response) => {
    const cors = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "content-type",
    };
    if (request.method !== "POST") return response.writeHead(204, cors).end();
    let body = "";
    request.on("data", (d) => (body += d));
    request.on("end", () => {
      const { id, method, params } = JSON.parse(body);
      const reply = (result) =>
        response
          .writeHead(200, { ...cors, "content-type": "application/json" })
          .end(JSON.stringify({ jsonrpc: "2.0", id, result }));
      if (method === "eth_chainId") return reply("0x1");
      if (method === "eth_blockNumber") return reply(hex(head));
      if (method === "eth_getBlockByNumber")
        return reply(
          header(params[0] === "finalized" ? 1000 : Number(params[0])),
        );
      if (method !== "eth_getLogs") return reply(null);
      asked.push(params[0]);
      if (hold) held.push(() => reply(logs(params[0])));
      else reply(logs(params[0]));
    });
  });

const listen = (server) =>
  new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve(`http://127.0.0.1:${server.address().port}`),
    ),
  );
const first = rpc(),
  second = rpc();
const [firstUrl, secondUrl] = [await listen(first), await listen(second)];
const origin = await listen(site);
const browser = await chromium.launch(
  process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {},
);

const until = async (ready, what) => {
  for (
    const end = Date.now() + 40_000;
    !ready();
    await new Promise((r) => setTimeout(r, 100))
  ) {
    assert.ok(Date.now() < end, `timed out waiting for ${what}`);
  }
};
// An unfiltered request is one without both an address and at least one topic0.
const unfiltered = () =>
  asked.filter((f) => !f.address?.length || !f.topics?.[0]?.length);
const failures = [];
const check = (name, fn) => {
  try {
    fn();
    console.log(`  ok    ${name}`);
  } catch (e) {
    failures.push(name);
    console.log(
      `  FAIL  ${name}: ${e.message.split("\n").slice(0, 6).join(" ")}`,
    );
  }
};

async function scenario(name, contracts) {
  console.log(name);
  head = 1000;
  hold = false;
  held.length = 0;
  asked.length = 0;
  const context = await browser.newContext({
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${origin}/play/build/`);
  await page.waitForFunction(
    () => document.querySelector("#status").textContent.startsWith("Ready"),
    null,
    { timeout: 120_000 },
  );
  await page.fill("#rpc", firstUrl);
  // #second is hidden until a contract is added; build.js reads its value at Index.
  await page.$eval("#second", (e, url) => (e.value = url), secondUrl);
  const add = async (alias, address) => {
    await page.fill("#address", address);
    await page.fill("#alias", alias);
    await page.fill("#start", "900");
    await page.click("#add");
    await page.waitForFunction(
      (a) =>
        document.querySelector("#status").textContent.startsWith(`Added ${a}`),
      alias,
    );
  };
  const remove = (alias) =>
    page
      .locator("#contracts .card", { hasText: `${alias} ` })
      .getByRole("button", { name: "Remove" })
      .click();
  const index = async () => {
    await page.click("#index");
    await page.waitForFunction(
      () =>
        /Following the head|Head \d|Stopped/.test(
          document.querySelector("#progress").textContent,
        ),
      null,
      { timeout: 60_000 },
    );
  };
  const run = async () => {
    await page.click("#query");
    await page.waitForFunction(
      () => document.querySelector("#qstatus").textContent !== "running…",
    );
    return page.locator("#result").innerText();
  };
  // What a visitor gets by selecting the whole page and copying it.
  const copied = async () => {
    await page.evaluate(() => {
      document.activeElement?.blur();
      navigator.clipboard.writeText("");
      getSelection().selectAllChildren(document.body);
    });
    await page.keyboard.press("Control+C");
    return page.evaluate(() => navigator.clipboard.readText());
  };

  for (const [alias, address] of contracts) await add(alias, address);
  await index();
  check("first query shows the indexed event", () =>
    assert.ok(errors.length === 0),
  );
  assert.match(await run(), /111111/);
  assert.match(await copied(), /111111/);

  // The head moves, and the window for it is left unanswered.
  hold = true;
  head = 1001;
  await until(() => held.length, "a head window");
  await remove("ping");
  hold = false;
  held.splice(0).forEach((release) => release());
  await page.waitForTimeout(1500);

  if (contracts.length > 1) {
    const text = await copied();
    check("after the removal, no removed rows can be copied", () =>
      assert.doesNotMatch(text, /111111|333333/),
    );
    // Only a contract without events is left: indexing it must send no request at all.
    const before = asked.length;
    await index();
    await page.waitForTimeout(500);
    const progress = await page.locator("#progress").innerText();
    check("indexing with no event asks for no logs", () =>
      assert.deepEqual(asked.slice(before), []),
    );
    check("indexing with no event says to select one", () =>
      assert.match(progress, /Select at least one event/),
    );
  }

  await add("pong", B);
  const shown = await copied();
  check("after selecting another event, no removed rows can be copied", () =>
    assert.doesNotMatch(shown, /111111|333333/),
  );
  // A Run that is still offered before indexing again must not answer from the removed contract.
  if (await page.locator("#query").isVisible()) {
    const early = await run();
    check("Run before indexing again answers no removed rows", () =>
      assert.doesNotMatch(early, /111111|333333/),
    );
  }

  const before = asked.length;
  await index();
  const next = await run();
  check("the next result holds only the new event", () => {
    assert.match(next, /222222/);
    assert.doesNotMatch(next, /111111|333333/);
  });
  check("the new index asked for logs", () => assert.ok(asked.length > before));
  check("no unfiltered eth_getLogs", () => assert.deepEqual(unfiltered(), []));
  check("no page errors", () => assert.deepEqual(errors, []));
  await context.close();
}

try {
  await scenario("a contract without events remains", [
    ["ping", A],
    ["quiet", Q],
  ]);
  await scenario("the removed contract was the only one", [["ping", A]]);
} finally {
  await browser.close();
  for (const server of [site, first, second]) {
    server.closeAllConnections();
    server.close();
  }
}
assert.deepEqual(failures, [], `${failures.length} check(s) failed`);
