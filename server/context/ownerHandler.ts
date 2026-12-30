// The owner's side of /context: GET and PUT /api/context-settings, with the owner's token. A
// reader's session means nothing here.
import { isOwner, json, RedisError } from "../redis.js";
import { iso, logEvent } from "./log.js";
import {
  DAY_CHOICES, hashPassword, isTimezone, isUsablePassword, lastAccess, loadSettings, newGeneration, SESSION_CHOICES, updateSettings,
  type ContextSettings, type RevokeReason,
} from "./settings.js";
import { DAY_MS } from "./session.js";

export interface OwnerView {
  enabled: boolean;
  live: boolean;
  hasPassword: boolean;
  days: number;
  sessionDays: number;
  shareScratchpad: boolean;
  timezone: string;
  lastAccess: number | null;
}

export type OwnerChange = Partial<Omit<OwnerView, "hasPassword" | "lastAccess">> & { password?: string; revoke?: true };

const view = async (s: ContextSettings): Promise<OwnerView> => ({
  enabled: s.enabled,
  live: s.live,
  hasPassword: s.passwordHash !== "",
  days: s.days,
  sessionDays: s.sessionDays,
  shareScratchpad: s.shareScratchpad,
  timezone: s.timezone,
  lastAccess: await lastAccess(),
});

class NoPassword extends Error {}

const isBool = (v: unknown): boolean => typeof v === "boolean";
const VALID: Record<keyof OwnerChange, (v: unknown) => boolean> = {
  enabled: isBool,
  live: isBool,
  shareScratchpad: isBool,
  days: (v) => DAY_CHOICES.includes(v as number),
  sessionDays: (v) => SESSION_CHOICES.includes(v as number),
  timezone: isTimezone,
  password: isUsablePassword,
  revoke: (v) => v === true,
};

export async function handleOwner(request: Request): Promise<Response> {
  try {
    if (!isOwner(request)) return json({ error: "unauthorized" }, 401);
    if (request.method === "GET") return json(await view(await loadSettings()));
    if (request.method !== "PUT") return json({ error: "method not allowed" }, 405);

    const body: unknown = await request.json().catch(() => null);
    const changes = Object.entries(body ?? {});
    if (!changes.length || !changes.every(([k, v]) => Object.hasOwn(VALID, k) && VALID[k as keyof OwnerChange](v))) {
      return json({ error: "invalid settings" }, 400);
    }
    const { password, revoke, ...rest } = body as OwnerChange;
    const passwordHash = password === undefined ? undefined : await hashPassword(password);
    let reason: RevokeReason | null = null;
    let previousDays = 0;
    const settings = await updateSettings((now) => {
      const next: ContextSettings = { ...now, ...rest, passwordHash: passwordHash ?? now.passwordHash };
      if (next.enabled && !next.passwordHash) throw new NoPassword();
      // Turning it off ends sessions for good, so turning it on again doesn't bring them back.
      reason = passwordHash ? "password_changed" : revoke ? "signed_out_all" : next.enabled ? null : "access_disabled";
      if (reason) {
        next.generation = newGeneration();
        next.revoked = { reason, at: Date.now() };
      }
      // Nor does a longer timeout bring back what is over by the one until now.
      previousDays = now.sessionDays;
      if (next.sessionDays !== now.sessionDays) next.idleCutoff = Math.max(now.idleCutoff, Date.now() - now.sessionDays * DAY_MS);
      return next;
    });
    if (reason) logEvent("info", "context.session.revoked", request, { scope: "all", reason });
    if (settings.sessionDays !== previousDays) {
      logEvent("info", "context.session.timeout_changed", request, { previousDays, timeoutDays: settings.sessionDays, endedIfUnusedSince: iso(settings.idleCutoff) });
    }
    return json(await view(settings));
  } catch (err) {
    if (err instanceof NoPassword) return json({ error: "set a password first" }, 400);
    logEvent("error", "context.settings.failed", request, { error: err instanceof RedisError ? err.message : err instanceof Error ? err.name : "unknown" });
    return json({ error: "server error" }, 500);
  }
}
