// mountApi checks the API key BEFORE any request body is read, and only the
// upload route may carry a body up to 72 MB. Everything else stops at 1 MB.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import cors from "cors";
import express, { Router, type Request, type Response } from "express";
import { mountApi, UPLOAD_FULL_PATH } from "../../src/routes/mountApi.js";
import { jsonBodyErrorHandler } from "../../src/middleware/bodyErrors.js";

const ORIGINAL_KEY = process.env.CHAT_API_KEY;
let server: http.Server;
let base = "";

function stubRouter(): Router {
  const router = Router();
  router.use((req, res) => {
    res.json({ reached: true, bodyType: typeof req.body });
  });
  return router;
}

before(async () => {
  process.env.CHAT_API_KEY = "k";
  const app = express();
  app.use(cors());
  mountApi(app, { chatRoutes: stubRouter(), clientRoutes: stubRouter() });
  app.use(jsonBodyErrorHandler);
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  if (ORIGINAL_KEY === undefined) delete process.env.CHAT_API_KEY;
  else process.env.CHAT_API_KEY = ORIGINAL_KEY;
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const BIG = JSON.stringify({ a: "x".repeat(1_500_000) });

function post(path: string, body: string, key?: string) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (key) headers["X-API-Key"] = key;
  return fetch(base + path, { method: "POST", headers, body });
}

test("no key: 401 before the body is read, the router is not reached", async () => {
  const res = await post("/api/chats/x", BIG);
  assert.equal(res.status, 401);
  assert.equal(((await res.json()) as { reached?: boolean }).reached, undefined);
});

test("key + 1.5 MB on a normal route: 413 body_too_large", async () => {
  const res = await post("/api/chats/x", BIG, "k");
  assert.equal(res.status, 413);
  const body = (await res.json()) as { success: boolean; reason: string };
  assert.deepEqual([body.success, body.reason], [false, "body_too_large"]);
});

test("key + 1.5 MB on POST /api/chats/crm/chat/upload: reaches the router with a parsed body", async () => {
  const res = await post(UPLOAD_FULL_PATH, BIG, "k");
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { reached: true, bodyType: "object" });
});

test("key + 1.5 MB on /api/client: 413 body_too_large", async () => {
  const res = await post("/api/client/x", BIG, "k");
  assert.equal(res.status, 413);
  assert.equal(((await res.json()) as { reason: string }).reason, "body_too_large");
});

test("key + small JSON on /api/client: body is parsed", async () => {
  const res = await post("/api/client/x", JSON.stringify({ a: 1 }), "k");
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { reached: true, bodyType: "object" });
});

test("a CORS preflight without a key still succeeds (cors runs before auth)", async () => {
  const res = await fetch(base + "/api/chats/x", {
    method: "OPTIONS",
    headers: { Origin: "https://crm.example.com", "Access-Control-Request-Method": "POST" },
  });
  assert.equal(res.status, 204);
});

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

test("jsonBodyErrorHandler keeps file_too_large on the upload path only", () => {
  const up = fakeRes();
  jsonBodyErrorHandler({ type: "entity.too.large" }, { path: UPLOAD_FULL_PATH } as Request, up.res, () => {
    assert.fail("next must not be called");
  });
  assert.equal(up.sent.status, 413);
  assert.deepEqual([up.sent.body.reason, up.sent.body.maxBytes], ["file_too_large", 52428800]);

  const other = fakeRes();
  jsonBodyErrorHandler({ type: "entity.too.large" }, { path: "/api/chats/x" } as Request, other.res, () => {
    assert.fail("next must not be called");
  });
  assert.equal(other.sent.status, 413);
  assert.deepEqual(other.sent.body, {
    success: false,
    reason: "body_too_large",
    message: "Request body too large",
  });
});

test("jsonBodyErrorHandler passes other errors on", () => {
  const { res } = fakeRes();
  let passed: unknown;
  jsonBodyErrorHandler(new Error("x"), { path: "/api/chats/x" } as Request, res, (e?: unknown) => {
    passed = e;
  });
  assert.ok(passed instanceof Error);
});

// Express matches routes without regard to case or a trailing slash, so the
// upload must too: it would otherwise get the 1 MB parser and answer 413.
test("the upload route is recognised with a trailing slash and in any case", async () => {
  for (const path of [UPLOAD_FULL_PATH + "/", UPLOAD_FULL_PATH.toUpperCase(), UPLOAD_FULL_PATH + "?x=1"]) {
    const res = await post(path, BIG, "k");
    assert.equal(res.status, 200, path);
  }
});

test("jsonBodyErrorHandler treats those spellings of the upload path as the upload", () => {
  for (const path of [UPLOAD_FULL_PATH + "/", UPLOAD_FULL_PATH.toUpperCase()]) {
    const { res, sent } = fakeRes();
    jsonBodyErrorHandler({ type: "entity.too.large" }, { path } as Request, res, () => {
      assert.fail("next must not be called");
    });
    assert.equal(sent.body.reason, "file_too_large", path);
  }
});
