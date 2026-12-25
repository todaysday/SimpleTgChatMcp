// Run locally with secrets in environment, not shell history or URL pasted into chat.
const token = process.env.TELEGRAM_BOT_TOKEN;
const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
const origin = process.env.PUBLIC_URL;
if (!token || !secret || !/^[A-Za-z0-9_-]{32,256}$/.test(secret) || !origin) {
  console.error("Set TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET and PUBLIC_URL");
  process.exit(1);
}
const url = new URL("/api/telegram/webhook", origin);
if (url.protocol !== "https:" || url.username || url.password) throw new Error("Use a public HTTPS origin");
const response = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ url: url.href, secret_token: secret, allowed_updates: ["message"], max_connections: 1 }),
  redirect: "error", signal: AbortSignal.timeout(15000),
});
const result = await response.json();
if (!response.ok || !result.ok) {
  console.error("Telegram rejected webhook registration (HTTP " + response.status + ")");
  process.exit(1);
}
console.log("Telegram webhook registered:", url.href);
