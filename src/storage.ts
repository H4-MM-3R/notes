// Notes are cached per day in localStorage under "notes:YYYY-MM-DD" as JSON
// {text, updatedAt}. An empty text is kept (not deleted) so clearing a note syncs too.
// Next to them, never under the "notes:" prefix:
//   notes-sync-base              {date: updatedAt} last version this device and the server agreed on
//   notes-conflict:<date>:<ts>   a version that lost a conflict, kept until the user handles it
import { isEmptyMarkdown } from "./blocks";
import { isDateKey } from "./dates";

export const PREFIX = "notes:";
const CONFLICT_PREFIX = "notes-conflict:";
const BASE_KEY = "notes-sync-base";

export interface Entry {
  text: string;
  updatedAt: number;
}

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? null : (JSON.parse(raw) as T);
  } catch {
    return null; // unavailable or corrupt
  }
}

function write(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false; // unavailable or full
  }
}

function readEntry(storageKey: string): Entry | null {
  const v = read<Entry>(storageKey);
  return typeof v?.text === "string" && typeof v?.updatedAt === "number" ? v : null;
}

function keysWith(prefix: string): string[] {
  try {
    return Object.keys(localStorage).filter((k) => k.startsWith(prefix));
  } catch {
    return [];
  }
}

export const getEntry = (date: string): Entry | null => readEntry(PREFIX + date);

/** False when the browser refused the write; the caller still holds the only copy. */
export const setEntry = (date: string, entry: Entry): boolean => write(PREFIX + date, entry);

export function allEntries(): Record<string, Entry> {
  const out: Record<string, Entry> = {};
  for (const k of keysWith(PREFIX)) {
    const date = k.slice(PREFIX.length);
    const entry = isDateKey(date) ? getEntry(date) : null;
    if (entry) out[date] = entry;
  }
  return out;
}

// ---------- sync base ----------

export const getBases = (): Record<string, number> => read<Record<string, number>>(BASE_KEY) ?? {};

export function setBases(changes: Record<string, number>): void {
  if (Object.keys(changes).length) write(BASE_KEY, { ...getBases(), ...changes });
}

// ---------- conflicts ----------

export interface Conflict extends Entry {
  key: string;
  date: string;
}

/** Keep a version that is about to be overwritten. False means it could not be stored. */
export function keepConflict(date: string, loser: Entry, winnerText: string): boolean {
  if (isEmptyMarkdown(loser.text) || winnerText.includes(loser.text.trim())) return true;
  return write(`${CONFLICT_PREFIX}${date}:${loser.updatedAt}`, loser);
}

export function getConflicts(): Conflict[] {
  return keysWith(CONFLICT_PREFIX).sort().flatMap((key) => {
    const entry = readEntry(key);
    const date = key.slice(CONFLICT_PREFIX.length).split(":")[0];
    return entry && isDateKey(date) ? [{ ...entry, key, date }] : [];
  });
}

export function dropConflict(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    /* unavailable */
  }
}

// ---------- editing ----------

export type SaveResult = { ok: true; entry: Entry | null; changed: boolean } | { ok: false };

/**
 * Save an edit that started from version `basedOn` (its updatedAt, null for no note).
 * If another tab or a sync replaced that version meanwhile, the replaced text is kept
 * as a conflict instead of being overwritten.
 */
export function saveNote(date: string, text: string, basedOn: number | null): SaveResult {
  const stored = getEntry(date);
  const empty = isEmptyMarkdown(text);
  if (stored ? stored.text === text || (empty && isEmptyMarkdown(stored.text)) : empty) {
    return { ok: true, entry: stored, changed: false }; // nothing to write, keep the old timestamp
  }
  if (stored && stored.updatedAt !== basedOn && !keepConflict(date, stored, text)) return { ok: false };
  const entry: Entry = {
    text: empty ? "" : text,
    // Always newer than what it replaces, even if this device's clock is behind.
    updatedAt: Math.max(Date.now(), (stored?.updatedAt ?? 0) + 1),
  };
  return setEntry(date, entry) ? { ok: true, entry, changed: true } : { ok: false };
}
