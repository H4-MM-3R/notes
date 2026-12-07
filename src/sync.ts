import { allEntries, setEntry, type Entry } from "./storage";

const TOKEN_KEY = "notes-sync-token";

export type SyncState = "locked" | "synced" | "offline";

export interface SyncResult {
  state: SyncState;
  /** dates whose local copy was replaced by a newer remote one */
  changed: string[];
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

/** Pull remote notes, merge (newest updatedAt wins per day), push local-newer ones. */
export async function sync(): Promise<SyncResult> {
  const token = getToken();
  if (!token) return { state: "locked", changed: [] };
  const headers = { Authorization: `Bearer ${token}` };

  try {
    const res = await fetch("/api/notes", { headers, cache: "no-store" });
    if (res.status === 401) return { state: "locked", changed: [] };
    if (!res.ok) return { state: "offline", changed: [] };
    const remote = ((await res.json()) as { notes: Record<string, Entry> }).notes ?? {};

    // Read local state *after* the network round-trip so edits made meanwhile win.
    const local = allEntries();
    const changed: string[] = [];
    const pushes: Promise<Response>[] = [];

    for (const date of new Set([...Object.keys(local), ...Object.keys(remote)])) {
      const l = local[date];
      const r = remote[date];
      if (r && (!l || r.updatedAt > l.updatedAt)) {
        setEntry(date, r);
        changed.push(date);
      } else if (l && (!r || l.updatedAt > r.updatedAt)) {
        pushes.push(
          fetch("/api/notes", {
            method: "PUT",
            headers: { ...headers, "Content-Type": "application/json" },
            body: JSON.stringify({ date, text: l.text, updatedAt: l.updatedAt }),
          }),
        );
      }
    }

    const results = await Promise.all(pushes);
    if (results.some((r) => !r.ok)) return { state: "offline", changed };
    return { state: "synced", changed };
  } catch {
    return { state: "offline", changed: [] };
  }
}
