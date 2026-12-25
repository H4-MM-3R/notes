// Vercel Function: GET /api/notes -> all notes and the scratchpad, PUT /api/notes -> upsert one
// day, or the scratchpad when `date` is "scratchpad".
// Storage: one Redis hash "notes" (field = YYYY-MM-DD, value = JSON {text, updatedAt}),
// and hash "notes-scratchpad" with the single field "scratchpad",
// accessed through the Upstash REST API (Vercel Marketplace "Upstash Redis").
// Auth: every request needs `Authorization: Bearer $NOTES_TOKEN`.

import { shareable } from "../server/context/privacy.js";
import { isOwner, json, NOTES_HASH, parseEntry, redis, SCRATCHPAD, SCRATCHPAD_HASH, type StoredEntry } from "../server/redis.js";

const MAX_TEXT = 500_000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const publicEntry = ({ text, updatedAt }: StoredEntry) => ({ text, updatedAt });

/**
 * When the part of this entry that /context may show last changed. Without it, readers there
 * could tell from the time that something private was edited.
 */
function sharedAt(before: StoredEntry | null, text: string, updatedAt: number): number {
  try {
    if (before && shareable(before.text).markdown === shareable(text).markdown) return before.sharedAt ?? before.updatedAt;
  } catch {
    /* saving the note matters more */
  }
  return updatedAt;
}

async function handle(request: Request): Promise<Response> {
  if (!isOwner(request)) return json({ error: "unauthorized" }, 401);

  if (request.method === "GET") {
    const [flat, scratchpad] = (await Promise.all([
      redis(["HGETALL", NOTES_HASH]),
      redis(["HGET", SCRATCHPAD_HASH, SCRATCHPAD]),
    ])) as [string[], string | null];
    const notes: Record<string, { text: string; updatedAt: number }> = {};
    for (let i = 0; i < flat.length; i += 2) {
      const entry = parseEntry(flat[i + 1]);
      if (entry) notes[flat[i]] = publicEntry(entry);
    }
    const pad = parseEntry(scratchpad);
    return json({ notes, scratchpad: pad && publicEntry(pad) });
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
    const hash = date === SCRATCHPAD ? SCRATCHPAD_HASH : NOTES_HASH;
    const existing = parseEntry(await redis(["HGET", hash, date]));
    if (existing && existing.updatedAt >= updatedAt) return json({ ok: true, stale: true });
    // `base` is the version the client edited (null: it knows of none). If another device
    // replaced that version, refuse, so the client merges first. Older clients don't send it.
    if (existing && base !== undefined && existing.updatedAt !== base) return json({ ok: true, stale: true });
    const entry: StoredEntry = { text, updatedAt, sharedAt: sharedAt(existing, text, updatedAt) };
    await redis(["HSET", hash, date, JSON.stringify(entry)]);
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
