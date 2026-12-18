// The socket events keep the id exactly as the client sent it: a number stays a
// number in chat_closed and assigned_admin_chat (the other senders of
// chat_closed, REST close and auto-close, send numbers, and the app compares
// the id with the current ticket).
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import type { Server, Socket } from "socket.io";
import { pool } from "../src/config/db.js";
import { setIO } from "../src/sockets/io.js";
import { registerChatSocket } from "../src/sockets/chatSocket.js";
import { cleanupTestChats, getChat, hasDb, insertChat } from "./helpers.js";

after(() => pool.end());

type Handler = (payload?: unknown) => unknown;
type Emitted = { room: string; event: string; payload: any };
const emitted: Emitted[] = [];
const io = {
  to: (room: string) => ({
    emit: (event: string, payload: unknown) => {
      emitted.push({ room, event, payload });
      return true;
    },
  }),
};
setIO(io as unknown as Server);

function handlers() {
  const map: Record<string, Handler> = {};
  const socket = {
    id: "sock1",
    on(event: string, fn: Handler) {
      map[event] = fn;
      return socket;
    },
    join() {},
    emit() {
      return true;
    },
  };
  registerChatSocket(io as unknown as Server, socket as unknown as Socket);
  return map;
}

describe("chat socket events echo the id as sent", { skip: !hasDb && "MYSQLDATABASE not set" }, () => {
  before(cleanupTestChats);
  after(cleanupTestChats);
  beforeEach(() => {
    emitted.length = 0;
  });

  for (const asNumber of [true, false]) {
    test(`close_chat with a ${asNumber ? "numeric" : "string"} chatId emits chat_closed with the same type`, async () => {
      const id = await insertChat({ tag: `sock-close-${asNumber}`, status: "active" });
      const chatId = asNumber ? id : String(id);
      await handlers().close_chat!({ chatId });
      const event = emitted.find((e) => e.event === "chat_closed");
      assert.ok(event, "chat_closed was not emitted");
      assert.equal(event.room, `chat_${id}`);
      assert.strictEqual(event.payload.chatId, chatId);
      assert.equal((await getChat(id)).status, "closed");
    });

    test(`assigned_admin_chat with a ${asNumber ? "numeric" : "string"} chatId echoes the values as sent`, async () => {
      const id = await insertChat({ tag: `sock-assign-${asNumber}`, status: "pending" });
      const chatId = asNumber ? id : String(id);
      const adminId = asNumber ? 7 : "7";
      await handlers().assigned_admin_chat!({ chatId, adminId, adminName: "Agent" });
      const event = emitted.find((e) => e.event === "assigned_admin_chat");
      assert.ok(event, "assigned_admin_chat was not emitted");
      assert.deepStrictEqual(event.payload, { chatId, adminId, adminName: "Agent" });
      assert.equal((await getChat(id)).admin_id, "7");
    });
  }
});
