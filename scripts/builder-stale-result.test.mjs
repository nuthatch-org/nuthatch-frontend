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

// Early SQL (nuthatch-org/burrmill-wasm#31): a count over the first mock window, then a rerun that fails.
// Query answers are delivered by hand, so the order of events is fixed.
function mockBuilder() {
  const observed = new Map();
  const element = (id, hidden = false) => {
    let text = "";
    return {
      hidden, childElementCount: 0, listeners: [],
      get textContent() { return text; },
      set textContent(value) { text = value; observed.get(id)?.(); },
      addEventListener(type, fn) { this.listeners.push(fn); },
      click() { this.listeners.forEach((fn) => fn()); this.onclick?.(); },
      replaceChildren(...rows) { this.childElementCount = rows.length; this.textContent = rows.join(""); },
    };
  };
  const elements = {
    query: element("query"), result: element("result"), rerun: element("rerun", true),
    "result-coverage": element("result-coverage", true), progress: element("progress"),
    sealed: element("sealed"), qstatus: element("qstatus"),
  };
  vm.runInNewContext(script, {
    document: { getElementById: (id) => elements[id] },
    MutationObserver: class {
      constructor(fn) { this.fn = fn; }
      observe(target) { observed.set(Object.keys(elements).find((id) => elements[id] === target), this.fn); }
    },
  });
  // As build.js does it: Run posts the query; rows fill the table, an error only writes #qstatus.
  elements.query.onclick = () => { elements.qstatus.textContent = "running…"; };
  return {
    ...elements,
    coverage: elements["result-coverage"],
    window(through) { elements.progress.textContent = `Sealed through ${through} of 300`; },
    rows(count) { elements.result.replaceChildren(String(count)); elements.qstatus.textContent = "1 rows in 1 ms"; },
    error(message) { elements.qstatus.textContent = message; },
  };
}

test("a failed rerun never puts the finished range on the partial count, and a retry replaces both", () => {
  const page = mockBuilder();
  const finished = () => assert.doesNotMatch(page.coverage.textContent, /300 of 300/);

  page.window(100);
  page.query.click();
  page.rows(1);
  assert.equal(page.result.textContent, "1");
  assert.match(page.coverage.textContent, /Sealed through 100 of 300$/);

  page.window(300);
  assert.equal(page.result.textContent, "1");
  assert.match(page.coverage.textContent, /100 of 300.*has changed/);
  finished();
  assert.equal(page.rerun.hidden, false);

  page.rerun.click();
  assert.equal(page.result.textContent, "", "the partial count is gone before the answer arrives");
  assert.equal(page.coverage.hidden, true);
  finished();

  page.error("mock query failure");
  assert.equal(page.qstatus.textContent, "mock query failure");
  assert.equal(page.result.textContent, "");
  assert.equal(page.coverage.hidden, true);
  assert.equal(page.coverage.textContent, "");
  assert.equal(page.rerun.hidden, true, "with no rows, the retry is the Run button");

  page.query.click();
  page.rows(3);
  assert.equal(page.result.textContent, "3");
  assert.equal(page.coverage.hidden, false);
  assert.equal(page.coverage.textContent, "Coverage at query start: Sealed through 300 of 300");
  assert.equal(page.rerun.hidden, true);
});
