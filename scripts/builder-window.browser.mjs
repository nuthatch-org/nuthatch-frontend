// Local integration test for nuthatch-org/burrmill-wasm#31. In a sibling
// burrmill-wasm checkout run scripts/build.sh (or set BURRMILL_WASM to its root).
// npm install --no-save --package-lock=false playwright
// npx playwright install chromium
// node --test scripts/builder-window.browser.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";

const root = resolve(process.env.BURRMILL_WASM ?? "../burrmill-wasm");
const { stub, ADDRESS, FROM, TO } = await import(join(root, "bench/stub-rpc.mjs"));
const through = FROM + 20_000 - 1;
// The uint64 fixture emits exactly one event at each multiple of 97.
const count = Math.floor(through / 97) - Math.floor((FROM - 1) / 97);

test("SQL retains only the first committed window when the next fails", async (t) => {
  const first = await stub();
  t.after(() => first.close());
  const second = await stub();
  t.after(() => second.close());
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
  t.after(() => browser.close());
  const page = await browser.newPage({ serviceWorkers: "block" });
  page.setDefaultTimeout(10_000);
  const held = Promise.withResolvers();
  const release = Promise.withResolvers();
  t.after(() => release.resolve());

  // Serve the actual Builder markup and module worker on one loopback origin.
  const source = readFileSync(new URL("../src/pages/play/build.astro", import.meta.url), "utf8");
  const html = source.slice(source.indexOf("<section"), source.indexOf("</Layout>"));
  const origin = "http://localhost:8080";
  await page.context().route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin === origin) {
      if (url.pathname === "/play/build/") return route.fulfill({ contentType: "text/html", body: html });
      const asset = url.pathname.match(/^\/play\/(pkg\/)?([\w.-]+\.(?:js|wasm))$/);
      if (!asset) return route.abort();
      return route.fulfill({ path: join(root, asset[1] ? "pkg/web" : "web/play", asset[2]) });
    }
    if (url.origin === "https://sourcify.dev") {
      return route.fulfill({ response: await route.fetch({ url: first.url + "/" + url.search }) });
    }
    if (![first.url, second.url].includes(url.origin)) return route.abort();
    if (req.method() === "POST") {
      const { method, params, id } = req.postDataJSON();
      if (method === "eth_getLogs" && Number(params[0].fromBlock) > through) {
        held.resolve();
        await release.promise;
        return route.fulfill({
          headers: { "Access-Control-Allow-Origin": "*" },
          json: { jsonrpc: "2.0", id, error: { code: -32000, message: "missing trie node" } },
        });
      }
    }
    return route.continue();
  });

  await page.goto(origin + "/play/build/");
  await page.waitForSelector("#status a");
  for (const [id, value] of Object.entries({ rpc: first.url, second: second.url, address: ADDRESS, start: String(FROM) })) {
    await page.fill("#" + id, value);
  }
  await page.click("#add");
  await page.check('input[name=range][value=deployment]');
  const table = await page.locator("#tables .pill").first().innerText();

  // Keep transient completion claims too, even if a stop message replaces them.
  await page.evaluate(() => {
    window.historyText = [];
    for (const node of document.querySelectorAll("#progress, #sealed, #qstatus")) {
      new MutationObserver((changes) => {
        for (const change of changes) {
          window.historyText.push(change.oldValue, ...Array.from(change.addedNodes, n => n.textContent));
        }
        window.historyText.push(node.textContent);
      }).observe(node, { childList: true, subtree: true, characterData: true, characterDataOldValue: true });
    }
  });
  await page.click("#index");
  await Promise.race([held.promise, new Promise((_, reject) => {
    AbortSignal.timeout(30_000).onabort = () => reject(new Error("second window never requested"));
  })]);
  await page.getByText(`Sealed through ${through} of ${TO}`, { exact: false }).waitFor();

  async function checkRows() {
    assert.ok(await page.isVisible("#sealed"));
    assert.ok(await page.isVisible("#qstatus"));
    assert.ok(await page.isVisible("#result"));
    assert.equal(await page.locator("#sealed").innerText(), `SQL covers blocks ${FROM} to ${through} of ${TO}.`);
    assert.match(await page.innerText("#qstatus"), new RegExp(`from blocks ${FROM} to ${through}\\b`));
    assert.deepEqual(await page.locator("#result td").allInnerTexts(), [String(count), String(Math.floor(through / 97) * 97)]);
  }
  async function query() {
    await page.fill("#q", `SELECT count(*) AS n, max(block_number) AS last_block FROM "${table}"`);
    await page.click("#query");
    await page.waitForSelector("#result td");
    await checkRows();
  }
  assert.ok(await page.isVisible("#query-box"), "first committed window must be queryable");
  await query();
  release.resolve();
  await page.locator("#progress").filter({ hasText: /Stopped:.*missing trie node/ }).waitFor();
  await checkRows();
  await query();
  const history = await page.evaluate(() => window.historyText.join("\n"));
  assert.doesNotMatch(history, /following the head|indexed .* to finalized block|\bcomplete(?:d)?\b|100%/i);
  assert.doesNotMatch(history, new RegExp(`through ${TO}\\b|to ${TO}\\b`));
});
