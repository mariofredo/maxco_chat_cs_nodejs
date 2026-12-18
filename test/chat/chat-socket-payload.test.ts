// The chat socket listeners read an untrusted frame. A client can emit an event
// with no argument, null, a number or an array; that must be ignored, never
// crash the process (an async listener that throws is an unhandled rejection).
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Server, Socket } from "socket.io";
import { registerChatSocket } from "../../src/sockets/chatSocket.js";

type Handler = (payload?: unknown) => unknown;

function setup() {
  const handlers: Record<string, Handler> = {};
  const joined = new Set<string>();
  const emitted: { room: string; event: string; payload: unknown }[] = [];
  const socket = {
    id: "sock1",
    on(event: string, fn: Handler) {
      handlers[event] = fn;
      return socket;
    },
    join(room: string) {
      joined.add(room);
    },
    emit() {
      return true;
    },
  };
  const io = {
    to(room: string) {
      return {
        emit(event: string, payload: unknown) {
          emitted.push({ room, event, payload });
          return true;
        },
      };
    },
  };
  registerChatSocket(io as unknown as Server, socket as unknown as Socket);
  return { handlers, joined, emitted };
}

const BAD_PAYLOADS: unknown[] = [undefined, null, 42, "x", [], {}, { chatId: { id: 1 } }, { chatId: "" }];

for (const event of ["join_chat", "close_chat", "assigned_admin_chat", "join_user"]) {
  test(`${event} ignores a malformed payload without throwing`, async () => {
    for (const payload of BAD_PAYLOADS) {
      const { handlers, joined, emitted } = setup();
      await handlers[event]!(payload);
      assert.equal(joined.size, 0, `${event} ${JSON.stringify(payload)} joined a room`);
      assert.equal(emitted.length, 0, `${event} ${JSON.stringify(payload)} emitted`);
    }
  });
}

test("join_chat joins chat_<id> for a numeric and for a string chatId", async () => {
  for (const chatId of [12, "12"]) {
    const { handlers, joined } = setup();
    await handlers.join_chat!({ chatId, userId: "u1" });
    assert.deepEqual([...joined], ["chat_12"], `chatId ${JSON.stringify(chatId)}`);
  }
});

test("join_user joins user_<id>", async () => {
  const { handlers, joined } = setup();
  await handlers.join_user!({ userId: "u1" });
  assert.deepEqual([...joined], ["user_u1"]);
});

test("send_message with no payload or null resolves without throwing", async () => {
  for (const payload of [undefined, null]) {
    const { handlers } = setup();
    await handlers.send_message!(payload);
  }
});

// Clients send ids as numbers or strings; both were accepted before the guards.
test("join_user joins user_<id> for a numeric userId too", async () => {
  const { handlers, joined } = setup();
  await handlers.join_user!({ userId: 100063 });
  assert.deepEqual([...joined], ["user_100063"]);
});
