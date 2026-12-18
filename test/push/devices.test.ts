// Device registration input: platform is one of two values, and a user id or
// token longer than its column is a 400 (it would only fail in MySQL).
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Request, Response } from "express";
import { MAX_DEVICES_PER_USER, normalizePlatform } from "../../src/services/deviceService.js";
import { registerDevice } from "../../src/controllers/deviceController.js";

function fakeRes() {
  const sent: { status: number; body: any } = { status: 200, body: null };
  const res = {
    status(code: number) {
      sent.status = code;
      return res;
    },
    json(body: unknown) {
      sent.body = body;
      return res;
    },
  };
  return { res: res as unknown as Response, sent };
}

test("a user keeps at most 10 devices", () => {
  assert.equal(MAX_DEVICES_PER_USER, 10);
});

test("normalizePlatform maps ios in any case and everything else to android", () => {
  assert.equal(normalizePlatform("IOS"), "ios");
  assert.equal(normalizePlatform(" ios "), "ios");
  assert.equal(normalizePlatform("android"), "android");
  for (const value of ["web", "", "x".repeat(50)]) {
    assert.equal(normalizePlatform(value), "android", value);
  }
});

test("registerDevice answers 400 for a token longer than its column", async () => {
  const { res, sent } = fakeRes();
  await registerDevice({ body: { userId: "u1", token: "t".repeat(1025) } } as Request, res);
  assert.equal(sent.status, 400);
  assert.equal(sent.body.success, false);
});

test("registerDevice answers 400 for a user id longer than its column", async () => {
  const { res, sent } = fakeRes();
  await registerDevice({ body: { userId: "u".repeat(101), token: "t".repeat(40) } } as Request, res);
  assert.equal(sent.status, 400);
  assert.equal(sent.body.success, false);
});
