import type { ChatMap } from "./bridge-config";

export type Incoming = { updateId: number; chatId: string; senderId: string; messageId: number; threadId?: number; sessionId: string; text: string; files: string[] };
const mediaTypes = ["document", "video", "audio", "voice", "animation", "video_note", "sticker"] as const;
type Obj = Record<string, unknown>;
const obj = (value: unknown): Obj | undefined => value && typeof value === "object" && !Array.isArray(value) ? value as Obj : undefined;
const id = (value: unknown): string | undefined => typeof value === "number" && Number.isSafeInteger(value) ? String(value) : undefined;

export function incomingUpdate(value: unknown, chats: ChatMap, senders: Set<string>): Incoming | null {
  const update = obj(value);
  if (!update || typeof update.update_id !== "number" || !Number.isSafeInteger(update.update_id) || update.update_id < 0) return null;
  // Deliberately ignore edits, channel posts, service messages and other bots.
  const m = obj(update.message), chat = obj(m?.chat), from = obj(m?.from);
  if (!m || !chat || !from || from.is_bot === true || m.sender_chat) return null;
  const chatId = id(chat.id), senderId = id(from.id);
  if (!chatId || !senderId || !Object.hasOwn(chats, chatId) || !senders.has(senderId) ||
      typeof m.message_id !== "number" || !Number.isSafeInteger(m.message_id)) return null;
  // In a bot DM the sender must be the sole configured private-chat owner.
  // Group-authorized users do not inherit permission to contact it privately.
  if (!chatId.startsWith("-") && chatId !== senderId) return null;
  if (chat.type === "private" && chatId.startsWith("-")) return null;
  const caption = typeof m.caption === "string" ? m.caption : "";
  const text = typeof m.text === "string" ? m.text : caption;
  const files: string[] = [];
  for (const type of mediaTypes) {
    const file = obj(m[type]);
    if (typeof file?.file_id === "string") files.push(file.file_id);
  }
  const photo = Array.isArray(m.photo) ? obj(m.photo.at(-1)) : undefined;
  if (typeof photo?.file_id === "string") files.push(photo.file_id);
  if (!text && !files.length) return null;
  const threadId = typeof m.message_thread_id === "number" && Number.isSafeInteger(m.message_thread_id) ? m.message_thread_id : undefined;
  const header = `"chat_id":"${chatId}","message_id":${m.message_id},"sender_id":"${senderId}"`;
  return {
    updateId: update.update_id, chatId, senderId, messageId: m.message_id, threadId,
    sessionId: chats[chatId], files,
    text: `${header}\n${text}`,
  };
}
