// Vercel Function: GET /api/notes -> all notes and the scratchpad, PUT /api/notes -> upsert one
// day, or the scratchpad when `date` is "scratchpad".
// Storage: one Redis hash "notes" (field = YYYY-MM-DD, value = JSON {text, updatedAt}),
// and hash "notes-scratchpad" with the single field "scratchpad",
// accessed through the Upstash REST API (Vercel Marketplace "Upstash Redis").
// Auth: every request needs `Authorization: Bearer $NOTES_TOKEN`.

const HASH = "notes";
// Kept out of the notes hash, so app versions that don't know it never see it as a note.
const SCRATCHPAD = "scratchpad";
const SCRATCHPAD_HASH = "notes-scratchpad";
const MAX_TEXT = 500_000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

interface Entry {
  text: string;
  updatedAt: number;
}

function redisConfig() {
  const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new Error("Redis is not configured");
  return { url, token };
}

async function redis(command: (string | number)[]): Promise<unknown> {
  const { url, token } = redisConfig();
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(command),
  });
  if (!res.ok) throw new Error(`Redis error ${res.status}`);
  const data = (await res.json()) as { result: unknown; error?: string };
  if (data.error) throw new Error(data.error);
  return data.result;
}

function json(body: unknown, status = 200): Response {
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

function authorized(request: Request): boolean {
  const expected = process.env.NOTES_TOKEN;
  if (!expected) return false; // refuse to run unprotected
  const header = request.headers.get("authorization") ?? "";
  return safeEqual(header.replace(/^Bearer /, ""), expected);
}

function parseEntry(raw: unknown): Entry | null {
  try {
    const v = JSON.parse(String(raw));
    if (typeof v.text === "string" && typeof v.updatedAt === "number") return v;
  } catch {
    /* ignore corrupt value */
  }
  return null;
}

async function handle(request: Request): Promise<Response> {
  if (!authorized(request)) return json({ error: "unauthorized" }, 401);

  if (request.method === "GET") {
    const [flat, scratchpad] = (await Promise.all([
      redis(["HGETALL", HASH]),
      redis(["HGET", SCRATCHPAD_HASH, SCRATCHPAD]),
    ])) as [string[], string | null];
    const notes: Record<string, Entry> = {};
    for (let i = 0; i < flat.length; i += 2) {
      const entry = parseEntry(flat[i + 1]);
      if (entry) notes[flat[i]] = entry;
    }
    return json({ notes, scratchpad: parseEntry(scratchpad) });
  }

  if (request.method === "PUT") {
    let body: { date?: unknown; text?: unknown; updatedAt?: unknown; base?: unknown };
    try {
      body = await request.json();
    } catch {
      return json({ error: "bad json" }, 400);
    }
    const { date, text, updatedAt, base } = body;
    if (
      typeof date !== "string" || !(date === SCRATCHPAD || DATE_RE.test(date)) ||
      typeof text !== "string" || text.length > MAX_TEXT ||
      typeof updatedAt !== "number" || !Number.isFinite(updatedAt)
    ) {
      return json({ error: "invalid payload" }, 400);
    }
    // Last write wins: ignore stale updates.
    const hash = date === SCRATCHPAD ? SCRATCHPAD_HASH : HASH;
    const existing = parseEntry(await redis(["HGET", hash, date]));
    if (existing && existing.updatedAt >= updatedAt) return json({ ok: true, stale: true });
    // `base` is the version the client edited (null: it knows of none). If another device
    // replaced that version, refuse, so the client merges first. Older clients don't send it.
    if (existing && base !== undefined && existing.updatedAt !== base) return json({ ok: true, stale: true });
    await redis(["HSET", hash, date, JSON.stringify({ text, updatedAt })]);
    return json({ ok: true });
  }

  return json({ error: "method not allowed" }, 405);
}

export default {
  async fetch(request: Request): Promise<Response> {
    try {
      return await handle(request);
    } catch (err) {
      console.error(err);
      return json({ error: "server error" }, 500);
    }
  },
};
