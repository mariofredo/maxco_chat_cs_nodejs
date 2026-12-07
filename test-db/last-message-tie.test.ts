// A customer message and the automatic reply stored in the same second: the
// chat lists show the later one (higher id) as last_message, every time.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import type { RowDataPacket } from "mysql2";
import { pool } from "../src/config/db.js";
import { fetchUserChats } from "../src/services/chatService.js";
import { fetchChatById, fetchPendingChats } from "../src/services/crmChatService.js";
import { cleanupTestChats, hasDb, insertChat } from "./helpers.js";

after(() => pool.end());

const CHATS = 10;

describe("last_message when two messages share a second", { skip: !hasDb && "MYSQLDATABASE not set" }, () => {
  const ids: number[] = [];

  before(async () => {
    await cleanupTestChats();
    const [rows] = await pool.query<RowDataPacket[]>(
      "SELECT DATE_FORMAT(UTC_TIMESTAMP() - INTERVAL 1 MINUTE, '%Y-%m-%d %H:%i:%s') AS t",
    );
    const sameSecond = rows[0]!.t as string;
    for (let i = 0; i < CHATS; i++) {
      const id = await insertChat({ tag: `tie-${i}`, minutesAgo: 2 });
      await pool.query(
        `INSERT INTO list_messages (chat_id, sender_type, sender_id, sender_name, message, content_type, created_at)
         VALUES (?, 'user', ?, 'Test', 'customer question', 1, ?)`,
        [id, `test-awc-tie-${i}`, sameSecond],
      );
      await pool.query(
        `INSERT INTO list_messages
           (chat_id, sender_type, sender_id, sender_name, message, content_type, metadata, created_at)
         VALUES (?, 'system', 'system', 'Maxco Customer Support', 'automatic reply', 1,
                 JSON_OBJECT('type', 'off_hours'), ?)`,
        [id, sameSecond],
      );
      ids.push(id);
    }
  });
  after(cleanupTestChats);

  test("CRM waiting list", async () => {
    const rows = await fetchPendingChats(1, 5000);
    for (const id of ids) {
      assert.equal(rows.find((c) => c.id === id)?.last_message, "automatic reply", `chat ${id}`);
    }
  });

  test("CRM chat by id", async () => {
    for (const id of ids) {
      assert.equal((await fetchChatById(String(id)))?.last_message, "automatic reply", `chat ${id}`);
    }
  });

  test("app chat list", async () => {
    for (let i = 0; i < CHATS; i++) {
      const { chats } = await fetchUserChats(`test-awc-tie-${i}`);
      assert.equal(chats.find((c) => c.id === ids[i])?.last_message, "automatic reply", `chat ${ids[i]}`);
    }
  });
});
