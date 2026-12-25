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
  if (!url || !token) throw new Error("Redis is not configured");
  return { url, token };
}

export async function redis(command: (string | number)[]): Promise<unknown> {
  const { url, token } = redisConfig();
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(command),
  });
  // Upstash repeats the command, note text included, in its error message: keep it out of logs.
  if (!res.ok) throw new Error(`Redis error ${res.status} on ${command[0]}`);
  const data = (await res.json()) as { result: unknown; error?: string };
  if (data.error) throw new Error(`Redis rejected ${command[0]}`);
  return data.result;
}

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
