import api from "../api/notes";
import type { Entry } from "../src/storage";

export const TOKEN = "test-token";
const REDIS_URL = "http://redis.test";

/** The real API handler on top of an in-memory hash instead of Upstash. */
export function fakeServer(notes: Record<string, Entry> = {}) {
  const hash = new Map(Object.entries(notes).map(([k, v]) => [k, JSON.stringify(v)]));
  const log: string[] = [];

  async function handle(request: Request): Promise<Response> {
    Object.assign(process.env, { NOTES_TOKEN: TOKEN, KV_REST_API_URL: REDIS_URL, KV_REST_API_TOKEN: "x" });
    const real = globalThis.fetch;
    log.push(request.method);
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      if (url !== REDIS_URL) throw new Error(`unexpected request to ${url}`);
      const [cmd, , field, value] = JSON.parse(String(init.body)) as string[];
      if (cmd === "HSET") hash.set(field, value);
      const result = cmd === "HGETALL" ? [...hash].flat() : cmd === "HGET" ? (hash.get(field) ?? null) : 1;
      return Response.json({ result });
    }) as typeof fetch;
    try {
      return await api.fetch(request);
    } finally {
      globalThis.fetch = real;
    }
  }

  // One request at a time, because the stubbed fetch is global.
  let last: Promise<unknown> = Promise.resolve();
  return {
    log,
    get: (date: string): Entry | null => JSON.parse(hash.get(date) ?? "null"),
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
  constructor() {
    Object.defineProperty(this, "full", { enumerable: false });
  }
  getItem(k: string): string | null {
    return Object.hasOwn(this, k) ? (this as never)[k] : null;
  }
  setItem(k: string, v: string): void {
    if (this.full) throw new Error("QuotaExceededError");
    (this as Record<string, unknown>)[k] = v;
  }
  removeItem(k: string): void {
    delete (this as Record<string, unknown>)[k];
  }
}
