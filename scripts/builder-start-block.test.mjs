import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const page = readFileSync(new URL("../src/pages/play/build.astro", import.meta.url), "utf8");
const script = page.match(/<script is:inline id="start-validation">([\s\S]*?)<\/script>/)?.[1];

function load(value) {
  const start = Object.assign(new EventTarget(), {
    value, attributes: {}, focused: false,
    setAttribute(name, value) { this.attributes[name] = value; },
    focus() { this.focused = true; },
  });
  const error = { hidden: true, textContent: "" };
  const add = new EventTarget();
  const index = new EventTarget();
  const elements = { start, "start-error": error, add, index };
  vm.runInNewContext(script, { document: { getElementById: id => elements[id] } });
  const requests = { add: 0, index: 0 };
  // Model the downstream module's request-producing handlers, registered after the guard.
  for (const id of ["add", "index"]) {
    elements[id].addEventListener("click", () => { requests[id]++; });
  }
  return { start, error, requests, click(id) {
    return elements[id].dispatchEvent(new Event("click", { cancelable: true }));
  } };
}

test("validation loads before the remote module and the error is linked to the input", () => {
  assert.ok(script);
  assert.ok(page.indexOf('id="start-validation"') < page.indexOf('src="/play/build.js"'));
  assert.match(page, /aria-describedby="start-error"/);
});

for (const value of ["", "0", "21000000", " 42 "]) {
  test(`accepts ${JSON.stringify(value)}`, () => {
    const ui = load(value);
    ui.click("add");
    ui.click("index");
    assert.deepEqual(ui.requests, { add: 1, index: 1 });
    assert.equal(ui.error.hidden, true);
    assert.equal(ui.start.attributes["aria-invalid"], "false");
  });
}

for (const value of ["-1", "1.5", "hello", "9007199254740992"]) {
  test(`blocks ${JSON.stringify(value)} and accepts correction without reload`, () => {
    const ui = load(value);
    assert.equal(ui.click("add"), false);
    assert.equal(ui.click("index"), false);
    assert.deepEqual(ui.requests, { add: 0, index: 0 });
    assert.equal(ui.error.hidden, false);
    assert.match(ui.error.textContent, /non-negative whole block number/);
    assert.equal(ui.start.attributes["aria-invalid"], "true");
    assert.equal(ui.start.focused, true);
    ui.start.value = "123";
    ui.start.dispatchEvent(new Event("input"));
    assert.equal(ui.error.hidden, true);
    assert.equal(ui.error.textContent, "");
    assert.equal(ui.start.attributes["aria-invalid"], "false");
    ui.click("add");
    ui.click("index");
    assert.deepEqual(ui.requests, { add: 1, index: 1 });
  });
}
