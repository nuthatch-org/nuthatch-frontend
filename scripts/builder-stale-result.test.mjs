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

const removal = page.match(/<script is:inline id="removed-contract">([\s\S]*?)<\/script>/)?.[1];

function builder(sql) {
  const card = (text) => ({ firstElementChild: { textContent: text } });
  const ids = {};
  for (const id of ["qstatus", "sealed", "progress", "index"]) ids[id] = { textContent: "old" };
  ids["query-box"] = { hidden: false };
  ids.q = { value: sql };
  ids.result = { rows: 2, replaceChildren() { this.rows = 0; } };
  const cards = [card("ping 0xaa"), card("quiet 0xcc")];
  let click;
  ids.contracts = { children: cards, addEventListener: (_, fn) => (click = fn) };
  const context = { window: {}, document: { getElementById: (id) => ids[id] ?? null } };
  context.Worker = class { terminate() { this.terminated = true; } };
  vm.runInNewContext(removal, context);
  const remove = (parentElement) => click({ target: { closest: () => ({ parentElement }) } });
  return { ids, cards, card, remove, index: () => new context.window.Worker() };
}

test("removing an indexed contract stops its worker and empties its rows and offered query", () => {
  const { ids, cards, remove, index } = builder('SELECT * FROM "ping__ping" ORDER BY block_number DESC LIMIT 20');
  const worker = index();
  remove(cards[0]);
  assert.equal(worker.terminated, true);
  assert.equal(ids.result.rows, 0);
  assert.equal(ids["query-box"].hidden, true);
  assert.equal(ids.q.value, "");
  assert.equal(ids.index.disabled, false);
});

test("removal keeps SQL the visitor wrote", () => {
  const { ids, cards, remove, index } = builder("SELECT count(*) FROM ping__ping");
  index();
  remove(cards[0]);
  assert.equal(ids.q.value, "SELECT count(*) FROM ping__ping");
});

test("removing a contract the index never held keeps the index", () => {
  const { ids, card, remove, index } = builder("SELECT 1");
  const worker = index();
  remove(card("added later 0xbb"));
  assert.equal(worker.terminated, undefined);
  assert.equal(ids.result.rows, 2);
});
