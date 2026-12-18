// The shared API key is compared through SHA-256 digests and
// crypto.timingSafeEqual, so a key of the wrong length takes the same path as
// a key of the right length (the old loop returned early on length).
import { after, afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import type { Socket } from "socket.io";
import { requireApiKey, requireSocketApiKey } from "../../src/middleware/apiKey.js";

const ORIGINAL = process.env.CHAT_API_KEY;
const SERVER_KEY = "a-much-longer-server-key-0123456789";

beforeEach(() => {
  process.env.CHAT_API_KEY = SERVER_KEY;
});
afterEach(() => mock.restoreAll());
after(() => {
  if (ORIGINAL === undefined) delete process.env.CHAT_API_KEY;
  else process.env.CHAT_API_KEY = ORIGINAL;
});

function callRest(opts: { header?: string; bearer?: string; query?: string }) {
  const result = { status: 200, nextCalls: 0 };
  const req = {
    get: (name: string) => {
      const n = name.toLowerCase();
      if (n === "x-api-key") return opts.header;
      if (n === "authorization") return opts.bearer === undefined ? undefined : `Bearer ${opts.bearer}`;
      return undefined;
    },
    query: opts.query === undefined ? {} : { api_key: opts.query },
  };
  const res = {
    status(code: number) {
      result.status = code;
      return res;
    },
    json() {
      return res;
    },
  };
  requireApiKey(req as unknown as Request, res as unknown as Response, (() => {
    result.nextCalls += 1;
  }) as NextFunction);
  return result;
}

function callSocket(handshake: { auth?: Record<string, unknown>; query?: Record<string, unknown> }) {
  let arg: unknown = "not called";
  const socket = { handshake: { auth: handshake.auth ?? {}, query: handshake.query ?? {}, headers: {} } };
  requireSocketApiKey(socket as unknown as Socket, (err?: Error) => {
    arg = err;
  });
  return arg;
}

test("a wrong key of another length is refused through crypto.timingSafeEqual", () => {
  const spy = mock.method(crypto, "timingSafeEqual");
  const result = callRest({ header: "short" });
  assert.equal(result.status, 401);
  assert.equal(result.nextCalls, 0);
  assert.equal(spy.mock.callCount(), 1);
});

test("the right key is accepted in X-API-Key, in a Bearer token and in ?api_key=", () => {
  for (const opts of [{ header: SERVER_KEY }, { bearer: SERVER_KEY }, { query: SERVER_KEY }]) {
    const result = callRest(opts);
    assert.equal(result.nextCalls, 1, JSON.stringify(opts));
    assert.equal(result.status, 200, JSON.stringify(opts));
  }
});

test("no key at all is 401 and nothing is compared", () => {
  const spy = mock.method(crypto, "timingSafeEqual");
  const result = callRest({});
  assert.equal(result.status, 401);
  assert.equal(spy.mock.callCount(), 0);
});

test("the socket guard refuses a wrong key through crypto.timingSafeEqual", () => {
  const spy = mock.method(crypto, "timingSafeEqual");
  const arg = callSocket({ auth: { api_key: "bad" } });
  assert.ok(arg instanceof Error);
  assert.equal(spy.mock.callCount(), 1);
});

test("the socket guard accepts the right key in auth and in the query string", () => {
  assert.equal(callSocket({ auth: { api_key: SERVER_KEY } }), undefined);
  assert.equal(callSocket({ query: { api_key: SERVER_KEY } }), undefined);
});
