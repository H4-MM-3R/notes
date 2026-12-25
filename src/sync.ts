import { allEntries, getBases, getEntry, keepConflict, SCRATCHPAD, setBases, setEntry, type Entry } from "./storage";

const TOKEN_KEY = "notes-sync-token";
const PARALLEL_PUSHES = 6;

export type SyncState = "locked" | "synced" | "offline" | "failed";

export interface SyncResult {
  state: SyncState;
  /** dates (or SCRATCHPAD) whose local copy was replaced or renumbered */
  changed: string[];
  /** the server has versions this device hasn't seen: run a full sync() */
  stale: boolean;
}

export function getToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? "";
  } catch {
    return "";
  }
}

export function setToken(token: string): void {
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch {
    /* ignore */
  }
}

const auth = () => ({ Authorization: `Bearer ${getToken()}` });
const result = (state: SyncState, changed: string[] = [], stale = false): SyncResult => ({ state, changed, stale });

interface Push {
  date: string;
  entry: Entry;
  /** updatedAt of the server version this replaces, null if there is none */
  base: number | null;
}

async function pushAll(pushes: Push[]): Promise<{ state: SyncState; stale: boolean }> {
  const agreed: Record<string, number> = {};
  const queue = [...pushes];
  let state: SyncState = "synced";
  let stale = false;

  const worker = async () => {
    for (let p = queue.shift(); p; p = queue.shift()) {
      const res = await fetch("/api/notes", {
        method: "PUT",
        headers: { ...auth(), "Content-Type": "application/json" },
        body: JSON.stringify({ date: p.date, ...p.entry, base: p.base }),
      });
      if (res.status === 401) state = "locked";
      else if (!res.ok) state = "failed";
      else if (((await res.json()) as { stale?: boolean }).stale) stale = true;
      else agreed[p.date] = p.entry.updatedAt;
    }
  };
  // allSettled: when the connection drops, still record what did get through.
  const workers = await Promise.allSettled(Array.from({ length: PARALLEL_PUSHES }, worker));
  setBases(agreed);
  if (workers.some((w) => w.status === "rejected")) state = "offline";
  return { state, stale };
}

/** Push just the given dates. Much cheaper than sync(), which downloads every note. */
export async function push(dates: string[]): Promise<SyncResult> {
  if (!getToken()) return result("locked");
  const bases = getBases();
  const pushes = dates.flatMap((date) => {
    const entry = getEntry(date);
    return entry && entry.updatedAt !== bases[date] ? [{ date, entry, base: bases[date] ?? null }] : [];
  });
  const { state, stale } = await pushAll(pushes);
  return result(state, [], stale);
}

/**
 * Pull remote notes, merge (newest updatedAt wins per day), push local-newer ones.
 * When a day changed on both sides since they last agreed, the losing text is kept
 * locally as a conflict.
 */
export async function sync(): Promise<SyncResult> {
  if (!getToken()) return result("locked");

  let remote: Record<string, Entry>;
  try {
    const res = await fetch("/api/notes", { headers: auth(), cache: "no-store" });
    if (res.status === 401) return result("locked");
    if (!res.ok) return result("failed");
    const body = (await res.json()) as { notes?: Record<string, Entry>; scratchpad?: Entry | null };
    remote = { ...body.notes };
    if (body.scratchpad) remote[SCRATCHPAD] = body.scratchpad;
  } catch {
    return result("offline");
  }

  // Read local state *after* the network round-trip so edits made meanwhile win.
  const local = allEntries();
  const scratchpad = getEntry(SCRATCHPAD);
  if (scratchpad) local[SCRATCHPAD] = scratchpad;
  const bases = getBases();
  const agreed: Record<string, number> = {};
  const changed: string[] = [];
  const pushes: Push[] = [];
  let stored = true;

  for (const date of new Set([...Object.keys(local), ...Object.keys(remote)])) {
    let l = local[date];
    const r = remote[date];
    if (l && r) {
      if (l.updatedAt === r.updatedAt && l.text === r.text) {
        if (bases[date] !== r.updatedAt) agreed[date] = r.updatedAt;
        continue;
      }
      const tie = l.updatedAt === r.updatedAt;
      const bothEdited = tie || (l.updatedAt !== bases[date] && r.updatedAt !== bases[date]);
      const [winner, loser] = r.updatedAt > l.updatedAt ? [r, l] : [l, r];
      if (bothEdited && !keepConflict(date, loser, winner.text)) {
        stored = false; // no room to keep the loser: leave both sides as they are
        continue;
      }
      if (tie) {
        // Two devices with slow clocks both used the next free version number. Move on to the
        // one after, so that every later comparison can tell the texts apart.
        l = { text: l.text, updatedAt: l.updatedAt + 1 };
        if (!setEntry(date, l)) {
          stored = false;
          continue;
        }
        changed.push(date);
      }
    }
    if (r && (!l || r.updatedAt > l.updatedAt)) {
      if (setEntry(date, r)) {
        agreed[date] = r.updatedAt;
        changed.push(date);
      } else stored = false;
    } else if (l) {
      pushes.push({ date, entry: l, base: r?.updatedAt ?? null });
    }
  }

  setBases(agreed);
  const { state, stale } = await pushAll(pushes);
  return result(stored || state !== "synced" ? state : "failed", changed, stale);
}
