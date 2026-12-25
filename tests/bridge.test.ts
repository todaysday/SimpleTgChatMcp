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
test("group message includes only three IDs and plain text", () => {
  const event = incomingUpdate(update, chats, senders);
  assert(event);
  assert.equal(event.chatId, "-100123");
  assert.equal(event.sessionId, "session-b");
  assert.equal(event.threadId, 7);
  assert.equal(event.text, '"chat_id":"-100123","message_id":5,"sender_id":"123"\nhello');
});
test("private message preserves quotes and line breaks", () => {
  const text = 'Привет, "Muse"\nВторая строка';
  const message = { chat: { id: 123, type: "private" }, from: { id: 123 }, message_id: 7, text };
  const event = incomingUpdate({update_id: 3, message}, chats, senders);
  assert.equal(event?.text, '"chat_id":"123","message_id":7,"sender_id":"123"\n' + text);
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
  assert.equal(event.text, '"chat_id":"-100123","message_id":5,"sender_id":"123"\npicture');
});


test("one private owner and multiple groups; extra private destinations fail closed", () => {
  const map = parseChatMap('{"123":"owner","-100123":"group-a","-100456":"group-b"}');
  assert.equal(resolveChat(map, "", "123"), "123");
  assert.equal(resolveChat(map, "", "-100456"), "-100456");
  assert.throws(() => resolveChat(map, "", "456"));
  assert.throws(() => parseChatMap('{"123":"owner","456":"other","-100123":"group"}'), /at most one private user/);
  assert.deepEqual(parseChatMap('{"-100123":"group-a","-100456":"group-b"}'), {"-100123":"group-a","-100456":"group-b"});
});
test("group-authorized members cannot DM the bot, even using the owner chat ID", () => {
  const message = (chatId: number, senderId: number, type: string) => ({
    update_id: 10, message: { message_id: 2, chat: { id: chatId, type }, from: { id: senderId }, text: "hi" }
  });
  assert.equal(incomingUpdate(message(123, 123, "private"), chats, senders)?.senderId, "123");
  assert.equal(incomingUpdate(message(456, 456, "private"), chats, senders), null);
  assert.equal(incomingUpdate(message(123, 456, "private"), chats, senders), null);
  assert.equal(incomingUpdate(message(-100123, 456, "supergroup"), chats, senders)?.senderId, "456");
});
