// A failing insert used to be sent back to the caller as `error: <mysql error>`,
// which carries the SQL statement and the column names. Needs MySQL in strict
// mode (the default), where a 5000-character user_name is an error, not a cut.
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import type { Request, Response } from "express";
import { pool } from "../src/config/db.js";
import { createChat } from "../src/controllers/chatController.js";
import { createUserServiceChat } from "../src/controllers/crmChatController.js";
import { hasDb } from "./helpers.js";

after(() => pool.end());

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

describe("a failing insert does not leak SQL", { skip: !hasDb && "MYSQLDATABASE not set" }, () => {
  const tooLong = "x".repeat(5000);

  for (const [name, handler, body] of [
    ["createChat", createChat, { userId: "test-awc-err1", userName: tooLong }],
    ["createUserServiceChat", createUserServiceChat, { user_id: "test-awc-err2", user_name: tooLong }],
  ] as const) {
    test(`${name} answers a plain 500`, async () => {
      const { res, sent } = fakeRes();
      await handler({ body } as unknown as Request, res);
      assert.equal(sent.status, 500, "expected an insert error (is MySQL in strict mode?)");
      const text = JSON.stringify(sent.body);
      assert.equal("error" in sent.body, false);
      assert.ok(!text.includes("list_chats") && !text.includes("sqlMessage") && !text.includes("INSERT"), text);
    });
  }
});
