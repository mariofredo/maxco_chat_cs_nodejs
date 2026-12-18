// fetchChatById ranks the last message of ONE chat. The ranking used to run
// over every message ever stored; it is now scoped to the requested chat. The
// result must stay the same: the last message of that chat, not of another.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import type { RowDataPacket } from "mysql2";
import { pool } from "../src/config/db.js";
import { fetchChatById } from "../src/services/crmChatService.js";
import { cleanupTestChats, hasDb, insertChat, insertMessage } from "./helpers.js";

after(() => pool.end());

describe("fetchChatById", { skip: !hasDb && "MYSQLDATABASE not set" }, () => {
  before(cleanupTestChats);
  after(cleanupTestChats);

  test("returns the last message of the requested chat only", async () => {
    const a = await insertChat({ tag: "byid-a" });
    const b = await insertChat({ tag: "byid-b" });
    await insertMessage(a, "user", "test-awc-byid-a", 30);
    await insertMessage(a, "admin", "test-awc-byid-a", 10);
    await insertMessage(b, "user", "test-awc-byid-b", 1);

    const [rows] = await pool.query<RowDataPacket[]>(
      "SELECT MAX(created_at) AS t FROM list_messages WHERE chat_id = ?",
      [a],
    );
    const chat = await fetchChatById(String(a));
    assert.equal(chat?.id, a);
    assert.equal(chat?.last_message_time, rows[0]?.t);
  });

  test("a chat without messages has no last message", async () => {
    const id = await insertChat({ tag: "byid-empty" });
    const chat = await fetchChatById(String(id));
    assert.equal(chat?.last_message, null);
  });
});
