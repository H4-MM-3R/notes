// Sessions of context readers. The cookie holds a random token, Redis its hash, so every
// request is checked against the current state and ending a session works at once. A session
// is only ever looked at here: the notes API knows nothing but the owner's token.
import { createHash, randomBytes } from "node:crypto";
import { redis } from "../redis.js";
import type { ContextSettings } from "./settings.js";

const DAY = 86_400;
const WINDOW = 15 * 60;
const MAX_FAILURES = 5; // per address and window
const MAX_FAILURES_TOTAL = 60; // from everywhere, so many addresses don't help

const sha256 = (s: string): string => createHash("sha256").update(s).digest("hex");
const sessionKey = (token: string): string => `context-session:${sha256(token)}`;

/** Browsers accept secure cookies over plain http only for local development, if at all. */
export const isLocal = (request: Request): boolean => /^(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(request.headers.get("host") ?? new URL(request.url).host);

const cookieName = (request: Request): string => (isLocal(request) ? "context_session" : "__Secure-context_session");

export const cookie = (request: Request, token: string, maxAge: number): string =>
  `${cookieName(request)}=${token}; Path=/context; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${isLocal(request) ? "" : "; Secure"}`;

function tokenOf(request: Request): string | null {
  const name = cookieName(request);
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [k, v = ""] = part.trim().split("=");
    if (k === name && /^[\w-]{43}$/.test(v)) return v;
  }
  return null;
}

/** Always a new token, never one the browser brought along. Returns the cookie. */
export async function startSession(request: Request, settings: ContextSettings): Promise<string> {
  await endSession(request);
  const token = randomBytes(32).toString("base64url");
  const maxAge = settings.sessionDays * DAY;
  await redis(["SET", sessionKey(token), JSON.stringify({ generation: settings.generation, createdAt: Date.now() }), "EX", maxAge]);
  return cookie(request, token, maxAge);
}

export async function hasSession(request: Request, settings: ContextSettings): Promise<boolean> {
  const token = tokenOf(request);
  if (!token) return false;
  const raw = await redis(["GET", sessionKey(token)]);
  if (typeof raw !== "string") return false;
  const s = JSON.parse(raw) as { generation?: unknown; createdAt?: unknown };
  // The age check applies a shorter duration to sessions that already exist.
  return (
    s.generation === settings.generation &&
    typeof s.createdAt === "number" &&
    Date.now() < s.createdAt + settings.sessionDays * DAY * 1000
  );
}

export async function endSession(request: Request): Promise<void> {
  const token = tokenOf(request);
  if (token) await redis(["DEL", sessionKey(token)]);
}

// ---------- throttling ----------

function attemptKeys(request: Request): [string, number][] {
  const window = Math.floor(Date.now() / 1000 / WINDOW); // counters lapse by themselves
  const address = request.headers.get("x-real-ip") ?? "unknown"; // set by Vercel, not by the client
  return [
    [`context-attempts:${window}:${sha256(address).slice(0, 16)}`, MAX_FAILURES],
    [`context-attempts:${window}:all`, MAX_FAILURES_TOTAL],
  ];
}

/** Count an attempt before checking the password. False when there were too many. */
export async function allowAttempt(request: Request): Promise<boolean> {
  for (const [key, max] of attemptKeys(request)) {
    const n = Number(await redis(["INCR", key]));
    await redis(["EXPIRE", key, WINDOW]);
    if (!(n <= max)) return false;
  }
  return true;
}

export async function forgetAttempts(request: Request): Promise<void> {
  await redis(["DEL", attemptKeys(request)[0][0]]);
}
