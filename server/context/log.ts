// What happens to sessions, one JSON line per event, so a reader who has to sign in again can
// be explained later. Never the token, the password or anything from a note.
import { createHash } from "node:crypto";

type Level = "info" | "warn" | "error";
type Fields = Record<string, string | number | boolean | null | undefined>;

export const sha256 = (s: string): string => createHash("sha256").update(s).digest("hex");

/** Names a session without giving it away. Also how its Redis key begins, after the prefix. */
export const sessionRef = (token: string): string => sha256(token).slice(0, 12);

export const iso = (ms: number): string => new Date(Math.min(8.64e15, Math.max(0, ms))).toISOString();

export function logEvent(level: Level, event: string, request: Request, fields: Fields = {}): void {
  console[level](JSON.stringify({
    event,
    at: new Date().toISOString(),
    requestId: request.headers.get("x-vercel-id")?.slice(0, 100),
    version: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7),
    ...fields,
  }));
}
