// What the API functions share: Redis, the owner's token, and the stored entry format.
// Files here import each other with ".js": Vercel runs them as plain ES modules, unbundled.

/** Field = YYYY-MM-DD, value = JSON StoredEntry. */
export const NOTES_HASH = "notes";
// Kept out of the notes hash, so app versions that don't know it never see it as a note.
export const SCRATCHPAD = "scratchpad";
export const SCRATCHPAD_HASH = "notes-scratchpad";

export interface StoredEntry {
  text: string;
  updatedAt: number;
  /** When the part that /context may show last changed. Missing on older entries. */
  sharedAt?: number;
}

function redisConfig() {
  const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new RedisError("Redis is not configured");
  return { url, token };
}

/** Redis can't be reached or didn't do it. That says nothing about what is stored there. */
export class RedisError extends Error {
  name = "RedisError";
}

export async function redis(command: (string | number)[]): Promise<unknown> {
  const { url, token } = redisConfig();
  let data: { result: unknown; error?: string };
  // Upstash repeats the command, note text included, in its error message: keep it out of logs.
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify(command),
    });
    if (!res.ok) throw new RedisError(`Redis error ${res.status} on ${command[0]}`);
    data = (await res.json()) as typeof data;
  } catch (err) {
    throw err instanceof RedisError ? err : new RedisError(`Redis unreachable on ${command[0]}`);
  }
  if (data.error) throw new RedisError(`Redis rejected ${command[0]}`);
  return data.result;
}

/** ARGV: the value it has to have ("" for none), the new one, and seconds to live or 0. */
export const REPLACE = `if (redis.call('GET', KEYS[1]) or '') ~= ARGV[1] then return 0 end
if ARGV[3] == '0' then redis.call('SET', KEYS[1], ARGV[2]) else redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3]) end
return 1`;

/**
 * Write a value only if it is still the one that was read, in one step. False if it was changed
 * or deleted in the meantime: then nothing happens, so what was deleted stays deleted.
 */
export const replace = async (key: string, before: string | null, after: string, seconds = 0): Promise<boolean> =>
  (await redis(["EVAL", REPLACE, 1, key, before ?? "", after, seconds])) === 1;

export function parseEntry(raw: unknown): StoredEntry | null {
  try {
    const v = JSON.parse(String(raw));
    if (typeof v.text === "string" && typeof v.updatedAt === "number") return v;
  } catch {
    /* ignore corrupt value */
  }
  return null;
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

// Length-independent comparison so the token can't be guessed byte by byte.
function safeEqual(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

/** Whether the request carries the owner's token, which can read and write everything. */
export function isOwner(request: Request): boolean {
  const expected = process.env.NOTES_TOKEN;
  if (!expected) return false; // refuse to run unprotected
  const header = request.headers.get("authorization") ?? "";
  return safeEqual(header.replace(/^Bearer /, ""), expected);
}
