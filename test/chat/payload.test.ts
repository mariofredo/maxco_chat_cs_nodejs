import { test } from "node:test";
import assert from "node:assert/strict";
import { asRecord, bodyOf, boundedId, boundedString, idString } from "../../src/utils/payload.js";

test("asRecord returns null for anything that is not a plain object", () => {
  for (const value of [undefined, null, 42, "x", [], [1]]) {
    assert.equal(asRecord(value), null, String(value));
  }
});

test("asRecord returns the same object for a plain object", () => {
  const input = { a: 1 };
  assert.equal(asRecord(input), input);
});

test("idString accepts a safe positive integer or a digit string, as a trimmed string", () => {
  assert.equal(idString(12), "12");
  assert.equal(idString(" 12 "), "12");
  assert.equal(idString("9007199254740993"), "9007199254740993");
});

test("idString rejects everything else", () => {
  for (const value of [0, -1, 1.5, 2 ** 53, "0012", "1e3", "abc", "", { id: 1 }, "9".repeat(20), null, undefined]) {
    assert.equal(idString(value), null, String(value));
  }
});

test("boundedString trims and keeps a non-empty string within the limit", () => {
  assert.equal(boundedString("  a ", 100), "a");
  assert.equal(boundedString("a".repeat(100), 100), "a".repeat(100));
});

test("boundedString rejects empty, blank, non-string and too long values", () => {
  for (const value of ["", "   ", 5, null, undefined, "a".repeat(101)]) {
    assert.equal(boundedString(value, 100), null, String(value));
  }
});

test("bodyOf gives {} when the body is missing or not a plain object", () => {
  for (const body of [undefined, null, [1], "x"]) {
    assert.deepEqual(bodyOf({ body }), {}, String(body));
  }
});

test("bodyOf returns the body object as is", () => {
  const body = { a: 1 };
  assert.equal(bodyOf({ body }), body);
});

test("boundedId accepts a short string or a safe positive integer, as a string", () => {
  assert.equal(boundedId("abc", 100), "abc");
  assert.equal(boundedId(12, 100), "12");
  assert.equal(boundedId(100063, 100), "100063");
  assert.equal(boundedId(" u1 ", 100), "u1");
});

test("boundedId rejects other numbers, objects, empty and too long values", () => {
  for (const value of [0, -1, 1.5, 2 ** 53, {}, [], null, undefined, "", "   ", "a".repeat(101)]) {
    assert.equal(boundedId(value, 100), null, String(value));
  }
});
