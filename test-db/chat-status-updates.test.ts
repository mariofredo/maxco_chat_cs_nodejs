// updateChatStatus and assignAdminToChat also set `updated_at = NOW()`. If
// list_chats has no such column both fail with ER_BAD_FIELD_ERROR.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { pool } from "../src/config/db.js";
import { assignAdminToChat, updateChatStatus } from "../src/services/chatService.js";
import { cleanupTestChats, getChat, hasDb, insertChat } from "./helpers.js";

after(() => pool.end());

describe("chat status updates", { skip: !hasDb && "MYSQLDATABASE not set" }, () => {
  before(cleanupTestChats);
  after(cleanupTestChats);

  test("assignAdminToChat assigns the admin and activates the chat", async () => {
    const id = await insertChat({ tag: "upd-assign", status: "pending" });
    assert.equal(await assignAdminToChat(String(id), "adm1", "Agent"), true);
    const chat = await getChat(id);
    assert.deepEqual([chat.admin_id, chat.admin_name, chat.status], ["adm1", "Agent", "active"]);
  });

  test("updateChatStatus changes the status", async () => {
    const id = await insertChat({ tag: "upd-status", status: "active" });
    assert.equal(await updateChatStatus(String(id), "closed"), true);
    assert.equal((await getChat(id)).status, "closed");
  });
});

describe("a closed chat stays closed", { skip: !hasDb && "MYSQLDATABASE not set" }, () => {
  before(cleanupTestChats);
  after(cleanupTestChats);

  test("assignAdminToChat does not reopen a closed chat", async () => {
    const id = await insertChat({ tag: "upd-closed", status: "closed", closedMinutesAgo: 5 });
    assert.equal(await assignAdminToChat(String(id), "adm1", "Agent"), false);
    const chat = await getChat(id);
    assert.deepEqual([chat.status, chat.admin_id], ["closed", null]);
  });
});
