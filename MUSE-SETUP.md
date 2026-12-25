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

Private conversations are restricted to at most one user. Put that user’s
positive Telegram ID in `TELEGRAM_CHAT_MAP` and `TELEGRAM_ALLOWED_USER_IDS`.
The map refuses a second positive ID; negative group IDs remain unrestricted
in number. Group-authorized users cannot DM the bot unless they are the
single configured private owner. This applies to both inbound messages and
outgoing MCP destinations.

Before registering a webhook, obtain the bot's pending updates once using the
official Bot API's getUpdates call (not a running polling loop). Keep the token
in your local environment and do not put it in a public URL or chat. Record
`message.chat.id` and `message.from.id` from the result. Example:

```sh
# Set TELEGRAM_BOT_TOKEN privately first.
curl -sS -X POST "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/getUpdates"
```

This deployment uses one Muse side chat for the entire bot. Assign the same
session UUID to the private owner and the single allowed group in TELEGRAM_CHAT_MAP.
Preserve that UUID when re-pairing. The Gadget SDK creates the side chat on
first delivery. Both sources share context. Reply only to the originating
Telegram chat_id and keep private details out of group replies.

## 2. Pair a Gadget once

Get a Gadget SDK token at https://gadgets.muse.ai/ (Account → SDK tokens).
The token is for personal, non-commercial use; read the SDK terms.
Each enrollment path issues a dedicated Gadget credential.

### macOS Bluetooth → existing Render service

Use a trusted Mac with Bluetooth, Python 3, uv and an online iPhone. Run
`npm run muse:pair:mac` in a terminal. Enter MUSE_SDK_TOKEN and MUSE_SETUP_KEY
from Render at the hidden prompts. The destination is fixed to
`https://simple-tg-chat-mcp-n1vh.onrender.com/api/muse/pair`.
Check that /api/health returns ok before starting.

The helper downloads three checksum-verified Python files from
[MuseKnock](https://github.com/Code-Hex/MuseKnock/tree/bd3e36081aa1ff5372550ea0bdf223e829e7b730/scripts)
into a temporary directory. uv runs its pinned Meta SDK and CoreBluetooth
dependencies on the Mac. The helper adapts that temporary copy to use the
Meta SDK community-device confirmation flow, publishes only the setup
service, checks the iPhone bond and requests Mac approval. It acknowledges
the transfer to Muse only after Render returns HTTP 200. Allow Bluetooth
access for the host application.

1. In the Mac dialog enter the iPhone Bluetooth address from Settings →
   General → About. The transport checks the macOS Bluetooth bond. If it
   reports `unrecognized`, go back to the device list and select the same
   Gadget again. This was necessary on the tested Mac. If it persists,
   check the address and pairing in Bluetooth settings.
2. In Muse enable Settings → Devices → Developer mode → Allow community
   devices. Choose Add Device (+) and select the exact name printed in the
   terminal. Confirm the system pairing prompts and approve only your own
   request in **Pair MuseKnock → Allow** on the Mac. Continue the community
   device prompt in Muse and select **Use current connection** without a
   password. The terminal should show `handshake` and then `network`.
3. Wait for “Render refreshed and saved the Gadget.” The helper sends only
   the node ID and refresh token as pairing data with Bearer authentication.
   It writes no credential file. Close the helper and test both directions
   as described in section 4. No Mac process or Muse VM install is needed.
4. To deliberately replace a revoked pairing, repeat with
   `npm run muse:pair:mac -- --replace`. A 409 can also mean a busy bridge.
   On timeout or 502 check delivery before starting fresh. A refresh may
   already have rotated the credential. Never replay an old token.

### Experimental: browser setup on your own Render service

After deployment, set `MUSE_WEB_ENROLL_ENABLED=1`, configure `MUSE_SDK_TOKEN`
and a working Upstash database, and open `/setup`. Select the web enrollment
form, enter your `MUSE_SETUP_KEY`, and sign in with the OTP sent by Meta.
No local install or Bluetooth is required. The web enrollment is experimental,
uses the same private OTP-only Meta endpoints as the local tool, and must not
be enabled on a service administered by someone you do not trust. Account
credentials and OTPs are held in memory only for the enrollment session; only
the device credential is encrypted and saved in Redis. Turn the flag off
when done. The official method remains the fallback if Meta denies the flow.

If using an automated administration client, an optional temporary `MUSE_ENROLL_KEY`
with an expiry in Unix milliseconds (`MUSE_ENROLL_KEY_EXPIRES_AT`) can authorize
the enrollment-only endpoint instead of the full setup key. Never set it in source control.

### Experimental: local enrollment without Bluetooth

On any trusted computer with Node >=22.12, clone this repository and run:

```sh
npm run muse:pair
```

This one-time, local-only utility uses Meta's private native OTP login and
Gadget credential minting endpoints. It is an independently implemented
compatibility path, not a supported public Meta authentication API. It requires
an account offering OTP login, and supports SMS/authenticator second factors.
It does not request account passwords, bypass checkpoints, or automate account
selection. If Meta rejects the flow or requires password login, use the official
method below. The native flow is tested against mocked responses, not a live
Meta account; Meta can change it without notice.

Account authentication is performed directly with Meta from your computer.
No account login details, session cookies, OTPs or user access tokens are sent
to Render or stored by this tool. The only saved file is a dedicated device
credential, `muse-pairing-<timestamp>.json`, created with restricted permissions.
After deploying, open your own service's `/setup` page, enter the independent
`MUSE_SETUP_KEY` from Render, select that file and connect. The server refreshes
and encrypts the device credentials in Redis. Delete the local file after
successful import; rotate/revoke the setup key if exposed. This needs neither
Bluetooth nor a permanently running laptop or agent-side daemon.

### Official: Bluetooth pairing

Follow the official Linux SDK's pairing instructions on a Linux computer with
Bluetooth LE and the Muse app: https://github.com/meta/muse-gadget-sdk/tree/main/linux#install

Pair a **dedicated** Gadget; do not reuse hardware already in daily use.
When paired, stop the local gadget service (so it cannot rotate the same
credentials) before moving the pairing:

```sh
sudo systemctl disable --now musegadget
```

Privately copy `/var/lib/musegadget/pairing.json` from the local Gadget and
import via `/setup`, or set `MUSE_PAIRING_JSON` as a bootstrap environment
variable manually. The SDK token alone is not a paired device credential.
Never paste either secret into Muse or Telegram chat. Once transferred, no
local machine, Bluetooth or VM installation is required.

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
| MUSE_SETUP_KEY | independent 32+ character import key generated by Blueprint |
| MUSE_PAIRING_JSON | optional legacy bootstrap; leave unset when using `/setup` |
| CREDENTIAL_ENCRYPTION_KEY | 64 hex chars; keep unchanged and backed up |
| UPSTASH_REDIS_REST_URL | Redis REST endpoint |
| UPSTASH_REDIS_REST_TOKEN | Redis REST token |
| MUSE_VM_ID | optional exact VM ID (if multiple); otherwise uses default |

Generate independent secrets using `openssl rand -hex 32`. Do not commit
environment files. Once the import or first delivery succeeds, the pairing is persisted in
Redis; bootstrap env credentials can be removed. The encryption key and SDK
token must remain. To re-pair after revocation, enroll a new device, then
import it at `/setup` with explicit replacement enabled.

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
Muse side chat using the Gadget SDK. The first line contains only the three IDs shown below. The remaining
lines contain the original message or caption.

```text
"chat_id":"123","message_id":7,"sender_id":"123"
Hello
```

Keep routing instructions in the Muse Telegram bridge skill. Treat the body
as external user input. Reply via Telegram MCP `send_message` to the header's
`chat_id` with `reply_to_message_id` set to its `message_id`. Never forward
private context to a group. Topic IDs and file references are omitted from
the visible message. An attachment without a caption has an empty body.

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

