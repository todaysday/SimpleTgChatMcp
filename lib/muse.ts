import { spawn } from "node:child_process";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { join } from "node:path";
import { prefix, redis, unlock } from "./redis";

type Pairing = { node_id: string; refresh_token: string; access_token?: string; saved_at?: number };
type Result = { status: string; tokens?: { refresh_token: string; access_token: string } };
type Outcome = "sent" | "retry" | "unknown" | "rejected";
const pairingKey = prefix + "pairing";
const lockKey = prefix + "delivery-lock";

function encryptionKey() {
  const key = process.env.CREDENTIAL_ENCRYPTION_KEY || "";
  if (!/^[a-f0-9]{64}$/i.test(key)) throw new Error("Configure CREDENTIAL_ENCRYPTION_KEY");
  return Buffer.from(key, "hex");
}
function validatePairing(value: unknown): Pairing {
  const p = value as Pairing;
  if (!p || !/^[a-z]+-[a-f0-9]{6}$/i.test(p.node_id) || typeof p.refresh_token !== "string" || !p.refresh_token || p.refresh_token.length > 16_384) throw new Error("Invalid Gadget pairing");
  return { node_id: p.node_id, refresh_token: p.refresh_token, access_token: p.access_token, saved_at: p.saved_at };
}
function seal(p: Pairing): string {
  const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  cipher.setAAD(Buffer.from(pairingKey));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(p)), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64");
}
function unseal(raw: string): Pairing {
  const buf = Buffer.from(raw, "base64");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), buf.subarray(0, 12));
  decipher.setAAD(Buffer.from(pairingKey));
  decipher.setAuthTag(buf.subarray(12, 28));
  return validatePairing(JSON.parse(Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString()));
}
async function save(p: Pairing) {
  await redis("SET", pairingKey, seal(p));
}
async function load(): Promise<Pairing> {
  const stored = await redis<string | null>("GET", pairingKey);
  if (stored) return unseal(stored);
  const initial = validatePairing(JSON.parse(process.env.MUSE_PAIRING_JSON || "{}"));
  // Save bootstrap before refreshing; never use the old env token after a rotation.
  await save(initial);
  return initial;
}

function gadget(request: object, timeoutMs: number): Promise<Result> {
  return new Promise(resolve => {
    const child = spawn(process.env.MUSE_PYTHON || "python3", [join(process.cwd(), "scripts", "muse_link.py")], {
      stdio: ["pipe", "pipe", "ignore"], env: {
        PATH: process.env.PATH, HOME: process.env.HOME, LANG: "C.UTF-8", NODE_ENV: process.env.NODE_ENV || "production",
        // Only the SDK's input over stdin contains credentials.
      },
    });
    let output = "", timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill("SIGKILL"); }, timeoutMs);
    child.stdout.on("data", chunk => {
      output += chunk.toString();
      if (output.length > 64 * 1024) { timedOut = true; child.kill("SIGKILL"); }
    });
    child.stdin.on("error", () => {});
    child.on("error", () => { clearTimeout(timer); resolve({ status: "not_started" }); });
    child.on("close", code => {
      clearTimeout(timer);
      if (timedOut || code !== 0) return resolve({ status: "unknown" });
      try { const parsed = JSON.parse(output); resolve(parsed && typeof parsed.status === "string" ? parsed : { status: "unknown" }); } catch { resolve({ status: "unknown" }); }
    });
    child.stdin.end(JSON.stringify(request));
  });
}

async function rotate(p: Pairing): Promise<Pairing | null> {
  const sdk = process.env.MUSE_SDK_TOKEN;
  if (!sdk) throw new Error("Configure MUSE_SDK_TOKEN");
  const result = await gadget({ action: "refresh", node_id: p.node_id, refresh_token: p.refresh_token, sdk_token: sdk }, 25_000);
  if (result.status === "rejected") return null;
  if (result.status !== "ok" || !result.tokens?.access_token || !result.tokens?.refresh_token) throw new Error("Muse credential refresh failed");
  const next = { ...p, ...result.tokens, saved_at: Date.now() };
  await save(next);
  return next;
}

/** Import a dedicated, freshly enrolled Gadget; never accept account credentials. */
export async function installPairing(value: unknown, replace: boolean): Promise<"paired" | "exists" | "busy" | "rejected"> {
  // Ignore any caller-provided access token and timestamp; verify using refresh.
  const input = validatePairing(value);
  const p = { node_id: input.node_id, refresh_token: input.refresh_token };
  const owner = randomBytes(16).toString("hex");
  if (!(await redis("SET", lockKey, owner, "NX", "EX", 600))) return "busy";
  try {
    // Validate config before contacting Meta, since refresh rotates credentials.
    encryptionKey();
    const old = await redis<string | null>("GET", pairingKey);
    if ((old || process.env.MUSE_PAIRING_JSON) && !replace) return "exists";
    const updated = await rotate(p);
    return updated ? "paired" : "rejected";
  } finally {
    await unlock(lockKey, owner).catch(() => {});
  }
}

/** Serializes calls/rotations across workers. No polling, no transcript. */
export async function deliverToMuse(sessionId: string, message: string, beforeSend: () => Promise<void>): Promise<Outcome> {
  const owner = randomBytes(16).toString("hex");
  if (!(await redis("SET", lockKey, owner, "NX", "EX", 600))) return "retry";
  try {
    let p = await load();
    if (!p.access_token || !p.saved_at || Date.now() - p.saved_at > 3 * 3600_000) {
      const updated = await rotate(p);
      if (!updated) return "rejected";
      p = updated;
    }
    const send = (pair: Pairing) => gadget({
      action: "send", node_id: pair.node_id, access_token: pair.access_token,
      vm_id: process.env.MUSE_VM_ID || undefined, session_id: sessionId, message,
    }, 115_000);
    await beforeSend();
    let result = await send(p);
    if (result.status === "auth_rejected") {
      const updated = await rotate(p);
      if (!updated) return "rejected";
      result = await send(updated);
    }
    if (result.status === "sent" || result.status === "retry" || result.status === "rejected") return result.status;
    if (result.status === "not_started" || result.status === "auth_rejected") return "retry";
    return "unknown";
  } finally {
    // A lost unlock is harmless; the TTL expires. Do not turn a recorded delivery into a retry.
    await unlock(lockKey, owner).catch(() => {});
  }
}
