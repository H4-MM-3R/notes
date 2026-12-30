// Sessions of context readers. The cookie holds a random token, Redis its hash, so every
// request is checked against the current state and ending a session works at once. Visits keep
// it alive: it ends after some days without one, in Redis and in the browser alike. A session
// is only ever looked at here: the notes API knows nothing but the owner's token.
import { randomBytes } from "node:crypto";
import { redis, RedisError, replace } from "../redis.js";
import { iso, logEvent, sessionRef, sha256 } from "./log.js";
import type { ContextSettings } from "./settings.js";

const DAY = 86_400; // seconds, as cookies and Redis count
export const DAY_MS = DAY * 1000;
/** Visits closer together than this don't renew again, so a session can end this much early. */
export const RENEW_AFTER_MS = 60 * 60 * 1000;
const WINDOW = 15 * 60;
const MAX_FAILURES = 5; // per address and window
const MAX_FAILURES_TOTAL = 60; // from everywhere, so many addresses don't help

const sessionKey = (token: string): string => `context-session:${sha256(token)}`;

/** Browsers accept secure cookies over plain http only for local development, if at all. */
export const isLocal = (request: Request): boolean => /^(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(request.headers.get("host") ?? new URL(request.url).host);

const cookieName = (request: Request): string => (isLocal(request) ? "context_session" : "__Secure-context_session");

export const cookie = (request: Request, token: string, maxAge: number): string =>
  `${cookieName(request)}=${token}; Path=/context; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${isLocal(request) ? "" : "; Secure"}`;

/** What is in Redis. All times in ms. */
interface StoredSession {
  generation: string;
  createdAt: number;
  /** The last visit that renewed it. Sessions from before renewal existed don't have these two. */
  lastAccessedAt?: number;
  expiresAt?: number;
}

export interface Session {
  token: string;
  /** The stored value it was read from. */
  raw: string;
  stored: StoredSession;
}

const named = (request: Request): string[] =>
  (request.headers.get("cookie") ?? "").split(";").map((part) => part.trim().split("=")).filter(([k]) => k === cookieName(request)).map(([, v = ""]) => v);

const tokenOf = (request: Request): string | null => named(request).find((v) => /^[\w-]{43}$/.test(v)) ?? null;

function parse(raw: string): StoredSession | null {
  try {
    const s = JSON.parse(raw) as StoredSession | null;
    return typeof s?.generation === "string" && typeof s.createdAt === "number" ? s : null;
  } catch {
    return null;
  }
}

const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const lastUse = (s: StoredSession): number => (isTime(s.lastAccessedAt) ? s.lastAccessedAt : s.createdAt);

/** Always a new token, never one the browser brought along. Returns the cookie. */
export async function startSession(request: Request, settings: ContextSettings): Promise<string> {
  await endSession(request, "replaced");
  const token = randomBytes(32).toString("base64url");
  const now = Date.now();
  const maxAge = settings.sessionDays * DAY;
  const stored: StoredSession = { generation: settings.generation, createdAt: now, lastAccessedAt: now, expiresAt: now + maxAge * 1000 };
  await redis(["SET", sessionKey(token), JSON.stringify(stored), "EX", maxAge]);
  logEvent("info", "context.session.created", request, { session: sessionRef(token), timeoutDays: settings.sessionDays, expiresAt: iso(stored.expiresAt!) });
  return cookie(request, token, maxAge);
}

/** The reader's session if it is valid. If not, the log says why; the reader isn't told. */
export async function findSession(request: Request, settings: ContextSettings): Promise<Session | null> {
  const token = tokenOf(request);
  if (!token) {
    const received = named(request).length;
    logEvent(received ? "warn" : "info", received ? "context.session.cookie_invalid" : "context.session.cookie_missing", request);
    return null;
  }
  const session = sessionRef(token);
  const raw = await redis(["GET", sessionKey(token)]);
  // Expired, signed out, evicted or lost with the database: Redis can't tell which.
  if (typeof raw !== "string") return logEvent("warn", "context.session.not_found", request, { session }), null;
  const stored = parse(raw);
  if (!stored) return logEvent("error", "context.session.record_invalid", request, { session }), null;

  const last = lastUse(stored);
  const about = { session, createdAt: iso(stored.createdAt), lastAccessedAt: iso(last), timeoutDays: settings.sessionDays };
  if (stored.generation !== settings.generation) {
    // Only the last reason is known; the session may have ended with an earlier one.
    logEvent("warn", "context.session.version_mismatch", request, { ...about, lastRevocation: settings.revoked?.reason ?? "unknown", lastRevocationAt: settings.revoked && iso(settings.revoked.at) });
    return null;
  }
  // From the last visit, not `expiresAt`: a shorter timeout counts for existing sessions too.
  // A longer one starts with the next visit.
  const until = Math.min(last + settings.sessionDays * DAY_MS, isTime(stored.expiresAt) ? stored.expiresAt : Infinity);
  if (Date.now() >= until || last <= settings.idleCutoff) {
    logEvent("warn", "context.session.expired", request, { ...about, expiredAt: iso(until) });
    return null;
  }
  return { token, raw, stored };
}

/**
 * After a visit, let the session last the full time again from now. Returns the cookie to send,
 * or null if it was renewed only just now, or couldn't be. Redis goes first, and only a session
 * that is unchanged there is written: one that was ended meanwhile isn't brought back, and one
 * that a parallel request renewed isn't shortened. "Sign out all" needs no check here, because
 * the session keeps its generation, which is no longer the current one.
 */
export async function renewSession(request: Request, { token, raw, stored }: Session, settings: ContextSettings): Promise<string | null> {
  const now = Date.now();
  const last = lastUse(stored);
  const maxAge = settings.sessionDays * DAY;
  const upToDate = stored.expiresAt === last + maxAge * 1000; // not after a new timeout, or without the field
  if (upToDate && now - last < RENEW_AFTER_MS) return null;

  const about = { session: sessionRef(token), timeoutDays: settings.sessionDays, previousExpiresAt: isTime(stored.expiresAt) ? iso(stored.expiresAt) : null };
  const next: StoredSession = { ...stored, lastAccessedAt: now, expiresAt: now + maxAge * 1000 };
  try {
    if (!(await replace(sessionKey(token), raw, JSON.stringify(next), maxAge))) {
      logEvent("info", "context.session.renewal_skipped", request, { ...about, reason: "changed_meanwhile" });
      return null;
    }
  } catch (err) {
    // What was asked for is still theirs to read. The next visit tries again.
    logEvent("error", "context.session.renewal_failed", request, { ...about, error: err instanceof RedisError ? err.message : "unknown" });
    return null;
  }
  logEvent("info", "context.session.renewed", request, { ...about, expiresAt: iso(next.expiresAt!), ttlSeconds: maxAge });
  return cookie(request, token, maxAge);
}

export async function endSession(request: Request, reason: "sign_out" | "replaced" = "sign_out"): Promise<void> {
  const token = tokenOf(request);
  if (token && (await redis(["DEL", sessionKey(token)]))) logEvent("info", "context.session.signed_out", request, { session: sessionRef(token), reason });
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
