// Turns a request's filters and the stored notes into one context, whatever format it is
// shown in later.
import { createHash } from "node:crypto";
import { headingsOf, parseNote, type NoteBlock } from "../../src/blocks.js";
import { addDays, isDateKey } from "../../src/dates.js";
import { excerpt } from "../../src/export.js";
import { NOTES_HASH, parseEntry, redis, SCRATCHPAD, SCRATCHPAD_HASH, type StoredEntry } from "../redis.js";
import { isContent, shareable, type Shareable } from "./privacy.js";
import type { ContextSettings } from "./settings.js";

export const SCHEMA_VERSION = 2;
export const MAX_DAYS = 365;
/** UTF-8 bytes of note text in one response. */
export const MAX_BYTES = 240 * 1024;
/** Of these, up to this much for the list of open tasks. */
const MAX_TODO_BYTES = 40 * 1024;
const MAX_TAGS = 10;

export type Format = "html" | "markdown" | "json";

export interface Filters {
  /** Inclusive dates, null when only `updatedSince` limits the notes. */
  from: string | null;
  to: string | null;
  days: number | null;
  updatedSince: string | null;
  tags: string[];
}

export class BadFilter extends Error {}

const KNOWN = ["days", "from", "to", "updated_since", "tag", "format"];

/** An unreadable format is reported by readFilters; until then, answer in HTML. */
export function readFormat(params: URLSearchParams): Format {
  const f = params.get("format");
  return f === "markdown" || f === "json" ? f : "html";
}

/** Today's date where the owner lives, not where the server runs. */
export function todayIn(timezone: string, now = new Date()): string {
  const part = Object.fromEntries(
    new Intl.DateTimeFormat("en", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" })
      .formatToParts(now).map((p) => [p.type, p.value]));
  return `${part.year}-${part.month}-${part.day}`;
}

/** Anything unknown, repeated or contradictory is an error, never a reason to return more. */
export function readFilters(params: URLSearchParams, defaultDays: number, today: string): Filters {
  for (const key of new Set(params.keys())) {
    if (!KNOWN.includes(key)) throw new BadFilter("Unknown filter. Use days, from, to, updated_since, tag and format.");
    if (key !== "tag" && params.getAll(key).length > 1) throw new BadFilter(`Give ${key} only once.`);
  }
  const format = params.get("format");
  if (format !== null && !["html", "markdown", "json"].includes(format)) throw new BadFilter("format is html, markdown or json.");

  const tags = params.getAll("tag").map((t) => t.replace(/^#/, "").toLowerCase());
  if (tags.length > MAX_TAGS || !tags.every((t) => /^[\p{L}\p{N}_-]{1,100}$/u.test(t))) {
    throw new BadFilter(`tag is a single tag; repeat it for up to ${MAX_TAGS}.`);
  }

  const since = params.get("updated_since");
  let updatedSince: string | null = null;
  if (since !== null) {
    const m = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.exec(since);
    const at = m && isDateKey(m[1]) ? Date.parse(since) : NaN;
    if (Number.isNaN(at)) throw new BadFilter("updated_since is a time with a zone, like 2026-12-24T12:00:00Z.");
    updatedSince = new Date(at).toISOString();
  }

  const [days, from, to] = ["days", "from", "to"].map((k) => params.get(k));
  const base = { updatedSince, tags: [...new Set(tags)] };
  if (from !== null || to !== null) {
    if (days !== null) throw new BadFilter("Use either days or from and to.");
    if (from === null || to === null) throw new BadFilter("Give both from and to.");
    if (!isDateKey(from) || !isDateKey(to)) throw new BadFilter("from and to are dates, like 2026-12-25.");
    if (from > to) throw new BadFilter("from is after to.");
    if (to > addDays(from, MAX_DAYS)) throw new BadFilter(`A range can have up to ${MAX_DAYS} days.`);
    return { ...base, from, to, days: null };
  }
  if (days !== null && (!/^\d{1,3}$/.test(days) || Number(days) < 1 || Number(days) > MAX_DAYS)) {
    throw new BadFilter(`days is a number from 1 to ${MAX_DAYS}.`);
  }
  if (days === null && updatedSince) return { ...base, from: null, to: null, days: null };
  const n = days === null ? defaultDays : Number(days);
  return { ...base, from: addDays(today, 1 - n), to: today, days: n };
}

export interface ContextNote {
  date: string;
  content: string;
  tags: string[];
  /** Only the beginning is included. */
  truncated: boolean;
}

/** An unchecked task somewhere in the notes: a reference to it, not another task. */
export interface ContextTodo {
  date: string;
  /** "- [ ] text", as written. */
  content: string;
  tags: string[];
  /** Headings it is below, outermost first. */
  headings: string[];
  /** Text of the list item it is nested in. */
  partOf: string | null;
}

export interface Context {
  metadata: {
    schemaVersion: number;
    revision: string;
    generatedAt: string;
    lastContentUpdateAt: string | null;
    timezone: string;
    scope: { from: string | null; to: string | null; days: number | null; updatedSince: string | null; tags: string[] };
    noteCount: number;
    blockCount: number;
    truncated: boolean;
    /** Notes left out completely because of the size limit. */
    omittedNotes: number;
    /** Open tasks in the list below, and how many more didn't fit. */
    todoCount: number;
    omittedTodos: number;
  };
  notes: ContextNote[];
  topics: string[];
  /** Null for requests about certain days or changes, where it would only be noise. */
  todos: ContextTodo[] | null;
  scratchpad: { content: string; truncated: boolean } | null;
}

/** Lines of a task without the quote marks and indentation of what it is nested in. */
function taskSource(markdown: string, b: NoteBlock): string {
  const [first, ...rest] = markdown.slice(b.startOffset, b.endOffset).split("\n").map((l) => l.replace(/^[\s>]+/, "").trimEnd());
  const text = first.replace(/^(?:(?:[-*+]|\d+[.)])\s+(?:\[[xX]\]\s+)?)*?(?:[-*+]|\d+[.)])\s+\[ \]\s+/, "");
  return [`- [ ] ${text}`, ...rest.filter(Boolean).map((l) => `  ${l}`)].join("\n");
}

/** Open tasks of all notes, however old, newest note first. Private text is removed first. */
async function readTodos(f: Filters): Promise<ContextTodo[]> {
  const flat = (await redis(["HGETALL", NOTES_HASH])) as string[];
  const found: ContextTodo[] = [];
  for (let i = 0; i < flat.length; i += 2) {
    // Most notes have no open task, so don't parse them.
    if (!isDateKey(flat[i]) || !flat[i + 1].includes("[ ]")) continue;
    const markdown = shareable(parseEntry(flat[i + 1])?.text ?? "").markdown;
    const all = parseNote(markdown).blocks;
    for (const b of all) {
      if (b.checked !== false || !isContent(b) || (f.tags.length && !b.tags.some((t) => f.tags.includes(t)))) continue;
      const parent = b.parent === null ? "" : all[b.parent].text.split("\n")[0].trim();
      found.push({ date: flat[i], content: taskSource(markdown, b), tags: [...b.tags].sort(), headings: headingsOf(b, all).map((x) => x.text.trim()), partOf: parent || null });
    }
  }
  return found.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

async function readNotes(f: Filters): Promise<[string, StoredEntry][]> {
  const found: [string, StoredEntry][] = [];
  if (f.from && f.to) {
    const dates: string[] = [];
    for (let d = f.to; d >= f.from; d = addDays(d, -1)) dates.push(d);
    const values = (await redis(["HMGET", NOTES_HASH, ...dates])) as (string | null)[];
    dates.forEach((d, i) => {
      const entry = values[i] === null ? null : parseEntry(values[i]);
      if (entry) found.push([d, entry]);
    });
  } else {
    const flat = (await redis(["HGETALL", NOTES_HASH])) as string[];
    for (let i = 0; i < flat.length; i += 2) {
      const entry = isDateKey(flat[i]) ? parseEntry(flat[i + 1]) : null;
      if (entry) found.push([flat[i], entry]);
    }
  }
  return found.sort((a, b) => (a[0] < b[0] ? 1 : -1));
}

const sharedAt = (e: StoredEntry): number => e.sharedAt ?? e.updatedAt;
const bytes = (s: string): number => Buffer.byteLength(s, "utf8");

/** Private text is removed first; no filter gets to see it. */
function select(entry: StoredEntry, f: Filters): Shareable | null {
  if (f.updatedSince && sharedAt(entry) <= Date.parse(f.updatedSince)) return null;
  const shared = shareable(entry.text);
  if (!shared.markdown) return null;
  if (!f.tags.length) return shared;
  const picked = parseNote(shared.markdown).blocks.filter((b) => isContent(b) && b.tags.some((t) => f.tags.includes(t)));
  if (!picked.length) return null;
  return {
    markdown: excerpt(shared.markdown, "", new Set(picked.map((b) => b.index))),
    tags: [...new Set(picked.flatMap((b) => b.tags))].sort(),
    blocks: picked.length,
  };
}

/** As many whole top-level blocks as fit, from the start. */
function beginning(markdown: string, room: number): string {
  let fits = "";
  const top = parseNote(markdown).blocks.filter((b) => b.parent === null);
  for (const b of top) {
    const end = Math.max(b.endOffset, top.find((n) => n.index > b.index)?.startOffset ?? markdown.length);
    const candidate = markdown.slice(0, end).trimEnd();
    if (bytes(candidate) > room) break;
    fits = candidate;
  }
  return fits;
}

export async function buildContext(f: Filters, settings: ContextSettings, now = new Date()): Promise<Context> {
  const eligible = (await readNotes(f)).flatMap(([date, entry]) => {
    const shared = select(entry, f);
    return shared ? [{ date, at: sharedAt(entry), ...shared }] : [];
  });

  // The scratchpad has no date or topic, so it belongs to unfiltered context only.
  let pad: (Shareable & { at: number }) | null = null;
  if (settings.shareScratchpad && !f.tags.length) {
    const raw = await redis(["HGET", SCRATCHPAD_HASH, SCRATCHPAD]);
    const entry = raw === null ? null : parseEntry(raw);
    const shared = entry && select(entry, f);
    if (shared) pad = { ...shared, at: sharedAt(entry) };
  }

  // Rolling reviews get the open tasks of every date; questions about certain days don't.
  const allTodos = f.days !== null ? await readTodos(f) : null;
  let todoRoom = MAX_TODO_BYTES;
  const todos = allTodos?.filter((t) => (todoRoom -= bytes(JSON.stringify(t))) >= 0) ?? null;

  let room = MAX_BYTES - (MAX_TODO_BYTES - Math.max(0, todoRoom));
  let truncated = false;
  const fit = (markdown: string): { content: string; truncated: boolean } => {
    const content = bytes(markdown) <= room ? markdown : beginning(markdown, room);
    const cut = content !== markdown;
    truncated ||= cut;
    room -= bytes(content);
    return { content, truncated: cut };
  };
  const notes: ContextNote[] = [];
  for (const n of eligible) {
    // After a note that didn't fit, stop: a gap in the middle would look like a day without notes.
    if (truncated && notes.at(-1)?.truncated) break;
    const { content, truncated: cut } = fit(n.markdown);
    if (content) notes.push({ date: n.date, content, tags: n.tags, truncated: cut });
  }
  const scratchpad = pad && !truncated ? fit(pad.markdown) : null;
  truncated ||= !!pad && !scratchpad;

  // Over everything eligible, also what didn't fit, so a change there is noticed too.
  const revision = createHash("sha256")
    .update(JSON.stringify([SCHEMA_VERSION, eligible.map((n) => [n.date, n.markdown]), pad?.markdown ?? null, allTodos]))
    .digest("hex");
  const latest = Math.min(8.64e15, Math.max(0, ...eligible.map((n) => n.at), pad?.at ?? 0)); // devices set these
  return {
    metadata: {
      schemaVersion: SCHEMA_VERSION,
      revision: `sha256:${revision}`,
      generatedAt: now.toISOString(),
      lastContentUpdateAt: latest ? new Date(latest).toISOString() : null,
      timezone: settings.timezone,
      scope: { from: f.from, to: f.to, days: f.days, updatedSince: f.updatedSince, tags: f.tags },
      noteCount: notes.length,
      blockCount: notes.reduce((n, x) => n + parseNote(x.content).blocks.filter(isContent).length, 0),
      truncated: truncated || todos?.length !== allTodos?.length,
      omittedNotes: eligible.length - notes.length,
      todoCount: todos?.length ?? 0,
      omittedTodos: (allTodos?.length ?? 0) - (todos?.length ?? 0),
    },
    notes,
    topics: [...new Set(notes.flatMap((n) => n.tags))].sort(),
    todos,
    scratchpad,
  };
}
