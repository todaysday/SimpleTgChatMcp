import { timingSafeEqual } from "node:crypto";

export type ChatMap = Record<string, string>;
export type ManagedConfig = { token: string; key: string; chats: ChatMap };
const chatIdPattern = /^-?[1-9]\d{0,15}$/;
const sessionPattern = /^[a-zA-Z0-9-]{1,64}$/;

export function secureEquals(a: string | null, b: string): boolean {
  if (!a || !b) return false;
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function managedMode(env = process.env): boolean {
  return ["TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_MAP", "TELEGRAM_WEBHOOK_SECRET"].some(k => !!env[k]);
}

export function parseChatMap(raw: string): ChatMap {
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid TELEGRAM_CHAT_MAP");
  const entries = Object.entries(value);
  if (!entries.length || entries.some(([id, session]) =>
    !chatIdPattern.test(id) || !Number.isSafeInteger(Number(id)) ||
    typeof session !== "string" || !sessionPattern.test(session))) {
    throw new Error("Invalid TELEGRAM_CHAT_MAP");
  }
  // Telegram user/private-chat IDs are positive; group/channel IDs are negative.
  // A single private owner is allowed independently of the number of groups.
  if (entries.filter(([id]) => !id.startsWith("-")).length > 1) {
    throw new Error("TELEGRAM_CHAT_MAP may contain at most one private user ID");
  }
  return Object.fromEntries(entries);
}

export function managedConfig(env = process.env): ManagedConfig {
  const token = env.TELEGRAM_BOT_TOKEN;
  const key = env.MCP_ACCESS_KEY;
  if (!token || !key || key.length < 32 || !env.TELEGRAM_CHAT_MAP) throw new Error("Managed MCP configuration incomplete");
  return { token, key, chats: parseChatMap(env.TELEGRAM_CHAT_MAP) };
}

export function resolveChat(chats: ChatMap | undefined, fallback: string, requested?: string): string {
  if (!chats) {
    if (requested && requested !== fallback) throw new Error("Chat is not allowed");
    return fallback;
  }
  const ids = Object.keys(chats);
  const id = requested || (ids.length === 1 ? ids[0] : "");
  if (!Object.hasOwn(chats, id)) throw new Error("Choose an allowed chat_id using list_chats");
  return id;
}

export function allowedSenderIds(raw = ""): Set<string> {
  const ids = raw.split(",").map(s => s.trim()).filter(Boolean);
  if (!ids.length || ids.some(id => !/^[1-9]\d{0,15}$/.test(id) || !Number.isSafeInteger(Number(id)))) {
    throw new Error("Set TELEGRAM_ALLOWED_USER_IDS");
  }
  return new Set(ids);
}
