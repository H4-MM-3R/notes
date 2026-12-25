import { beforeEach, describe, expect, it } from "vitest";
import { getConflicts, getEntry, saveNote, setEntry, type Entry } from "../../src/storage";
import { push, setToken, sync } from "../../src/sync";
import { fakeServer, MemoryStorage, TOKEN } from "../fakes";

const D = "2026-12-20";
let server: ReturnType<typeof fakeServer>;
let store: MemoryStorage;
let online = true;

const newDevice = () => {
  store = new MemoryStorage();
  use(store);
  setToken(TOKEN);
  return store;
};
const use = (s: MemoryStorage) => void Object.assign(globalThis, { localStorage: (store = s) });
const edit = (text: string, date = D) => saveNote(date, text, getEntry(date)?.updatedAt ?? null);

beforeEach(() => {
  server = fakeServer();
  online = true;
  globalThis.fetch = (async (path: string, init: RequestInit) => {
    if (!online) throw new TypeError("Failed to fetch");
    return server.handle(new Request(`http://app.test${path}`, init));
  }) as typeof fetch;
  newDevice();
});

describe("saving", () => {
  it("never stores an empty note", () => {
    for (const t of ["", "  \n", "- ", "#"]) expect(edit(t)).toMatchObject({ ok: true, changed: false });
    expect(getEntry(D)).toBeNull();
  });
  it("turns a cleared note into a tombstone, once", () => {
    edit("a");
    expect(edit("- ")).toMatchObject({ changed: true });
    expect(getEntry(D)!.text).toBe("");
    expect(edit("  ")).toMatchObject({ changed: false });
  });
  it("is always newer than the version it replaces", () => {
    const future = Date.now() + 1e9;
    setEntry(D, { text: "from a fast clock", updatedAt: future });
    edit("mine");
    expect(getEntry(D)!.updatedAt).toBe(future + 1);
  });
  it("reports failure and leaves the old note alone when storage is full", () => {
    edit("a");
    store.full = true;
    expect(edit("b")).toEqual({ ok: false });
    expect(getEntry(D)!.text).toBe("a");
  });
  it("keeps the text it overwrites if that isn't the version being edited", () => {
    edit("first");
    const base = getEntry(D)!.updatedAt;
    setEntry(D, { text: "from another tab", updatedAt: base + 5 });
    saveNote(D, "first, edited", base);
    expect(getEntry(D)!.text).toBe("first, edited");
    expect(getConflicts().map((c) => c.text)).toEqual(["from another tab"]);
  });
});

describe("sync", () => {
  it("pushes, and pulls on another device", async () => {
    edit("hello");
    expect(await push([D])).toMatchObject({ state: "synced", stale: false });
    expect(server.log).toEqual(["PUT"]); // no full download after a save
    newDevice();
    expect((await sync()).changed).toEqual([D]);
    expect(getEntry(D)!.text).toBe("hello");
  });
  it("creates, edits and deletes offline, then catches up", async () => {
    edit("old", "2026-01-01");
    edit("gone soon", "2026-01-02");
    await sync();
    online = false;
    edit("new");
    edit("old, edited", "2026-01-01");
    edit("", "2026-01-02");
    expect((await sync()).state).toBe("offline");
    online = true;
    expect((await sync()).state).toBe("synced");
    expect([D, "2026-01-01", "2026-01-02"].map((d) => server.get(d)!.text)).toEqual(["new", "old, edited", ""]);
  });
  it("does not bring back a deleted note", async () => {
    const a = store;
    edit("x");
    await sync();
    const b = newDevice();
    await sync();
    use(a);
    edit("");
    await sync();
    use(b);
    await sync();
    await sync();
    expect(getEntry(D)!.text).toBe("");
    expect(server.get(D)!.text).toBe("");
  });

  async function diverge(first: string, second: string) {
    const a = store;
    edit("base");
    await sync();
    const b = newDevice();
    await sync();
    use(a);
    edit(first);
    await new Promise((r) => setTimeout(r, 3));
    use(b);
    edit(second);
    return { a, b };
  }
  it("keeps the older version when two devices edit the same day", async () => {
    const { a, b } = await diverge("from A", "from B");
    use(a);
    await push([D]);
    use(b);
    expect(await push([D])).toMatchObject({ stale: true }); // refused: B hasn't seen A's version
    expect(server.get(D)!.text).toBe("from A");
    await sync();
    expect(server.get(D)!.text).toBe("from B");
    expect(getConflicts().map((c) => c.text)).toEqual(["from A"]);
    use(a);
    await sync();
    expect(getEntry(D)!.text).toBe("from B");
    expect(getConflicts()).toEqual([]); // A had nothing unsynced to lose
  });
  it("keeps the local version when the remote one wins", async () => {
    const { a, b } = await diverge("from A", "from B");
    use(b);
    await sync();
    use(a);
    await sync();
    expect(getEntry(D)!.text).toBe("from B");
    expect(getConflicts().map((c) => c.text)).toEqual(["from A"]);
  });
  it("notices different edits that got the same version number", async () => {
    setEntry(D, { text: "mine", updatedAt: 9 });
    server.set(D, { text: "theirs", updatedAt: 9 });
    await sync();
    expect([getEntry(D), server.get(D)]).toMatchObject([{ text: "mine", updatedAt: 10 }, { text: "mine", updatedAt: 10 }]);
    expect(getConflicts().map((c) => c.text)).toEqual(["theirs"]);
  });
  it("keeps an edit that loses to a deletion", async () => {
    const { a, b } = await diverge("important", "");
    use(b);
    await sync();
    use(a);
    await sync();
    expect(getEntry(D)!.text).toBe("");
    expect(getConflicts().map((c) => c.text)).toEqual(["important"]);
  });
  it("does not report a conflict when the winner contains the loser", async () => {
    const { a, b } = await diverge("base plus", "base plus more");
    use(a);
    await sync();
    use(b);
    await sync();
    expect(getConflicts()).toEqual([]);
  });
  it("leaves both versions alone if the loser can't be kept", async () => {
    const { a, b } = await diverge("from A", "from B");
    use(b);
    await sync();
    use(a);
    store.full = true;
    expect((await sync()).state).toBe("failed");
    expect(getEntry(D)!.text).toBe("from A");
  });
  it("loads data written by the previous version of the app", async () => {
    const old: Entry = { text: "x", updatedAt: 5 };
    setEntry(D, old);
    server.set(D, old);
    server.set("2026-12-21", { text: "remote", updatedAt: 6 });
    expect(await sync()).toMatchObject({ state: "synced", changed: ["2026-12-21"] });
    expect(getConflicts()).toEqual([]);
  });
  it("needs the right token", async () => {
    setToken("wrong");
    expect((await sync()).state).toBe("locked");
  });
  it("still accepts writes from clients that don't send a base", async () => {
    const put = (body: object) =>
      server.handle(new Request("http://app.test/api/notes", { method: "PUT", headers: { Authorization: `Bearer ${TOKEN}` }, body: JSON.stringify(body) }));
    await put({ date: D, text: "1", updatedAt: 1 });
    await put({ date: D, text: "2", updatedAt: 2 });
    expect(server.get(D)!.text).toBe("2");
  });
});
