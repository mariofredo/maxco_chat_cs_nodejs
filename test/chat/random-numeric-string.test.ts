// Ticket numbers come from randomNumericString. Math.random is predictable
// (a few observed values recover its state), so the draw must use node:crypto.
import { afterEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { randomNumericString } from "../../src/utils/helper.js";

afterEach(() => mock.restoreAll());

test("randomNumericString does not use Math.random", () => {
  mock.method(Math, "random", () => {
    throw new Error("Math.random used");
  });
  const value = randomNumericString(12);
  assert.match(value, /^[A-Z0-9]{12}$/);
});

test("randomNumericString gives the asked length and varies", () => {
  const seen = new Set(Array.from({ length: 50 }, () => randomNumericString(8)));
  assert.ok(seen.size > 1);
  for (const value of seen) assert.match(value, /^[A-Z0-9]{8}$/);
});
