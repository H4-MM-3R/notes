import { MarkdownManager } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import { beforeEach, describe, expect, it } from "vitest";
import { extractBlocks } from "../../src/blocks";
import { appendMarkdown, parseTags, withTags } from "../../src/scratchpad/append";
import { looksLikeMarkdown, pastedContent } from "../../src/scratchpad/paste";
import { finishTransfer, transfer } from "../../src/scratchpad/promotion";
import { clearedTexts, forgetCleared, keepCleared } from "../../src/scratchpad/snapshots";
import { allEntries, getConflicts, getEntry, saveNote, SCRATCHPAD, setEntry } from "../../src/storage";
import { push, setToken, sync } from "../../src/sync";
import { fakeServer, MemoryStorage, TOKEN } from "../fakes";

const tagsOf = (md: string) => extractBlocks(md, "d").filter((b) => !b.tagOnly).map((b) => [b.text, ...b.tags].join(" | "));

describe("appending", () => {
  it("adds a paragraph after what is there", () => {
    expect(appendMarkdown("Research. #learning\n\n\n", "\n\nBuild. #project\n")).toBe("Research. #learning\n\nBuild. #project");
    expect(appendMarkdown("", "\n  indented")).toBe("  indented");
  });
  it("doesn't let the addition inherit the tags of the section above", () => {
    const md = appendMarkdown("#work\n\nmine", "new");
    expect(tagsOf(md)).toEqual(["mine | work", "new"]);
    expect(md).toBe("#work\n\nmine\n\n---\n\nnew");
    expect(appendMarkdown("#work\n\nmine", "#other\n\nnew")).not.toContain("---");
    // Headings don't end a section.
    expect(tagsOf(appendMarkdown("#work\n\nmine", "# Heading\n\nnew"))).toEqual(["mine | work", "Heading", "new"]);
    expect(tagsOf(appendMarkdown("#work\n\nmine\n\n## done", "new"))).toEqual(["mine | work", "done | work", "new"]);
    expect(tagsOf(appendMarkdown("#work\n\nmine", "- #x\n  - a\n- b"))).toEqual(["mine | work", "a | x", "b"]);
  });
  it("keeps lists apart", () => {
    const types = (md: string) => extractBlocks(md, "d").map((b) => [b.type, b.parent]);
    expect(appendMarkdown("- a", "- b")).toBe("- a\n\n---\n\n- b");
    expect(types(appendMarkdown("- a", "    code"))).toEqual([["item", null], ["code", null]]);
    expect(appendMarkdown("- a", "text")).toBe("- a\n\ntext");
  });
  it("isn't swallowed by an unclosed code fence", () => {
    expect(appendMarkdown("```js\nlet a", "text")).toBe("```js\nlet a\n```\n\ntext");
    expect(appendMarkdown("```js\nlet a\n```", "text")).toBe("```js\nlet a\n```\n\ntext");
    expect(appendMarkdown("~~~~\n~~~", "text")).toBe("~~~~\n~~~\n~~~~\n\ntext");
  });
});

describe("tagging", () => {
  it("reads tags as typed", () => {
    expect(parseTags(" #Learning, web-dev  learning ")).toEqual(["learning", "web-dev"]);
    expect(parseTags("")).toEqual([]);
    expect(parseTags("a/b")).toBeNull();
  });
  it("puts them inline on one paragraph, without repeating", () => {
    expect(withTags("Build it. #project", ["project", "dns"])).toBe("Build it. #project #dns");
    expect(withTags("Build it. #project", ["project"])).toBe("Build it. #project");
    expect(withTags("## Title", ["x"])).toBe("## Title #x");
  });
  it("covers every block of longer text, across headings, without touching code", () => {
    const md = "one\n\n## Two\n\n```\n# not a heading\n```\n\n- three";
    const tagged = withTags(md, ["x"]);
    expect(tagged).toBe("#x\n\none\n\n## Two\n\n```\n# not a heading\n```\n\n- three");
    expect(tagsOf(tagged)).toEqual(["one | x", "Two | x", "# not a heading | x", "three | x"]);
    expect(withTags("```\ncode\n```", ["x"])).toBe("#x\n\n```\ncode\n```");
    expect(withTags(tagged, ["x"])).toBe(tagged);
    expect(withTags("# T\n\none\n\n## S\n\ntwo", ["x"])).toBe("# T\n\n#x\n\none\n\n## S\n\ntwo");
    expect(withTags("one\n\n---\n\n## S\n\n- two\n- three", ["x"])).toBe("#x\n\none\n\n---\n\n## S\n\n#x\n\n- two\n- three");
    expect(withTags("# A\n\n# B", ["x"])).toBe("#x\n\n# A\n\n# B");
    expect(withTags("one\n\n#own\n\ntwo\n\n## S\n\nthree", ["x"])).toBe("#x\n\none\n\n#own\n\ntwo\n\n## S\n\nthree");
  });
});

describe("pasting", () => {
  const manager = new MarkdownManager({ extensions: [StarterKit] });
  const saved = (text: string, plain = false) => manager.serialize({ type: "doc", content: pastedContent(text, manager, plain) });
  const code = (text: string) => `\`\`\`\n${text}\n\`\`\``;

  it("takes markdown as markdown", () => {
    const md = "## Title\n\nSome **bold** text\n\n- a\n  - b\n\n```ts\nif (x) {\n  y();\n}\n```";
    expect(saved(md)).toBe(md);
  });
  it("keeps lines and blank lines of plain text", () => {
    expect(saved("one\ntwo\n\nthree")).toBe("one\ntwo\n\nthree");
    expect(manager.parse(saved("a\n\n\nb")).content).toHaveLength(3);
    expect(saved("देवनागरी 😀\r\nzwei")).toBe("देवनागरी 😀\nzwei");
  });
  it.each([
    ["python", "def f(x):\n    if x:\n        return 1\n    return 2"],
    ["tabs", "a:\n\tb"],
    ["a shell script", "# install\napt update\n# done"],
    ["a diff", "@@ -1 +1 @@\n- old\n+ new"],
    ["a table", "| a | b |\n|---|---|\n| 1 | 2 |"],
  ])("keeps %s exactly, in a code block", (_, text) => expect(saved(text)).toBe(code(text)));
  it("as plain text never formats", () => {
    expect(saved("**not bold** [x](https://a.b)", true) /* only the address becomes a link */).toBe("\\*\\*not bold\\*\\* \\[x\\]([https://a.b](https://a.b))");
    expect(saved("- one\n- two", true)).toBe(code("- one\n- two"));
    expect(saved("a:\n    b", true)).toBe("a:\n    b");
  });
  it("tells markdown from code", () => {
    expect(looksLikeMarkdown("- a\n  - b")).toBe(true);
    expect(looksLikeMarkdown("just text")).toBe(false);
    expect(looksLikeMarkdown("for x in y:\n  print(`x`)")).toBe(false);
  });
});

describe("with storage", () => {
  const D = "2026-12-20";
  let store: MemoryStorage;
  const use = (s: MemoryStorage) => void Object.assign(globalThis, { localStorage: (store = s) });
  const write = (text: string) => saveNote(SCRATCHPAD, text, getEntry(SCRATCHPAD)?.updatedAt ?? null);
  const pad = () => getEntry(SCRATCHPAD)?.text;
  const move = (text: string, remaining: string) => transfer(D, text, { text: remaining, basedOn: getEntry(SCRATCHPAD)!.updatedAt });
  const KEY = "notes-scratchpad-transfer";

  beforeEach(() => use(new MemoryStorage()));

  it("starts empty and stores nothing for nothing", () => {
    expect(write(" \n")).toMatchObject({ ok: true, changed: false });
    expect(getEntry(SCRATCHPAD)).toBeNull();
  });
  it("is not a note", () => {
    write("secret #tag");
    expect(allEntries()).toEqual({});
  });

  describe("transfer", () => {
    beforeEach(() => {
      setEntry(D, { text: "existing", updatedAt: 5 });
      write("one\n\ntwo");
    });

    it("moves, copies, and creates a missing note", () => {
      expect(move("one", "two")).toBe("done");
      expect([getEntry(D)!.text, pad()]).toEqual(["existing\n\none", "two"]);
      expect(transfer("2026-12-21", "two")).toBe("done");
      expect([getEntry("2026-12-21")!.text, pad()]).toEqual(["two", "two"]);
      expect(store.getItem(KEY)).toBeNull();
    });
    it("allows the same text twice on purpose", () => {
      transfer(D, "one");
      transfer(D, "one");
      expect(getEntry(D)!.text).toBe("existing\n\none\n\none");
    });
    it("changes nothing when the note can't be saved", () => {
      store.refuse = /^notes:/;
      expect(move("one", "two")).toBe("failed");
      expect([getEntry(D)!.text, pad()]).toEqual(["existing", "one\n\ntwo"]);
      store.refuse = null;
      expect(finishTransfer()).toBeNull(); // and doesn't happen later by surprise
    });
    it("changes nothing when the plan can't be saved", () => {
      store.full = true;
      expect(move("one", "two")).toBe("failed");
    });
    it("finishes later without appending again when the scratchpad can't be saved", () => {
      store.refuse = /^notes-scratchpad$/;
      expect(move("one", "two")).toBe("unfinished");
      expect([getEntry(D)!.text, pad()]).toEqual(["existing\n\none", "one\n\ntwo"]);
      expect(transfer(D, "more")).toBe("failed"); // one at a time
      store.refuse = null;
      expect(finishTransfer()).toEqual({ date: D, outcome: "done" });
      expect([getEntry(D)!.text, pad()]).toEqual(["existing\n\none", "two"]);
      expect(finishTransfer()).toBeNull();
    });
    it("keeps the original if the scratchpad changed", () => {
      const basedOn = getEntry(SCRATCHPAD)!.updatedAt;
      write("one\n\ntwo\n\nthree");
      expect(transfer(D, "one", { text: "two", basedOn })).toBe("kept");
      expect(pad()).toBe("one\n\ntwo\n\nthree");
    });

    /** Run a move whose page dies after n writes: nothing later reaches the disk. */
    const crashAfter = (n: number) => {
      const real = store.setItem.bind(store);
      const patch = (key: string, value: unknown) => Object.defineProperty(store, key, { value, configurable: true });
      patch("setItem", (k: string, v: string) => { if (n-- > 0) real(k, v); });
      patch("removeItem", () => {});
      move("one", "two");
      for (const key of ["setItem", "removeItem"]) delete (store as unknown as Record<string, unknown>)[key];
    };
    it.each([[1], [2], [3], [4]])("survives a crash after write %i", (n) => {
      crashAfter(n);
      expect(finishTransfer()?.outcome).toBe("done");
      expect([getEntry(D)!.text, pad()]).toEqual(["existing\n\none", "two"]);
      expect(finishTransfer()).toBeNull();
    });
    it("doesn't guess when the note changed after a crash", () => {
      crashAfter(1);
      setEntry(D, { text: "edited elsewhere", updatedAt: 99 });
      expect(finishTransfer()?.outcome).toBe("unclear");
      expect([getEntry(D)!.text, pad()]).toEqual(["edited elsewhere", "one\n\ntwo"]);
    });
  });

  it("keeps the last cleared texts", () => {
    for (const t of ["1", "2", "3", "4", "5", "6"]) expect(keepCleared(t)).toBe(true);
    expect(clearedTexts()).toEqual(["2", "3", "4", "5", "6"]);
    forgetCleared();
    expect(clearedTexts().at(-1)).toBe("5");
    forgetCleared(true);
    expect(clearedTexts()).toEqual([]);
    store.full = true;
    expect(keepCleared("x")).toBe(false);
  });

  describe("sync", () => {
    let server: ReturnType<typeof fakeServer>;
    beforeEach(() => {
      server = fakeServer();
      globalThis.fetch = ((path: string, init: RequestInit) => server.handle(new Request(`http://app.test${path}`, init))) as typeof fetch;
      setToken(TOKEN);
    });
    const newDevice = () => {
      use(new MemoryStorage());
      setToken(TOKEN);
      return store;
    };

    it("reaches another device, separate from the notes", async () => {
      write("hello");
      expect(await push([SCRATCHPAD])).toMatchObject({ state: "synced", stale: false });
      expect(server.dates()).toEqual([]);
      newDevice();
      expect((await sync()).changed).toEqual([SCRATCHPAD]);
      expect(pad()).toBe("hello");
    });
    it("keeps both versions of concurrent edits", async () => {
      const a = store;
      write("base");
      await sync();
      const b = newDevice();
      await sync();
      use(a);
      write("from A");
      await sync();
      await new Promise((r) => setTimeout(r, 3));
      use(b);
      write("from B");
      expect(await push([SCRATCHPAD])).toMatchObject({ stale: true });
      await sync();
      expect(server.scratchpad()!.text).toBe("from B");
      expect(getConflicts(SCRATCHPAD).map((c) => c.text)).toEqual(["from A"]);
      expect(getConflicts()).toEqual([]);
    });
  });
});
