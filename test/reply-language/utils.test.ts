import { test } from "node:test";
import assert from "node:assert/strict";
import { REPLY_LANGUAGES, type ReplyLanguage, pickReplyText, replyLanguageFor } from "../../src/utils/replyLanguage.js";
import {
  AUTO_CLOSE_MESSAGE_KEYS,
  DEFAULT_AUTO_CLOSE_MESSAGE,
  DEFAULT_AUTO_CLOSE_MESSAGES,
  renderAutoCloseMessage,
} from "../../src/utils/autoClose.js";
import { DEFAULT_OFF_HOURS_MESSAGE, DEFAULT_OFF_HOURS_MESSAGES, OFF_HOURS_MESSAGE_KEYS } from "../../src/utils/offHours.js";

test("the app's four country codes", () => {
  assert.deepEqual([...REPLY_LANGUAGES], ["id_ID", "en_US", "zh_CN", "zh_HK"]);
});

test("replyLanguageFor reads the four codes in any case, with _ or -", () => {
  assert.equal(replyLanguageFor("id_ID"), "id_ID");
  assert.equal(replyLanguageFor("en_US"), "en_US");
  assert.equal(replyLanguageFor("zh_CN"), "zh_CN");
  assert.equal(replyLanguageFor("zh_HK"), "zh_HK");
  assert.equal(replyLanguageFor(" ID_id "), "id_ID");
  assert.equal(replyLanguageFor("zh-hk"), "zh_HK");
});

test("replyLanguageFor is null for anything else", () => {
  for (const raw of [undefined, null, "", "  ", "id", "en", "zh", "en_GB", "zh_TW", "ID", 62, {}, ["id_ID"]]) {
    assert.equal(replyLanguageFor(raw), null, `input ${JSON.stringify(raw)}`);
  }
});

const ALL = { default: "D", id_ID: "I", en_US: "E", zh_CN: "C", zh_HK: "H" };

test("pickReplyText takes the text of the user's code", () => {
  assert.deepEqual(pickReplyText("id_ID", ALL), { text: "I", language: "id_ID" });
  assert.deepEqual(pickReplyText("en_US", ALL), { text: "E", language: "en_US" });
  assert.deepEqual(pickReplyText("zh_CN", ALL), { text: "C", language: "zh_CN" });
  assert.deepEqual(pickReplyText("zh_HK", ALL), { text: "H", language: "zh_HK" });
});

test("pickReplyText uses English without a known code", () => {
  assert.deepEqual(pickReplyText(null, ALL), { text: "E", language: "en_US" });
  assert.deepEqual(pickReplyText("fr_FR", ALL), { text: "E", language: "en_US" });
});

test("pickReplyText uses English when the code's text is missing or blank", () => {
  assert.deepEqual(pickReplyText("zh_CN", { default: "D", en_US: "E" }), { text: "E", language: "en_US" });
  assert.deepEqual(pickReplyText("zh_HK", { default: "D", en_US: "E", zh_HK: "  " }), { text: "E", language: "en_US" });
  assert.deepEqual(pickReplyText("id_ID", { default: "D", en_US: "E", id_ID: null }), { text: "E", language: "en_US" });
});

test("pickReplyText uses the default only when English is missing or blank too", () => {
  assert.deepEqual(pickReplyText("id_ID", { default: "D" }), { text: "D", language: null });
  assert.deepEqual(pickReplyText(null, { default: "D", en_US: " " }), { text: "D", language: null });
});

test("renderAutoCloseMessage greets in the text's language without a name", () => {
  const noName = (template: string, language: ReplyLanguage | null) =>
    renderAutoCloseMessage(template, { name: null, minutes: 10, language });
  assert.equal(noName("Halo {name}", "id_ID"), "Halo Bapak/Ibu");
  assert.equal(noName("{name}，您好", "zh_CN"), "尊敬的客户，您好");
  assert.equal(noName("{name}，您好", "zh_HK"), "尊貴的客戶，您好");
  assert.equal(noName("Hi {name}", "en_US"), "Hi there");
  assert.equal(noName("Hi {name}", null), "Hi there");
  assert.equal(renderAutoCloseMessage("Halo {name}", { name: "Budi", minutes: 10, language: "id_ID" }), "Halo Budi");
});

test("the English close text and the Indonesian off-hours text are the existing settings", () => {
  assert.equal(AUTO_CLOSE_MESSAGE_KEYS.en_US, "auto_close_message");
  assert.equal(DEFAULT_AUTO_CLOSE_MESSAGES.en_US, DEFAULT_AUTO_CLOSE_MESSAGE);
  assert.equal(OFF_HOURS_MESSAGE_KEYS.id_ID, "off_hours_reply_message");
  assert.equal(DEFAULT_OFF_HOURS_MESSAGES.id_ID, DEFAULT_OFF_HOURS_MESSAGE);
});

test("every shipped text fits its column and the close texts keep both placeholders", () => {
  for (const language of REPLY_LANGUAGES) {
    const close = DEFAULT_AUTO_CLOSE_MESSAGES[language];
    assert.ok(close.length <= 255, `close ${language}`);
    assert.match(close, /\{name\}/, `close ${language}`);
    assert.match(close, /\{minutes\}/, `close ${language}`);
    assert.ok(DEFAULT_OFF_HOURS_MESSAGES[language].length <= 255, `off-hours ${language}`);
  }
  assert.notEqual(DEFAULT_AUTO_CLOSE_MESSAGES.zh_CN, DEFAULT_AUTO_CLOSE_MESSAGES.zh_HK);
  assert.notEqual(DEFAULT_OFF_HOURS_MESSAGES.zh_CN, DEFAULT_OFF_HOURS_MESSAGES.zh_HK);
  assert.equal(new Set(Object.values(AUTO_CLOSE_MESSAGE_KEYS)).size, 4);
  assert.equal(new Set(Object.values(OFF_HOURS_MESSAGE_KEYS)).size, 4);
});
