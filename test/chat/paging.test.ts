// LIMIT/OFFSET come from query strings and bodies. A fractional or huge value
// used to reach MySQL as is (parse error, or an unbounded page).
import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_PAGE, MAX_PAGE_SIZE, clampPage, clampPageSize } from "../../src/utils/paging.js";

const BAD: unknown[] = [Number.NaN, "abc", undefined, null, 0, -1, 0.5, Infinity, {}];

test("caps are 200 per page and 100000 pages", () => {
  assert.equal(MAX_PAGE_SIZE, 200);
  assert.equal(MAX_PAGE, 100_000);
});

test("clampPageSize falls back for values that are not a page size", () => {
  for (const value of BAD) {
    assert.equal(clampPageSize(value, 20), 20, String(value));
  }
});

test("clampPageSize truncates, accepts numeric strings and caps", () => {
  assert.equal(clampPageSize(1.5, 20), 1);
  assert.equal(clampPageSize("20", 50), 20);
  assert.equal(clampPageSize(5000, 20), 200);
  assert.equal(clampPageSize("1e300", 20), 200);
});

test("clampPage falls back to 1 for values that are not a page", () => {
  for (const value of BAD) {
    assert.equal(clampPage(value), 1, String(value));
  }
});

test("clampPage truncates, accepts numeric strings and caps", () => {
  assert.equal(clampPage("3"), 3);
  assert.equal(clampPage(2.9), 2);
  assert.equal(clampPage("1e300"), 100_000);
});

test("the offset of the last allowed page stays a safe integer", () => {
  const offset = (clampPage("1e300") - 1) * clampPageSize("1e300", 20);
  assert.ok(Number.isSafeInteger(offset));
});
