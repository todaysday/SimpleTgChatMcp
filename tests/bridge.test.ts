import { test } from "node:test";
import assert from "node:assert/strict";
import { allowedSenderIds, managedConfig, managedMode, parseChatMap, resolveChat, secureEquals } from "../lib/bridge-config.ts";
import { incomingUpdate } from "../lib/telegram-incoming.ts";

const chats = parseChatMap('{"123":"session-a","-100123":"session-b"}');
const senders = allowedSenderIds("123, 456");
test("managed configuration and constant-time credentials", () => {
  const env = { TELEGRAM_BOT_TOKEN: "token", MCP_ACCESS_KEY: "x".repeat(32), TELEGRAM_CHAT_MAP: JSON.stringify(chats), NODE_ENV: "test" as const };
  assert.equal(managedMode(env), true);
  assert.deepEqual(managedConfig(env).chats, chats);
  assert.throws(() => managedConfig({ ...env, MCP_ACCESS_KEY: "" }));
  assert(secureEquals("secret", "secret"));
  assert(!secureEquals(null, "secret"));
  assert(!secureEquals("secrex", "secret"));
  assert(!secureEquals("secret-long", "secret"));
});
test("chat routing requires explicit allowed destination", () => {
  assert.equal(resolveChat(chats, "", "-100123"), "-100123");
  assert.throws(() => resolveChat(chats, ""));
  assert.throws(() => resolveChat(chats, "", "789"));
  assert.throws(() => resolveChat(chats, "", "constructor"));
  assert.equal(resolveChat({ "123": "a" }, ""), "123");
  assert.equal(resolveChat(undefined, "123"), "123");
  assert.throws(() => resolveChat(undefined, "123", "789"));
  assert.throws(() => parseChatMap('{"__proto__":"x"}'));
  assert.throws(() => allowedSenderIds(""));
});
const update = { update_id: 1, message: { message_id: 5, chat: { id: -100123 }, from: { id: 123 }, text: "hello", message_thread_id: 7, reply_to_message: { message_id: 4 } } };
test("allowed Telegram push retains chat, topic, sender and reply route", () => {
  const event = incomingUpdate(update, chats, senders);
  assert(event);
  assert.equal(event.chatId, "-100123");
  assert.equal(event.sessionId, "session-b");
  assert.equal(event.threadId, 7);
  assert.match(event.text, /"text":"hello"/);
  assert.match(event.text, /"message_id":5/);
  assert.match(event.text, /"reply_to_message_id":4/);
});
test("blocks forged/unallowed sender, chat, bots, anonymous posts, and edits", () => {
  const withFields = (fields: object) => ({ ...update, message: { ...update.message, ...fields } });
  for (const event of [
    withFields({ from: { id: 999 } }), withFields({ chat: { id: -100999 } }),
    withFields({ from: { id: 123, is_bot: true } }), withFields({ sender_chat: { id: -100123 } }),
    { update_id: 2, edited_message: update.message }, { update_id: 3, channel_post: update.message },
    { update_id: "9", message: update.message },
  ]) assert.equal(incomingUpdate(event, chats, senders), null);
});
test("incoming media only stores file references in the event", () => {
  const event = incomingUpdate({ update_id: 2, message: { ...update.message, text: undefined, photo: [{file_id:"small"},{file_id:"large"}], caption: "picture" } }, chats, senders);
  assert(event);
  assert.deepEqual(event.files, ["large"]);
  assert.match(event.text, /"file_id":"large"/);
});
