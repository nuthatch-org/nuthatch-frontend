// The Builder must refuse a non-numeric start block instead of letting it through as block NaN.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const page = readFileSync(new URL("../src/pages/play/build.astro", import.meta.url), "utf8");
const script = page.match(/<script is:inline id="start-block">([\s\S]*?)<\/script>/)?.[1];

function press(value) {
  const start = { value };
  const status = { textContent: "", className: "" };
  let handler;
  const add = { addEventListener: (_t, fn, capture) => { handler = { fn, capture }; } };
  const document = { getElementById: (id) => ({ add, start, status })[id] ?? null };
  vm.runInNewContext(script, { document });
  let stopped = false;
  handler.fn({ stopImmediatePropagation() { stopped = true; } });
  return { stopped, status, capture: handler.capture };
}

test("the guard runs before build.js", () => {
  assert.ok(script, "inline script #start-block missing");
  assert.ok(page.indexOf('id="start-block"') < page.indexOf('src="/play/build.js"'));
  assert.equal(press("").capture, true);
});

for (const bad of ["abc", "12abc", "-5", "1.5", "17,030,000", "0x10"]) {
  test(`rejects ${JSON.stringify(bad)}`, () => {
    const { stopped, status } = press(bad);
    assert.equal(stopped, true);
    assert.equal(status.className, "err");
    assert.match(status.textContent, /whole number/);
  });
}

for (const ok of ["", "  ", "0", "17030000", " 17030000 "]) {
  test(`lets ${JSON.stringify(ok)} through`, () => {
    const { stopped, status } = press(ok);
    assert.equal(stopped, false);
    assert.equal(status.textContent, "");
  });
}

test("a page without the inputs does not throw", () => {
  vm.runInNewContext(script, { document: { getElementById: () => null } });
});
