// requireAdminKey guards saving the CS hours: header X-Admin-Key must equal
// env CHAT_ADMIN_API_KEY. A server without that key refuses (403), it never
// falls open.
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import type { Request, Response } from "express";
import { requireAdminKey } from "../../src/middleware/apiKey.js";

const ORIGINAL = process.env.CHAT_ADMIN_API_KEY;

function setServerKey(value: string | undefined): void {
  if (value === undefined) delete process.env.CHAT_ADMIN_API_KEY;
  else process.env.CHAT_ADMIN_API_KEY = value;
}

afterEach(() => setServerKey(undefined));
after(() => setServerKey(ORIGINAL));

function call(header?: string) {
  const result: { status: number; body: any; nextCalls: number } = { status: 200, body: undefined, nextCalls: 0 };
  const req = { get: (name: string) => (name.toLowerCase() === "x-admin-key" ? header : undefined) };
  const res = {
    status(code: number) {
      result.status = code;
      return res;
    },
    json(body: unknown) {
      result.body = body;
      return res;
    },
  };
  requireAdminKey(req as unknown as Request, res as unknown as Response, () => {
    result.nextCalls += 1;
  });
  return result;
}

test("a server without CHAT_ADMIN_API_KEY refuses with 403, whatever the request sends", () => {
  setServerKey(undefined);
  for (const header of [undefined, "", "undefined", "anything"]) {
    const result = call(header);
    assert.equal(result.status, 403, `header ${JSON.stringify(header)}`);
    assert.equal(result.nextCalls, 0);
    assert.equal(result.body.error, "Forbidden");
    assert.equal(typeof result.body.message, "string");
  }
});

test("a blank CHAT_ADMIN_API_KEY refuses with 403, also for a blank header", () => {
  for (const serverKey of ["", "  "]) {
    setServerKey(serverKey);
    for (const header of [undefined, "", "  ", serverKey]) {
      const result = call(header);
      assert.equal(result.status, 403, `server ${JSON.stringify(serverKey)}, header ${JSON.stringify(header)}`);
      assert.equal(result.nextCalls, 0);
      assert.equal(result.body.error, "Forbidden");
    }
  }
});

test("a missing header is 401", () => {
  setServerKey("secret");
  const result = call(undefined);
  assert.equal(result.status, 401);
  assert.equal(result.nextCalls, 0);
  assert.equal(result.body.error, "Unauthorized");
  assert.equal(typeof result.body.message, "string");
});

test("a wrong key is 401: same length, shorter, longer, empty", () => {
  setServerKey("secret");
  for (const header of ["secreu", "secre", "secrets-and-more", ""]) {
    const result = call(header);
    assert.equal(result.status, 401, `header ${JSON.stringify(header)}`);
    assert.equal(result.nextCalls, 0);
    assert.equal(result.body.error, "Unauthorized");
  }
});

test("the right key passes: next is called once and no response is sent", () => {
  setServerKey("secret");
  const result = call("secret");
  assert.equal(result.nextCalls, 1);
  assert.equal(result.status, 200);
  assert.equal(result.body, undefined);
});

test("the configured key is trimmed, like CHAT_API_KEY", () => {
  setServerKey("  secret \n");
  assert.equal(call("secret").nextCalls, 1);
});

test("neither the configured key nor the supplied one is echoed or logged", (t) => {
  const log = t.mock.method(console, "log", () => {});
  const warn = t.mock.method(console, "warn", () => {});
  const error = t.mock.method(console, "error", () => {});
  setServerKey("server-side-secret");
  for (const result of [call("guessed-value"), call(undefined)]) {
    const text = JSON.stringify(result.body);
    assert.ok(!text.includes("server-side-secret"));
    assert.ok(!text.includes("guessed-value"));
  }
  setServerKey(undefined);
  assert.ok(!JSON.stringify(call("guessed-value").body).includes("guessed-value"));
  assert.equal(log.mock.callCount() + warn.mock.callCount() + error.mock.callCount(), 0);
});
