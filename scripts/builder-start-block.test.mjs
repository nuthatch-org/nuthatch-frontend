// A non-numeric start block must be refused, not shown as "block NaN" (#262),
// on every way of adding a contract: the button, and Enter in the start or address field.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const page = readFileSync(new URL("../src/pages/play/build.astro", import.meta.url), "utf8");
const script = page.match(/<script is:inline id="start-block-guard">([\s\S]*?)<\/script>/)?.[1];

function load(value) {
  const listeners = [];
  const start = {
    value,
    focused: false,
    addEventListener: (type, fn, capture) => listeners.push({ type, fn, capture }),
    focus() { this.focused = true; },
  };
  const observed = [];
  class MutationObserver {
    constructor(fn) { this.fn = fn; }
    observe(target, options) { observed.push({ target, options, fn: this.fn }); }
  }
  const add = { disabled: false, addEventListener: (type, fn, capture) => listeners.push({ type, fn, capture }) };
  const status = { textContent: "", classList: { added: [], add(name) { this.added.push(name); } } };
  const address = { addEventListener: (type, fn, capture) => listeners.push({ type, fn, capture }) };
  const document = { getElementById: (id) => ({ add, start, address, status })[id] ?? null };
  vm.runInNewContext(script, { document, MutationObserver });
  return { listeners, start, status, add, observed };
}

function event(key) {
  return {
    key,
    prevented: false,
    stopped: false,
    preventDefault() { this.prevented = true; },
    stopImmediatePropagation() { this.stopped = true; },
  };
}

test("the page carries the start-block guard before build.js", () => {
  assert.ok(script, "inline script #start-block-guard missing");
  assert.ok(page.indexOf('id="start-block-guard"') < page.indexOf('src="/play/build.js"'));
});

test("a non-numeric start block is refused on click and on Enter", () => {
  const { listeners, start, status } = load("abc");
  assert.deepEqual(listeners.map(({ type, capture }) => [type, capture]), [
    ["click", true],
    ["keydown", true],
    ["keydown", true],
  ]);
  for (const listener of listeners) {
    const ev = event("Enter");
    listener.fn(ev);
    assert.equal(ev.prevented, true);
    assert.equal(ev.stopped, true);
  }
  assert.match(status.textContent, /whole number/);
  assert.deepEqual(status.classList.added, ["err", "err", "err"]);
  assert.equal(start.focused, true);
});

test("an empty or numeric start block is left to build.js", () => {
  for (const value of ["", "  ", "0", " 11693 ", "9007199254740991"]) {
    const { listeners, status } = load(value);
    for (const listener of listeners) {
      const ev = event("Enter");
      listener.fn(ev);
      assert.equal(ev.prevented, false, JSON.stringify(value));
      assert.equal(ev.stopped, false, JSON.stringify(value));
    }
    assert.equal(status.textContent, "");
  }
});

test("input that build.js would coerce or round is refused", () => {
  for (const value of ["1e6", "12.5", "-1", "+5", "0x10", "17,030,000", "9007199254740992", "9007199254740993"]) {
    const { listeners } = load(value);
    for (const listener of listeners) {
      const ev = event("Enter");
      listener.fn(ev);
      assert.equal(ev.stopped, true, JSON.stringify(value));
    }
  }
});

test("the start field is locked while Add is running", () => {
  const { start, add, observed } = load("17030000");
  assert.equal(observed.length, 1);
  assert.equal(observed[0].target, add);
  assert.deepEqual([...observed[0].options.attributeFilter], ["disabled"]);
  for (const disabled of [true, false]) {
    add.disabled = disabled;
    observed[0].fn();
    assert.equal(start.readOnly, disabled);
  }
});

test("other keys in the start field are not refused", () => {
  const { listeners } = load("abc");
  const ev = event("a");
  listeners[1].fn(ev);
  assert.equal(ev.prevented, false);
  assert.equal(ev.stopped, false);
});
