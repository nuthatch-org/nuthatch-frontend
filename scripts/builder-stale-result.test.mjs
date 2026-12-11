// The Builder page must not leave the previous query's rows on screen when a new query starts or fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const page = readFileSync(new URL("../src/pages/play/build.astro", import.meta.url), "utf8");
const script = page.match(/<script is:inline id="stale-result">([\s\S]*?)<\/script>/)?.[1];

function load() {
  const rows = { cleared: 0, html: "<tr>count_star() 11693</tr>", replaceChildren() { this.cleared++; this.html = ""; } };
  const listeners = [];
  const run = { addEventListener: (type, fn, capture) => listeners.push({ type, fn, capture }) };
  const document = { getElementById: (id) => ({ query: run, result: rows })[id] ?? null };
  vm.runInNewContext(script, { document });
  return { rows, listeners };
}

test("the page carries the stale-result script before build.js", () => {
  assert.ok(script, "inline script #stale-result missing");
  assert.ok(page.indexOf('id="stale-result"') < page.indexOf('src="/play/build.js"'));
});

test("pressing Run empties the old result table before any answer arrives", () => {
  const { rows, listeners } = load();
  assert.equal(listeners.length, 1);
  assert.equal(listeners[0].type, "click");
  assert.equal(listeners[0].capture, true);
  listeners[0].fn();
  assert.equal(rows.cleared, 1);
  assert.equal(rows.html, "", "a failed query (status text only) leaves no old rows");
});

test("a page without the query box does not throw", () => {
  vm.runInNewContext(script, { document: { getElementById: () => null } });
});
