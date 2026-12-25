// In-memory view of the stored notes plus the derived block index. All views read from here.
import { extractBlocks, isAuxiliary, isEmptyMarkdown, type NoteBlock } from "./blocks";
import { matches, type Filter } from "./search";
import { allEntries, getEntry, PREFIX, saveNote, type Entry, type SaveResult } from "./storage";

const entries = new Map<string, Entry>();
const filled = new Set<string>();
const index = new Map<string, NoteBlock[]>();
const listeners = new Set<(dates: string[]) => void>();
let sorted: string[] | null = null;
let ready = false;

function put(date: string, entry: Entry | null): void {
  if (entry) entries.set(date, entry);
  else entries.delete(date);
  if (entry && !isEmptyMarkdown(entry.text)) filled.add(date);
  else filled.delete(date);
  index.delete(date);
  sorted = null;
}

const emit = (dates: string[]) => listeners.forEach((fn) => fn(dates));

/** Called with the dates whose content changed; [] once the first index build finishes. */
export const onChange = (fn: (dates: string[]) => void): void => void listeners.add(fn);

export const getNote = (date: string): Entry | null => entries.get(date) ?? null;
export const hasNote = (date: string): boolean => filled.has(date);
export const isIndexed = (): boolean => ready;

/** Dates with content, newest first. */
export const noteDates = (): string[] => (sorted ??= [...filled].sort().reverse());

/** Re-read dates that sync or another tab changed in localStorage. */
export function reload(dates: string[]): void {
  if (!dates.length) return;
  for (const d of dates) put(d, getEntry(d));
  emit(dates);
}

export function save(date: string, text: string, basedOn: number | null): SaveResult {
  const result = saveNote(date, text, basedOn);
  if (result.ok && result.changed) {
    put(date, result.entry);
    emit([date]);
  }
  return result;
}

/** Blocks of one note, parsed on first use after a change. */
export function blocksOf(date: string): NoteBlock[] {
  let blocks = index.get(date);
  if (!blocks) index.set(date, (blocks = hasNote(date) ? extractBlocks(entries.get(date)!.text, date) : []));
  return blocks;
}

/** Matching blocks, newest note first. Until isIndexed(), only covers indexed notes. */
export function findBlocks(filter: Filter): NoteBlock[] {
  const out: NoteBlock[] = [];
  for (const date of noteDates()) {
    if (!ready && !index.has(date)) continue;
    for (const b of blocksOf(date)) if (matches(b, filter)) out.push(b);
  }
  return out;
}

/** Tag -> content blocks, most used tag first. Tags that label nothing are left out. */
export function topics(): [string, NoteBlock[]][] {
  const byTag = new Map<string, NoteBlock[]>();
  for (const date of noteDates()) {
    if (!ready && !index.has(date)) continue;
    for (const b of blocksOf(date)) {
      if (isAuxiliary(b)) continue;
      for (const tag of b.tags) {
        const list = byTag.get(tag);
        if (list) list.push(b);
        else byTag.set(tag, [b]);
      }
    }
  }
  return [...byTag].sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1));
}

/** Index every note in short slices so typing and scrolling stay responsive. */
async function buildIndex(): Promise<void> {
  let sliceEnd = performance.now() + 8;
  for (const date of [...noteDates()]) {
    blocksOf(date);
    if (performance.now() > sliceEnd) {
      await new Promise((r) => setTimeout(r));
      sliceEnd = performance.now() + 8;
    }
  }
  ready = true;
  emit([]);
}

export function initNotes(): void {
  for (const [date, entry] of Object.entries(allEntries())) put(date, entry);
  // Edits from another tab of the same browser.
  window.addEventListener("storage", (e) => {
    if (e.key === null) reload([...entries.keys()]);
    else if (e.key.startsWith(PREFIX)) reload([e.key.slice(PREFIX.length)]);
  });
  setTimeout(() => void buildIndex());
}
