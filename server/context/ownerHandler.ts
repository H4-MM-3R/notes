// The owner's side of /context: GET and PUT /api/context-settings, with the owner's token. A
// reader's session means nothing here.
import { isOwner, json } from "../redis.js";
import {
  DAY_CHOICES, hashPassword, isTimezone, isUsablePassword, lastAccess, loadSettings, newGeneration, saveSettings, SESSION_CHOICES,
  type ContextSettings,
} from "./settings.js";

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
    const settings: ContextSettings = { ...(await loadSettings()), ...rest };
    if (password !== undefined) settings.passwordHash = await hashPassword(password);
    if (settings.enabled && !settings.passwordHash) return json({ error: "set a password first" }, 400);
    // Turning it off ends sessions for good, so turning it on again doesn't bring them back.
    if (revoke || password !== undefined || !settings.enabled) settings.generation = newGeneration();
    await saveSettings(settings);
    return json(await view(settings));
  } catch (err) {
    console.error("context settings failed:", err instanceof Error ? err.name : "unknown");
    return json({ error: "server error" }, 500);
  }
}
