# Telegram ↔ Meta Muse on Render Free

This fork adds an event-driven bridge to the original Telegram MCP. No daemon
inside the Muse VM, no message polling, no transcript database. Uses Meta's
official Apache-2.0 [Linux Gadget SDK](https://github.com/meta/muse-gadget-sdk/tree/71246d01aa4c1290273d78946af3cca5c65efc35/linux)
as a pinned dependency; no MuseKnock source is included. The SDK runs a
short-lived connection per incoming event and declares no device commands.

## 1. Prepare a bot and chat IDs

Create a **dedicated** bot using @BotFather. Send it a private message and add it
to the groups you want. For group messages, reply to the bot or set the privacy
mode to Disable in BotFather if you want ordinary group messages delivered;
ask the group participants before enabling this. Only explicitly allowed users'
messages are forwarded. Anonymous/channel posts, edits and other bots are ignored.

Before registering a webhook, obtain the bot's pending updates once using the
official Bot API's getUpdates call (not a running polling loop). Keep the token
in your local environment and do not put it in a public URL or chat. Record
`message.chat.id` and `message.from.id` from the result. Example:

```sh
# Set TELEGRAM_BOT_TOKEN privately first.
curl -sS -X POST "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/getUpdates"
```

Choose a Muse side-chat session ID for each chat. Use its existing session ID or
create a new random UUID (the Gadget SDK creates a new side chat on first send).
Use different UUIDs if you want independent conversations.

## 2. Pair a Gadget once

Get a Gadget SDK token at https://gadgets.muse.ai/ (Account → SDK tokens).
The token is for personal, non-commercial use; read the SDK terms.

Follow the official Linux SDK's pairing instructions on a Linux computer with
Bluetooth LE and the Muse app: https://github.com/meta/muse-gadget-sdk/tree/main/linux#install

Pair a **dedicated** Gadget; do not reuse hardware already in daily use.
When paired, stop the local gadget service (so it cannot rotate the same
credentials) before moving the pairing:

```sh
sudo systemctl disable --now musegadget
```

The official SDK stores the pairing under `/var/lib/musegadget/pairing.json`.
Read this file privately and use its `node_id` and `refresh_token` fields
as the JSON object for Render's `MUSE_PAIRING_JSON`. The SDK token alone is
not a paired device credential. Do not paste either secret into Muse or
Telegram chat. This initial Bluetooth pairing is required once; the Render
service itself does not require Bluetooth, local installation in Muse's VM,
or a permanently running computer. Current setup does not automate interactive
Muse login, and there is no custom password or OTP prompt.

If you **do not have a compatible Linux Bluetooth machine**, the official
pairing step is a prerequisite that must be solved separately. This project
does not emulate Meta's private login flow.

## 3. Free storage and deploy

Create a free [Upstash Redis](https://console.upstash.com/redis) database.
Use a dedicated database. Copy its REST URL and token. Redis stores only the
encrypted rotating Gadget credentials, short-lived delivery receipts, locks,
and file-ID hashes (no message bodies).

[Deploy to Render](https://render.com/deploy?repo=https://github.com/todaysday/SimpleTgChatMcp)
or create a Blueprint from this fork's `master`. The included Dockerfile
installs Node.js and the pinned official Python SDK. Select Free web service.

Fill the environment values:

| variable | purpose |
| --- | --- |
| MCP_ACCESS_KEY | random 32+ character bearer secret; Blueprint generates one |
| TELEGRAM_BOT_TOKEN | BotFather token |
| TELEGRAM_CHAT_MAP | JSON object, e.g. `{"123456789":"b19a5f67-7e21-4322-97ee-27b4c6e8ccf3","-1001234567890":"005a8199-3ecd-485d-81b2-179eca913856"}` |
| TELEGRAM_ALLOWED_USER_IDS | comma-separated numeric user IDs allowed to wake Muse |
| TELEGRAM_WEBHOOK_SECRET | 32+ URL-safe random characters |
| MUSE_SDK_TOKEN | Gadget SDK token |
| MUSE_PAIRING_JSON | freshly paired device JSON (node_id, refresh_token) |
| CREDENTIAL_ENCRYPTION_KEY | 64 hex chars; keep unchanged and backed up |
| UPSTASH_REDIS_REST_URL | Redis REST endpoint |
| UPSTASH_REDIS_REST_TOKEN | Redis REST token |
| MUSE_VM_ID | optional exact VM ID (if multiple); otherwise uses default |

Generate independent secrets using `openssl rand -hex 32`. Do not commit
environment files. Once the first delivery succeeds the pairing is persisted in
Redis; bootstrap env credentials can be removed. The encryption key and SDK
token must remain. To re-pair after revocation, stop the service, remove the
`simple-tg-muse:v1:pairing` key from your dedicated Redis database, replace
`MUSE_PAIRING_JSON` with a freshly paired device, and restart.

## 4. Connect Muse and register the webhook

Ask Muse to add a custom connector: name **Telegram**, transport **Streamable HTTP**,
URL `https://YOUR-SERVICE.onrender.com/api/mcp`, authentication **Bearer token**.
Enter `MCP_ACCESS_KEY` in its secure credential dialog, not the chat.

Ask Muse to call `list_chats` to verify it sees your allowed destinations.
Then request `register_webhook` with `confirm: true` explicitly, and check
`get_webhook_info`. This replaces any existing webhook for the dedicated bot.
The alternative local command is `npm run webhook:setup` with
`TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, and `PUBLIC_URL` in the environment.

Send a direct message to the bot. The webhook forwards it to the corresponding
Muse side chat using the Gadget SDK. Muse can call `send_message` with
`chat_id`, `reply_to_message_id`, and `message_thread_id` if applicable. Ask
Muse to use this MCP to respond to Telegram bridge events, rather than just
answering inside Muse. Outgoing messages can be sent proactively to any
configured chat via `list_chats`. Incoming text, captions, and attachment
references are forwarded. `get_file` supports authorized incoming references
for seven days; no binary payload is pushed through Gadget.

## Delivery mechanics and limitations

- Telegram retries non-successful deliveries. Redis protects against parallel
  token rotation and repeat invocations. Known-unsent attempts return 503.
  Ambiguous acknowledgements are not blindly replayed, to avoid duplicate
  agent runs; a message may need to be resent manually. This is **not**
  guaranteed exactly-once delivery.
- Render Free sleeps after 15 minutes without traffic and may take about one
  minute to start. Monitor `/api/health` with an external HTTP monitoring
  service if desired. Keep free instance and bandwidth quotas in mind.
- The service makes outbound WebSocket connections per delivery (not a relay
  that continuously connects to Muse). If Muse's VM is suspended, the SDK can
  request wake; Telegram retries when delivery was not attempted.
- For the original static MCP only, omit managed Telegram configuration;
  existing single-chat token-in-URL behavior is preserved. For a deployed
  managed connector use the Bearer secret; query-string tokens are ignored.
- Muse may require action approval, and SDK/backend behavior can change.
  A live test requires your own Gadget pairing and Telegram bot.

## Development

Node >=22.12, Python 3.9+, and the pinned official Gadget SDK are required.
Run `npm ci && npm test && npm run build`. Python transport tests use mocks:
`python -m unittest discover -s tests -p 'test_*.py'`.
Docker builds use the same pinned SDK dependency as CI.
