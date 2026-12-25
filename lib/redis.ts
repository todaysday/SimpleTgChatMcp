import { createHash } from "node:crypto";
// Upstash REST: no socket or background connection required.
export async function redis<T = unknown>(...command: (string | number)[]): Promise<T> {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token || !url.startsWith("https://")) throw new Error("Redis is not configured");
  const response = await fetch(url, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(command), cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error("Redis request failed");
  const body = await response.json() as { result?: T; error?: string };
  if (body.error || !Object.hasOwn(body, "result")) throw new Error("Redis command failed");
  return body.result as T;
}
export const prefix = "simple-tg-muse:v1:";
export async function unlock(key: string, owner: string) {
  await redis("EVAL", "if redis.call('GET',KEYS[1]) == ARGV[1] then return redis.call('DEL',KEYS[1]) else return 0 end", 1, key, owner);
}

export const fileKey = (id: string) => prefix + "file:" + createHash("sha256").update(id).digest("hex");
