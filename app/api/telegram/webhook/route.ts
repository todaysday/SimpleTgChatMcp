import { randomBytes } from "node:crypto";
import { allowedSenderIds, managedConfig, secureEquals } from "@/lib/bridge-config";
import { incomingUpdate } from "@/lib/telegram-incoming";
import { deliverToMuse } from "@/lib/muse";
import { fileKey, prefix, redis, unlock } from "@/lib/redis";
import { callApi } from "@/lib/telegram";

export const runtime = "nodejs";
export const maxDuration = 300;
const receiptTtl = 7 * 24 * 3600;

export async function POST(req: Request) {
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!secret || !/^[A-Za-z0-9_-]{32,256}$/.test(secret)) return new Response(null, { status: 503 });
  if (!secureEquals(req.headers.get("X-Telegram-Bot-Api-Secret-Token"), secret)) return new Response(null, { status: 401 });
  let config, senders;
  try {
    config = managedConfig();
    senders = allowedSenderIds(process.env.TELEGRAM_ALLOWED_USER_IDS);
  } catch { return new Response(null, { status: 503 }); }
  let raw: unknown;
  try { raw = await req.json(); } catch { return new Response(null, { status: 400 }); }
  const event = incomingUpdate(raw, config.chats, senders);
  if (!event) return new Response(null, { status: 204 });

  const key = prefix + "update:" + event.updateId;
  const claimKey = key + ":claim";
  const claim = randomBytes(16).toString("hex");
  let attempted = false;
  try {
    if (!(await redis("SET", claimKey, claim, "NX", "EX", 600))) return new Response(null, { status: 503 });
    const existing = await redis<string | null>("GET", key);
    if (existing === "sent" || existing === "unknown") return new Response(null, { status: 204 });
    for (const id of event.files) await redis("SET", fileKey(id), "1", "EX", receiptTtl);
    // Record an ambiguous delivery BEFORE starting. If the process dies after
    // Muse accepts the message, the next Telegram retry will not post it twice.
    const result = await deliverToMuse(event.sessionId, event.text, async () => {
      await redis("SET", key, "unknown", "EX", receiptTtl);
      attempted = true;
    });
    if (result === "retry" || result === "rejected") {
      if (attempted) await unlock(key, "unknown");
      return new Response(null, { status: 503 });
    }
    if (result === "sent") await redis("SET", key, "sent", "EX", receiptTtl);
    else {
      console.warn("Muse delivery acknowledgement uncertain; not replayed.");
      // Let the original sender know the delivery might have failed.
      await callApi(config.token, "sendMessage", { chat_id: event.chatId, text: "Muse delivery could not be confirmed. If you do not get an answer, resend your message.", reply_to_message_id: event.messageId, message_thread_id: event.threadId }).catch(() => {});
    }
    return new Response(null, { status: 204 });
  } catch {
    // Before delivery was attempted it is safe to retry; after it started,
    // retain the ambiguity marker (avoid duplicate agent runs).
    return new Response(null, { status: attempted ? 204 : 503 });
  } finally {
    await unlock(claimKey, claim).catch(() => {});
  }
}
