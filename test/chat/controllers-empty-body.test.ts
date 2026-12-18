// Express 5 leaves req.body undefined when a POST has no JSON body. These
// handlers read it before their own validation, outside any try/catch, so the
// caller used to get Express's HTML error page instead of the normal 400.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Request, Response } from "express";
import {
  editChatStatus,
  getUserSalesChat,
  updateReadMessages,
} from "../../src/controllers/chatController.js";
import { getCrmChatMessages, getCrmReferredChat } from "../../src/controllers/crmChatController.js";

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

const handlers = {
  getUserSalesChat,
  editChatStatus,
  updateReadMessages,
  getCrmReferredChat,
  getCrmChatMessages,
};

for (const [name, handler] of Object.entries(handlers)) {
  test(`${name} answers 400 when the request has no body`, async () => {
    const { res, sent } = fakeRes();
    await handler({ body: undefined, params: {}, query: {} } as unknown as Request, res);
    assert.equal(sent.status, 400);
    assert.equal(sent.body.success, false);
  });
}
