// The owner's settings for /context. One Redis key; without it, or if it can't be read, access
// is off.
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { redis } from "../redis.js";

const KEY = "context-settings";
const LAST_ACCESS_KEY = "context-last-access";

export const DAY_CHOICES = [7, 30, 90, 365];
export const SESSION_CHOICES = [1, 7, 30, 90];
export const MIN_PASSWORD = 12;
const MAX_PASSWORD = 1000;

export interface ContextSettings {
  enabled: boolean;
  /** False: /context only shows a synthetic page, to try the sign-in with. */
  live: boolean;
  /** scrypt$N$r$p$salt$hash */
  passwordHash: string;
  /** Sessions belong to a generation. Changing it ends all of them at once. */
  generation: string;
  days: number;
  sessionDays: number;
  shareScratchpad: boolean;
  timezone: string;
}

export const newGeneration = (): string => randomBytes(12).toString("hex");

const DEFAULTS = (): ContextSettings => ({
  enabled: false,
  live: false,
  passwordHash: "",
  generation: newGeneration(),
  days: 30,
  sessionDays: 30,
  shareScratchpad: false,
  timezone: "UTC",
});

export function isTimezone(v: unknown): v is string {
  if (typeof v !== "string" || !v || v.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: v });
    return true;
  } catch {
    return false;
  }
}

function parse(raw: unknown): ContextSettings {
  const s = DEFAULTS();
  if (raw === null) return s;
  let v: Record<string, unknown>;
  try {
    v = JSON.parse(String(raw)) ?? {};
  } catch {
    return s;
  }
  if (typeof v.passwordHash === "string" && HASH.test(v.passwordHash)) s.passwordHash = v.passwordHash;
  // Only an explicit true switches something on.
  s.enabled = v.enabled === true && s.passwordHash !== "" && typeof v.generation === "string" && v.generation !== "";
  s.live = v.live === true;
  s.shareScratchpad = v.shareScratchpad === true;
  if (typeof v.generation === "string" && v.generation) s.generation = v.generation;
  if (DAY_CHOICES.includes(v.days as number)) s.days = v.days as number;
  if (SESSION_CHOICES.includes(v.sessionDays as number)) s.sessionDays = v.sessionDays as number;
  if (isTimezone(v.timezone)) s.timezone = v.timezone;
  return s;
}

export const loadSettings = async (): Promise<ContextSettings> => parse(await redis(["GET", KEY]));
export const saveSettings = (s: ContextSettings): Promise<unknown> => redis(["SET", KEY, JSON.stringify(s)]);

export const recordAccess = (at: number): Promise<unknown> => redis(["SET", LAST_ACCESS_KEY, at]);
export async function lastAccess(): Promise<number | null> {
  return Number(await redis(["GET", LAST_ACCESS_KEY])) || null;
}

// ---------- password ----------

const HASH = /^scrypt\$(\d+)\$(\d+)\$(\d+)\$([\w-]+)\$([\w-]+)$/;
const COST = { N: 2 ** 17, r: 8, p: 1 }; // OWASP's recommendation, about 0.3 s

const derive = (password: string, salt: Buffer, length: number, cost: typeof COST): Promise<Buffer> =>
  new Promise((resolve, reject) =>
    // NFKC: the same password can arrive composed differently from another keyboard.
    scrypt(password.normalize("NFKC"), salt, length, { ...cost, maxmem: 256 * cost.N * cost.r }, (err, key) => (err ? reject(err) : resolve(key))),
  );

export const isUsablePassword = (v: unknown): v is string =>
  typeof v === "string" && v.length >= MIN_PASSWORD && v.length <= MAX_PASSWORD;

export async function hashPassword(password: string, cost = COST): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, 32, cost);
  return ["scrypt", cost.N, cost.r, cost.p, salt.toString("base64url"), key.toString("base64url")].join("$");
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  const m = HASH.exec(hash);
  if (!m || password.length > MAX_PASSWORD) return false;
  const expected = Buffer.from(m[5], "base64url");
  const key = await derive(password, Buffer.from(m[4], "base64url"), expected.length, { N: Number(m[1]), r: Number(m[2]), p: Number(m[3]) });
  return expected.length > 0 && timingSafeEqual(key, expected);
}
