// finalErrorHandler is the last stop for an error nobody handled: a JSON 500
// with no stack and no SQL (mysql2 errors carry the whole statement).
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import express, { Router, type NextFunction, type Request, type Response } from "express";
import { mountApi } from "../../src/routes/mountApi.js";
import { finalErrorHandler, jsonBodyErrorHandler } from "../../src/middleware/bodyErrors.js";

const ORIGINAL_KEY = process.env.CHAT_API_KEY;
let server: http.Server;
let base = "";

before(async () => {
  delete process.env.CHAT_API_KEY; // open mode, the test is about the error path
  const chatRoutes = Router();
  chatRoutes.get("/boom", () => {
    throw Object.assign(new Error("Unknown column 'secret_col'"), {
      sql: "SELECT secret_col FROM list_chats",
      sqlMessage: "Unknown column 'secret_col'",
      code: "ER_BAD_FIELD_ERROR",
    });
  });
  const app = express();
  mountApi(app, { chatRoutes, clientRoutes: Router() });
  app.use(jsonBodyErrorHandler);
  app.use(finalErrorHandler);
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  if (ORIGINAL_KEY !== undefined) process.env.CHAT_API_KEY = ORIGINAL_KEY;
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test("an unhandled error answers a generic JSON 500 with no details", async () => {
  const res = await fetch(`${base}/api/chats/boom`);
  assert.equal(res.status, 500);
  const text = await res.text();
  assert.deepEqual(JSON.parse(text), { success: false, message: "Internal server error" });
  assert.ok(!text.includes("secret_col") && !text.includes("list_chats"));
});

test("when headers are already sent the error is handed to Express", () => {
  let statusCalled = false;
  const res = {
    headersSent: true,
    status() {
      statusCalled = true;
      return res;
    },
    json() {
      return res;
    },
  };
  const err = new Error("late");
  let passed: unknown;
  finalErrorHandler(err, {} as Request, res as unknown as Response, ((e?: unknown) => {
    passed = e;
  }) as NextFunction);
  assert.equal(passed, err);
  assert.equal(statusCalled, false);
});
