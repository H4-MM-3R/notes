// Notes are cached per day in localStorage under "notes:YYYY-MM-DD" as JSON
// {text, updatedAt}. An empty text is kept (not deleted) so clearing a note syncs too.
const PREFIX = "notes:";

export interface Entry {
  text: string;
  updatedAt: number;
}

export function dateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function getEntry(key: string): Entry | null {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (raw === null) return null;
    const v = JSON.parse(raw);
    if (typeof v?.text === "string" && typeof v?.updatedAt === "number") return v;
  } catch {
    /* unavailable or corrupt */
  }
  return null;
}

export function setEntry(key: string, entry: Entry): void {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(entry));
  } catch {
    /* storage unavailable or full */
  }
}

export function allEntries(): Record<string, Entry> {
  const out: Record<string, Entry> = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k?.startsWith(PREFIX)) continue;
      const entry = getEntry(k.slice(PREFIX.length));
      if (entry) out[k.slice(PREFIX.length)] = entry;
    }
  } catch {
    /* ignore */
  }
  return out;
}

export function loadNote(key: string): string {
  return getEntry(key)?.text ?? "";
}

export function saveNote(key: string, text: string): void {
  if (text === loadNote(key)) return; // unchanged: keep the old timestamp
  setEntry(key, { text, updatedAt: Date.now() });
}

export function hasNote(key: string): boolean {
  return (getEntry(key)?.text.trim() ?? "") !== "";
}
