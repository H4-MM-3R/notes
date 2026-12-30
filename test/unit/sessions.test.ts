// How long readers of /context stay signed in, what ends that, and what the logs say about it.
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hashPassword } from "../../server/context/settings";
import { fakeServer, TOKEN } from "../fakes";

const HOST = "https://notes.test";
const PASSWORD = "correct horse battery";
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const START = Date.parse("2026-12-30T09:00:00Z");
const SETTINGS = "context-settings";

let hash: string;
let server: ReturnType<typeof fakeServer>;
let lines: string[];
let jar: string; // the browser's cookie
let token: string;

const at = (ms: number) => vi.setSystemTime(START + ms);
const events = () => lines.map((l) => JSON.parse(l) as Record<string, unknown> & { event: string });
const named = (name: string) => events().filter((e) => e.event === `context.session.${name}`);
const key = () => server.redis.keys().find((k) => k.startsWith("context-session:"))!;
const stored = () => JSON.parse(server.redis.get(key())!) as Record<string, number | string>;
const settings = () => JSON.parse(server.redis.get(SETTINGS)!) as Record<string, unknown>;
const configure = (change: object = {}) => void server.redis.run(["SET", SETTINGS, JSON.stringify({
  enabled: true, live: true, generation: "g1", days: 30, sessionDays: 30, shareScratchpad: false, timezone: "UTC", passwordHash: hash, ...change })]);

async function visit(path = "/context", init: RequestInit = {}) {
  const r = await server.handle(new Request(HOST + path, { ...init, headers: { ...(jar && { cookie: jar }), ...(init.headers as object) } }));
  const set = r.headers.get("set-cookie");
  if (set) jar = set.split(";")[0];
  return { status: r.status, set, text: await r.text() };
}
async function signIn() {
  const r = await visit("/context/login", { method: "POST", body: new URLSearchParams({ password: PASSWORD }) });
  token = jar.split("=")[1];
  return r;
}
const owner = async (body: object) =>
  (await server.handle(new Request(`${HOST}/api/context-settings`, { method: "PUT", headers: { Authorization: `Bearer ${TOKEN}` }, body: JSON.stringify(body) }))).status;

beforeEach(async () => {
  vi.useFakeTimers({ now: START, toFake: ["Date"] });
  hash ??= await hashPassword(PASSWORD, { N: 1024, r: 8, p: 1 });
  server = fakeServer();
  server.set("2026-12-30", { text: "NOTE text", updatedAt: 1 });
  lines = [];
  jar = "";
  for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation((l) => void lines.push(l));
  configure();
});
afterEach(() => {
  // Whatever a test did, nothing secret may be in its logs.
  const all = lines.join("\n");
  for (const secret of [PASSWORD, TOKEN, hash, "NOTE", ...(token ? [token] : [])]) expect(all).not.toContain(secret);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a visit", () => {
  it("lets the session last the full time again, from now, in Redis and in the browser", async () => {
    const login = await signIn();
    expect(login.set).toContain("; Max-Age=2592000;");
    expect([stored().createdAt, stored().lastAccessedAt, stored().expiresAt, server.redis.ttl(key())]).toEqual([START, START, START + 30 * DAY, 30 * 86_400]);
    for (const day of [5, 20]) {
      at(day * DAY);
      const r = await visit();
      expect(r.status).toBe(200);
      expect(r.set).toBe(`__Secure-context_session=${token}; Path=/context; Max-Age=2592000; HttpOnly; SameSite=Lax; Secure`);
      expect(stored()).toEqual({ generation: "g1", createdAt: START, lastAccessedAt: START + day * DAY, expiresAt: START + (day + 30) * DAY });
      expect(server.redis.ttl(key())).toBe(30 * 86_400);
    }
    expect(named("renewed")).toMatchObject([
      { previousExpiresAt: "2027-01-29T09:00:00.000Z", expiresAt: "2027-02-03T09:00:00.000Z", timeoutDays: 30, ttlSeconds: 2592000 },
      { previousExpiresAt: "2027-02-03T09:00:00.000Z", expiresAt: "2027-02-18T09:00:00.000Z" }]);
  });
  it("every day keeps a reader signed in for more than a year", async () => {
    await signIn();
    for (let day = 1; day <= 400; day++) {
      at(day * DAY);
      const r = await visit("/context?format=json");
      expect([day, r.status, !!r.set, server.redis.ttl(key())]).toEqual([day, 200, true, 30 * 86_400]);
    }
    expect(stored().createdAt).toBe(START);
  });
  it.each([1, 7, 30, 90])("counts from the last one: %i days without any end it", async (days) => {
    configure({ sessionDays: days });
    await signIn();
    at(days * DAY - 1);
    expect((await visit()).status).toBe(200); // just in time
    at(2 * days * DAY - 2);
    expect((await visit()).status).toBe(200);
    at(3 * days * DAY - 2);
    const r = await visit();
    expect([r.status, r.set]).toEqual([401, null]);
    expect((await visit()).status).toBe(401);
  });
  it("renews at most once an hour", async () => {
    await signIn();
    const writes = () => server.redis.commands.filter(([c]) => c === "EVAL").length;
    const seen: [number, boolean, number][] = [];
    for (const t of [MIN, 59 * MIN, HOUR, HOUR + MIN, 2 * HOUR - 1, 2 * HOUR]) {
      at(t);
      const r = await visit();
      seen.push([r.status, !!r.set, writes()]);
    }
    expect(seen).toEqual([[200, false, 0], [200, false, 0], [200, true, 1], [200, false, 1], [200, false, 1], [200, true, 2]]);
  });
  it("only counts when something was read", async () => {
    await signIn();
    const before = stored();
    at(2 * DAY);
    const others: [string, RequestInit][] = [
      ["/context?days=0", {}], ["/context", { method: "HEAD" }], ["/context", { method: "PUT" }], ["/context/login", {}],
      ["/context", { headers: { "sec-purpose": "prefetch;prerender" } }], ["/context", { headers: { purpose: "prefetch" } }],
      ["/api/notes", {}], ["/api/context-settings", {}],
    ];
    for (const [path, init] of others) expect([path, (await visit(path, init)).set]).toEqual([path, null]);
    server.redis.failing = /HMGET/;
    expect((await visit()).status).toBe(503);
    server.redis.failing = null;
    expect(stored()).toEqual(before);
    // A wrong password doesn't either.
    await visit("/context/login", { method: "POST", body: new URLSearchParams({ password: "wrong" }) });
    expect(stored()).toEqual(before);
  });
  it("doesn't write anything but the session and the time of the last visit", async () => {
    await signIn();
    at(DAY);
    server.redis.commands.length = 0;
    await visit();
    expect(server.redis.commands.filter(([c]) => !/^(GET|HMGET|HGETALL|HGET)$/.test(c)).map(([c, k, , target]) => (c === "EVAL" ? [c, target] : [c, k]))).toEqual([
      ["SET", "context-last-access"], ["EVAL", key()]]);
  });
});

describe("ending sessions", () => {
  it.each([
    ["password_changed", { password: "another password" }],
    ["signed_out_all", { revoke: true }],
    ["access_disabled", { enabled: false }],
  ])("%s works at once, for good, and is the reason in the logs", async (reason, change) => {
    await signIn();
    at(DAY);
    await visit();
    expect(await owner(change)).toBe(200);
    if (reason === "access_disabled") {
      expect((await visit()).status).toBe(403);
      expect(events().at(-1)!.event).toBe("context.access.disabled");
      await owner({ enabled: true });
    }
    at(2 * DAY);
    const before = stored();
    expect(await visit()).toMatchObject({ status: 401, set: null });
    expect(stored()).toEqual(before);
    expect(named("revoked")).toMatchObject([{ reason, scope: "all" }]);
    expect(named("version_mismatch")).toMatchObject([{ lastRevocation: reason, lastRevocationAt: "2026-12-31T09:00:00.000Z" }]);
  });
  it("signing out ends that session", async () => {
    await signIn();
    const cookie = jar;
    expect((await visit("/context/logout", { method: "POST" })).set).toContain("Max-Age=0");
    jar = cookie;
    expect((await visit()).status).toBe(401);
    expect(named("signed_out")).toHaveLength(1);
  });
  /** Do something right before the visit renews, as if it came from elsewhere. */
  const during = async (what: () => void) => {
    server.redis.before = ([c]) => {
      if (c !== "EVAL") return;
      server.redis.before = null;
      what();
    };
    const r = await visit();
    expect(server.redis.before).toBeNull();
    return r;
  };
  it("isn't undone by a visit under way: signed out", async () => {
    await signIn();
    at(DAY);
    const k = key();
    const r = await during(() => server.redis.run(["DEL", k]));
    expect(r.set).toBeNull();
    expect(server.redis.get(k)).toBeNull();
    expect((await visit()).status).toBe(401);
    expect(named("renewal_skipped")).toHaveLength(1);
    expect(named("renewed")).toHaveLength(0);
  });
  it("isn't undone by a visit under way: everyone signed out", async () => {
    await signIn();
    at(DAY);
    await during(() => configure({ generation: "g2" }));
    expect(stored().generation).toBe("g1");
    expect((await visit()).status).toBe(401);
    expect((await visit()).status).toBe(401);
  });
  it("a slower visit doesn't shorten what a later one gave", async () => {
    await signIn();
    at(DAY);
    const newer = { generation: "g1", createdAt: START, lastAccessedAt: START + DAY + 5000, expiresAt: START + 31 * DAY + 5000 };
    const r = await during(() => server.redis.run(["SET", key(), JSON.stringify(newer), "EX", "2592005"]));
    expect([r.status, r.set]).toEqual([200, null]);
    expect(stored()).toEqual(newer);
  });
  it("isn't undone by other settings saved at the same moment", async () => {
    await signIn();
    server.redis.before = ([c]) => {
      if (c !== "EVAL") return;
      server.redis.before = null;
      configure({ generation: "g2" });
    };
    expect(await owner({ days: 7 })).toBe(200);
    expect(settings()).toMatchObject({ generation: "g2", days: 7 });
    expect((await visit()).status).toBe(401);
  });
});

describe("another timeout", () => {
  it("that is longer starts with the next visit, even within the hour", async () => {
    await signIn();
    at(MIN);
    await owner({ sessionDays: 90 });
    expect(server.redis.ttl(key())).toBe(30 * 86_400 - 60);
    expect((await visit()).set).toContain("Max-Age=7776000;");
    expect([stored().expiresAt, server.redis.ttl(key())]).toEqual([START + MIN + 90 * DAY, 90 * 86_400]);
  });
  it("that is shorter counts from the last visit", async () => {
    await signIn();
    at(10 * DAY);
    await visit();
    at(16 * DAY);
    await owner({ sessionDays: 7 });
    expect((await visit()).set).toContain("Max-Age=604800;");
    at(24 * DAY);
    expect((await visit()).status).toBe(401);
  });
  it("doesn't bring back what was over", async () => {
    await signIn();
    at(DAY);
    await owner({ sessionDays: 7 });
    at(9 * DAY); // over for a day, though nobody looked, and Redis still has it
    await owner({ sessionDays: 90 });
    expect(key()).toBeTruthy();
    expect((await visit()).status).toBe(401);
    expect(named("expired")).toHaveLength(1);
    expect(named("timeout_changed")).toHaveLength(2);
    await signIn();
    expect((await visit()).status).toBe(200);
  });
});

describe("sessions from before renewal existed", () => {
  const old = (createdAt: number, generation = "g1", raw?: string) => {
    token = "A".repeat(43);
    jar = `__Secure-context_session=${token}`;
    server.redis.run(["SET", `context-session:${createHash("sha256").update(token).digest("hex")}`, raw ?? JSON.stringify({ generation, createdAt }), "EX", String((createdAt + 30 * DAY - Date.now()) / 1000)]);
  };
  it("go on, and renew with the first visit", async () => {
    old(START - 5 * DAY);
    const r = await visit();
    expect([r.status, r.set?.includes(`${token}; Path=/context; Max-Age=2592000;`)]).toEqual([200, true]);
    expect(stored()).toEqual({ generation: "g1", createdAt: START - 5 * DAY, lastAccessedAt: START, expiresAt: START + 30 * DAY });
    at(29 * DAY);
    expect((await visit()).status).toBe(200);
  });
  it("stay over if they were", async () => {
    old(START - 5 * DAY, "g0");
    expect((await visit()).status).toBe(401);
    configure({ sessionDays: 1 });
    old(START - 5 * DAY);
    expect((await visit()).status).toBe(401);
    expect(events().map((e) => e.event)).toEqual(["context.session.version_mismatch", "context.session.expired"]);
  });
  it("need a new sign-in if the record can't be read", async () => {
    for (const raw of ["{broken", "null", '{"generation":"g1"}']) {
      old(START - DAY, "g1", raw);
      expect((await visit()).status).toBe(401);
    }
    expect(named("record_invalid")).toHaveLength(3);
  });
});

describe("telling failures apart", () => {
  it("no cookie, a broken one, and no session for it", async () => {
    await signIn();
    const cookie = jar;
    const answers = [];
    jar = "";
    answers.push(await visit());
    jar = "__Secure-context_session=nonsense";
    answers.push(await visit());
    jar = cookie;
    server.redis.run(["DEL", key()]);
    answers.push(await visit());
    expect(events().map((e) => e.event).slice(1)).toEqual(["context.session.cookie_missing", "context.session.cookie_invalid", "context.session.not_found"]);
    expect(named("not_found")[0].session).toBe(named("created")[0].session); // the same one can be followed
    // The reader sees no difference.
    expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
    expect(answers[0]).toMatchObject({ status: 401, set: null });
  });
  it.each([["the settings", /^GET context-settings/], ["the session", /^GET context-session/], ["the notes", /^HMGET/]])(
    "an outage while reading %s isn't the session's end", async (_, failing) => {
      await signIn();
      at(DAY);
      server.redis.failing = failing;
      const r = await visit();
      expect([r.status, r.set]).toEqual([503, null]);
      expect(r.text).not.toContain("NOTE");
      expect(events().slice(1)).toMatchObject([{ event: "context.session.redis_unavailable" }]);
      server.redis.failing = null;
      expect(await visit()).toMatchObject({ status: 200, set: expect.stringContaining(token) });
    });
  it("a failed renewal isn't announced to the browser, and is made up for", async () => {
    await signIn();
    const before = stored();
    at(DAY);
    server.redis.failing = /^EVAL/;
    const r = await visit();
    expect([r.status, r.set]).toEqual([200, null]);
    expect(stored()).toEqual(before);
    expect(named("renewal_failed")).toHaveLength(1);
    expect(named("renewed")).toHaveLength(0);
    server.redis.failing = null;
    expect((await visit()).set).toContain("Max-Age=2592000");
  });
});
