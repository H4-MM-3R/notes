import context from "../api/context";
import contextSettings from "../api/context-settings";
import api from "../api/notes";
import { REPLACE } from "../server/redis";
import type { Entry } from "../src/storage";

export const TOKEN = "test-token";
const REDIS_URL = "http://redis.test";

/** The Redis commands the API uses, in memory. Expiry follows Date.now(). */
class FakeRedis {
  private strings = new Map<string, { value: string; expires: number }>();
  private hashes = new Map<string, Map<string, string>>();
  readonly commands: string[][] = [];
  failing: RegExp | null = null;
  /** Called before each command, to do something in the middle of a request. */
  before: ((command: string[]) => void) | null = null;

  hash(key: string): Map<string, string> {
    let h = this.hashes.get(key);
    if (!h) this.hashes.set(key, (h = new Map()));
    return h;
  }
  keys = (): string[] => [...this.strings.keys()];
  /** Seconds left, null for a key without an end or that doesn't exist. */
  ttl(key: string): number | null {
    const e = this.get(key) === null ? undefined : this.strings.get(key);
    return e && e.expires !== Infinity ? (e.expires - Date.now()) / 1000 : null;
  }
  get(key: string): string | null {
    const e = this.strings.get(key);
    return e && e.expires > Date.now() ? e.value : null;
  }

  run([cmd, key, ...args]: string[]): unknown {
    this.before?.([cmd, key, ...args]);
    this.commands.push([cmd, key, ...args]);
    if (this.failing?.test(`${cmd} ${key}`)) throw new Error("down");
    const ttl = (seconds: string) => Date.now() + Number(seconds) * 1000;
    switch (cmd) {
      case "HGETALL": return [...this.hash(key)].flat();
      case "HGET": return this.hash(key).get(args[0]) ?? null;
      case "HMGET": return args.map((f) => this.hash(key).get(f) ?? null);
      case "HSET": this.hash(key).set(args[0], args[1]); return 1;
      case "GET": return this.get(key);
      case "SET": this.strings.set(key, { value: String(args[0]), expires: args[1] === "EX" ? ttl(args[2]) : Infinity }); return "OK";
      case "DEL": return Number(this.strings.delete(key));
      case "INCR": {
        const n = Number(this.get(key) ?? 0) + 1;
        this.strings.set(key, { value: String(n), expires: this.strings.get(key)?.expires ?? Infinity });
        return n;
      }
      case "EVAL": { // key is the script; this does what its Lua says
        const [, target, before, after, seconds] = args;
        if (key !== REPLACE) throw new Error("unexpected script");
        if ((this.get(target) ?? "") !== before) return 0;
        this.strings.set(target, { value: after, expires: seconds === "0" ? Infinity : ttl(seconds) });
        return 1;
      }
      case "EXPIRE": this.strings.set(key, { value: this.get(key)!, expires: ttl(args[0]) }); return 1;
      default: throw new Error(`unexpected command ${cmd}`);
    }
  }
}

/** The real API handlers on top of an in-memory Redis instead of Upstash. */
export function fakeServer(notes: Record<string, Entry> = {}) {
  const redis = new FakeRedis();
  const hash = redis.hash("notes");
  for (const [k, v] of Object.entries(notes)) hash.set(k, JSON.stringify(v));
  const scratchpad = redis.hash("notes-scratchpad");
  const log: string[] = [];

  async function handle(request: Request): Promise<Response> {
    Object.assign(process.env, { NOTES_TOKEN: TOKEN, KV_REST_API_URL: REDIS_URL, KV_REST_API_TOKEN: "x" });
    const real = globalThis.fetch;
    log.push(request.method);
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      if (url !== REDIS_URL) throw new Error(`unexpected request to ${url}`);
      return Response.json({ result: redis.run((JSON.parse(String(init.body)) as unknown[]).map(String)) });
    }) as typeof fetch;
    const { pathname } = new URL(request.url);
    const handler = pathname === "/api/context-settings" ? contextSettings : /^\/(?:api\/)?context/.test(pathname) ? context : api;
    try {
      return await handler.fetch(request);
    } finally {
      globalThis.fetch = real;
    }
  }

  // One request at a time, because the stubbed fetch is global.
  let last: Promise<unknown> = Promise.resolve();
  return {
    log,
    redis,
    get: (date: string): Entry | null => JSON.parse(hash.get(date) ?? "null"),
    dates: () => [...hash.keys()],
    scratchpad: (): Entry | null => JSON.parse(scratchpad.get("scratchpad") ?? "null"),
    set: (date: string, entry: Entry) => void hash.set(date, JSON.stringify(entry)),
    handle(request: Request): Promise<Response> {
      const next = last.then(() => handle(request));
      last = next.catch(() => {});
      return next;
    },
  };
}

export class MemoryStorage {
  full = false;
  /** Refuse writes to keys matching this. */
  refuse: RegExp | null = null;
  constructor() {
    Object.defineProperty(this, "full", { enumerable: false });
    Object.defineProperty(this, "refuse", { enumerable: false });
  }
  getItem(k: string): string | null {
    return Object.hasOwn(this, k) ? (this as never)[k] : null;
  }
  setItem(k: string, v: string): void {
    if (this.full || this.refuse?.test(k)) throw new Error("QuotaExceededError");
    (this as Record<string, unknown>)[k] = v;
  }
  removeItem(k: string): void {
    delete (this as Record<string, unknown>)[k];
  }
}
