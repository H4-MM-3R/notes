import { describe, expect, it } from "vitest";
import { extractBlocks } from "../../src/blocks";
import { buildExport, excerpt } from "../../src/export";
import { appendMarkdown } from "../../src/scratchpad/append";
import { addTask, setTaskMarker } from "../../src/taskMarkdown";
import { resolveTask } from "../../src/tasks";

const blocks = (md: string) => extractBlocks(md, "2026-12-25");
const tasks = (md: string) => blocks(md).filter((b) => b.checked !== null).map((b) => `${b.checked ? "x" : "_"} ${b.text}${b.tags.map((t) => ` ${t}`).join("")}`);

describe("recognising tasks", () => {
  it("knows every kind of list", () => {
    expect(tasks("- [ ] a\n- [x] b\n* [ ] c\n+ [X] d\n1. [ ] e\n\n> - [ ] f")).toEqual(["_ a", "x b", "_ c", "x d", "_ e", "_ f"]);
    expect(tasks("- [ ] a\n  - [x] b\n    1. [ ] c\n- [ ] `code` **b** [l](https://a.b)\n  more")).toEqual(["_ a", "x b", "_ c", "_ code b l\nmore"]);
  });
  it.each([
    "- a", "[ ] a", "- a [ ] b", "- [] a", "- [ ]a", "- [y] a", "- \\[ ] a", "- `[ ] a`", "```\n- [ ] a\n```", "    - [ ] a", "- ```\n  - [ ] a\n  ```", "a #todo", "- a #todo", "<div>\n- [ ] a\n</div>", "- [ ] ",
  ])("doesn't see one in %j", (md) => expect(tasks(md)).toEqual([]));
  it("takes tags from the line and the section, once", () => {
    expect(tasks("#learning\n\ntext\n\n- [ ] a\n- [x] b #project #Learning\n\n## h\n\n- [ ] c #todo")).toEqual(["_ a learning", "x b #project #Learning project learning", "_ c #todo todo learning"]);
    expect(tasks("- [ ] #groceries")).toEqual(["_ #groceries groceries"]);
  });
  it("counts notes and tasks of a topic, not the tag line", () => {
    const entries = blocks("#learning\n\nTCP regulates traffic.\n\n- [ ] Understand Cubic.\n\n- [x] Study DNS.").filter((b) => !b.tagOnly);
    expect(entries.map((b) => [b.text, b.checked, b.tags])).toEqual([["TCP regulates traffic.", null, ["learning"]], ["Understand Cubic.", false, ["learning"]], ["Study DNS.", true, ["learning"]]]);
  });
});

describe("changing a checkbox", () => {
  const nth = (md: string, n: number) => blocks(md).filter((b) => b.checked !== null)[n].index;

  it("changes one character", () => {
    const md = "intro\r\n\r\n*   [ ]   a  #x\r\n    * [X] b\r\n\r\n      para\r\n1) [ ] c\r\n\r\n> > - [ ] d\r\n";
    const flipped = [["[ ]   a", "[x]   a"], ["[X] b", "[ ] b"], ["[ ] c", "[x] c"], ["[ ] d", "[x] d"]];
    flipped.forEach(([from, to], n) => {
      const index = nth(md, n);
      const done = to.includes("[x]");
      expect(setTaskMarker(md, index, done)).toBe(md.replace(from, to));
      expect(setTaskMarker(setTaskMarker(md, index, done)!, index, !done)!.toLowerCase()).toBe(md.toLowerCase());
    });
  });
  it("tells identical and same-line tasks apart, and ignores brackets in the text", () => {
    const twins = "- [ ] Read.\n- [ ] Read.\n- [ ] Read.";
    expect(setTaskMarker(twins, nth(twins, 1), true)).toBe("- [ ] Read.\n- [x] Read.\n- [ ] Read.");
    const line = "- - [ ] a [ ] b";
    expect(setTaskMarker(line, nth(line, 0), true)).toBe("- - [x] a [ ] b");
  });
  it("leaves parents and children alone", () => {
    const md = "- [ ] p\n  - [ ] a\n  - [ ] b";
    expect(setTaskMarker(md, 0, true)).toBe("- [x] p\n  - [ ] a\n  - [ ] b");
    expect(setTaskMarker("- [ ] p\n  - [x] a\n  - [ ] b", 2, true)).toBe("- [ ] p\n  - [x] a\n  - [x] b");
  });
  it("does nothing if it's already so, and refuses what isn't a task", () => {
    expect(setTaskMarker("- [X] a", 0, true)).toBe("- [X] a");
    expect(setTaskMarker("- a", 0, true)).toBeNull();
    expect(setTaskMarker("- [ ] a", 7, true)).toBeNull();
  });
});

describe("finding a task again after the note changed", () => {
  const find = (before: string, n: number, after: string) => {
    const was = blocks(before);
    const index = resolveTask({ block: was.filter((b) => b.checked !== null)[n], blocks: was, version: 1 }, blocks(after), 2);
    return index === null ? null : blocks(after).find((b) => b.index === index)!.startOffset;
  };
  it("follows it to where it is now", () => {
    expect(find("- [ ] a", 0, "new text\n\n- [ ] other\n- [x] a")).toBe("new text\n\n- [ ] other\n".length);
    expect(find("- [ ] r\n- [ ] r", 1, "x\n\n- [ ] r\n- [ ] r")).toBe("x\n\n- [ ] r\n".length);
    expect(find("- [ ] A\n  - [ ] r\n- [ ] B\n  - [ ] r", 3, "- [ ] B\n  - [ ] r")).toBe("- [ ] B\n".length);
  });
  it("gives up rather than guess", () => {
    expect(find("- [ ] a", 0, "- [ ] a and more")).toBeNull();
    expect(find("- [ ] a", 0, "")).toBeNull();
    expect(find("- [ ] r\n- [ ] r", 1, "- [ ] r")).toBeNull();
    expect(find("- [ ] r", 0, "- [ ] r\n- [ ] r")).toBeNull();
  });
});

describe("adding a task", () => {
  it("goes to the end of the note, in its last list", () => {
    expect(addTask("", "Read. #x")).toBe("- [ ] Read. #x");
    expect(addTask("text\n", "a")).toBe("text\n\n- [ ] a");
    expect(addTask("- [x] a\n  - b\n", "c")).toBe("- [x] a\n  - b\n- [ ] c");
  });
  it("takes the text alone or as a task, on one line", () => {
    for (const t of ["a b", "- [ ] a b", "[ ] a b", "  * a\n b "]) expect(addTask("", t)).toBe("- [ ] a b");
  });
  it("doesn't pick up the tags of the section above, and the next one joins it", () => {
    const one = addTask("#work\n\n- [ ] mine", "a")!;
    expect(tasks(one)).toEqual(["_ mine work", "_ a"]);
    expect(addTask(one, "b")).toBe(`${one}\n- [ ] b`);
  });
  it("takes the tag of its list, once", () => {
    expect(addTask("Read about TCP.", "African Daisy", "buy")).toBe("Read about TCP.\n\n- [ ] African Daisy #buy");
    expect(addTask("", "Rose #Buy #garden", "buy")).toBe("- [ ] Rose #Buy #garden");
    expect(addTask("", "Git worktrees", "blogs-write")).toBe("- [ ] Git worktrees #blogs-write");
    expect(tasks(addTask("#work\n\nmine", "Rose", "buy")!)).toEqual(["_ Rose #buy buy"]);
    expect(tasks(addTask("", "open `code", "buy")!)).toEqual(["_ open `code #buy buy"]);
    for (const nothing of ["", "- [ ]", "  "]) expect(addTask("x", nothing, "buy")).toBeNull();
  });
  it("isn't swallowed by what is there", () => {
    expect(tasks(addTask("```\nopen", "a")!)).toEqual(["_ a"]);
    expect(tasks(addTask("- a\n\n  ```\n  open", "a")!)).toEqual(["_ a"]);
  });
  it("refuses what wouldn't be a task", () => {
    for (const t of ["", "  ", "- [ ] ", "<!--"]) expect([t, addTask("note", t) === null || tasks(addTask("note", t)!).length === 1]).toEqual([t, true]);
    expect(addTask("note", " ")).toBeNull();
  });
});

describe("elsewhere", () => {
  it("exports tasks as they are, with their parents", () => {
    const md = "- [ ] Implement a resolver. #project\n  - [x] Format.\n  - [ ] Queries. #dns\n- [x] other";
    const picked = blocks(md).find((b) => b.text.startsWith("Queries"))!;
    expect(excerpt(md, "d", new Set([picked.index]))).toBe("- [ ] Implement a resolver. #project\n  - [ ] Queries. #dns");
    expect(buildExport([{ date: "2026-12-25", markdown: md }], { from: "", to: "", newestFirst: true }).markdown).toContain(md);
  });
  it("keeps their state when they come from the scratchpad", () => {
    expect(tasks(appendMarkdown("note", "- [x] a #t\n- [ ] b"))).toEqual(["x a #t t", "_ b"]);
  });
});
