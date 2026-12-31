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

test("later windows retain the early coverage and rerunning returns three without editing SQL", () => {
  const elements = Object.fromEntries(['query', 'result', 'result-coverage', 'rerun', 'progress', 'sealed'].map(id => [id, {
    textContent: '', childElementCount: 0, hidden: true, listeners: [],
    addEventListener(type, fn) { this.listeners.push(fn); },
    click() { this.listeners.forEach(fn => fn()); this.onclick?.(); },
    replaceChildren() { this.childElementCount = 0; this.textContent = ''; },
  }]));
  let refresh;
  vm.runInNewContext(script, {
    document: { getElementById: id => elements[id] },
    MutationObserver: class { constructor(fn) { refresh = fn; } observe() {} },
  });
  let count = 1;
  elements.progress.textContent = 'Sealed through 100 of 300';
  elements.query.onclick = () => { elements.result.childElementCount = 1; elements.result.textContent = String(count); };
  elements.query.click(); refresh();
  assert.equal(elements.result.textContent, '1');
  count = 3;
  elements.progress.textContent = 'Sealed through 300 of 300'; refresh();
  assert.equal(elements.result.textContent, '1');
  assert.match(elements['result-coverage'].textContent, /100 of 300.*changed/);
  assert.equal(elements.rerun.hidden, false);
  elements.rerun.click(); refresh();
  assert.equal(elements.result.textContent, '3');
  assert.match(elements['result-coverage'].textContent, /300 of 300/);
  assert.equal(elements.rerun.hidden, true);
});

test("a reply to a superseded query never reaches build.js", () => {
  const sent = [];
  class FakeWorker extends EventTarget {
    postMessage(message) { sent.push(message); }
  }
  const window = {};
  vm.runInNewContext(script, { window, Worker: FakeWorker, document: { getElementById: () => null } });
  const worker = new window.Worker("build-worker.js");
  const seen = [];
  worker.addEventListener("message", ({ data }) => seen.push(data)); // where build.js sets onmessage
  const reply = (data) => worker.dispatchEvent(Object.assign(new Event("message"), { data }));
  worker.postMessage({ type: "query", id: 1 });
  worker.postMessage({ type: "query", id: 2 });
  reply({ type: "rows", id: 2 });
  reply({ type: "rows", id: 1 });
  reply({ type: "error", id: 1 });
  reply({ type: "progress" });
  worker.postMessage({ type: "views", id: 3 });
  reply({ type: "rows", id: 2 });
  reply({ type: "error", id: 3 });
  assert.deepEqual(seen.map((m) => `${m.type} ${m.id}`), ["rows 2", "progress undefined", "rows 2", "error 3"]);
  assert.equal(sent.length, 3, "messages still reach the worker");
});
