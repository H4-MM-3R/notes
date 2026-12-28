import { describe, expect, it } from "vitest";
import { extractBlocks, parseNote } from "../../src/blocks";
import { groupByDate, groupTasks, hiddenRanges, mergeOrder, nestEntries, tagLabel, tagLabels, UNTAGGED, type EntryNode } from "../../src/sections";

const tagged = (md: string, tag: string, date = "2026-12-12") => extractBlocks(md, date).filter((b) => !b.tagOnly && b.tags.includes(tag));

describe("labels", () => {
  it("read like words", () => {
    expect(["companies", "useful-links", "blogs_read", "hiring-related", "ölfarben", "日本語", "2026", "-x-"].map(tagLabel)).toEqual(
      ["Companies", "Useful links", "Blogs read", "Hiring related", "Ölfarben", "日本語", "2026", "X"]);
  });
  it("keep different tags apart when they read the same", () => {
    expect([...tagLabels(["useful-links", "useful_links", "buy"])]).toEqual([
      ["useful-links", "Useful links (useful-links)"], ["useful_links", "Useful links (useful_links)"], ["buy", "Buy"]]);
  });
});

describe("dates", () => {
  it("appear once each, keeping order and identical entries", () => {
    const entries = [...tagged("Another #c", "c", "2026-12-14"), ...tagged("#c\n\n- Ren AI\n- Bandr\n- Bandr", "c")];
    expect(groupByDate(entries).map((g) => [g.date, g.entries.map((b) => b.text)])).toEqual([
      ["2026-12-14", ["Another #c"]], ["2026-12-12", ["Ren AI", "Bandr", "Bandr"]]]);
  });
});

describe("nesting", () => {
  const outline = (md: string, tag: string) => {
    const show = (n: EntryNode): unknown => [n.block?.text ?? `(${n.context})`, ...n.children.map(show)];
    return nestEntries(tagged(md, tag), extractBlocks(md, "2026-12-12")).map(show);
  };
  it("puts children under their parent, without repeating it", () => {
    expect(outline("#c\n\n- Ren AI\n- Ninebark\n  - HNSW\n    - deep\n  - [x] task\n- Bandr", "c")).toEqual([
      ["Ren AI"], ["Ninebark", ["HNSW", ["deep"]], ["task"]], ["Bandr"]]);
  });
  it("names a parent from outside the topic once", () => {
    expect(outline("- List\n  - one #r\n  - no\n  - two #r\n- three #r", "r")).toEqual([["(List)", ["one #r"], ["two #r"]], ["three #r"]]);
    expect(outline("- a #r\n  - between\n    - b #r", "r")).toEqual([["a #r", ["(between)", ["b #r"]]]]);
  });
});

describe("nesting below headings", () => {
  const MD = "# Work\n\n#projects\n\n## Paper\n\nintro\n\n- [ ] commit\n- [x] read\n\n### Figures\n\n- [ ] draw\n  - [ ] axes\n\n## Empty\n\ntext only\n\n## App\n\n- list\n  - [ ] keymaps #ui\n\n#home\n\n## Garden\n\n- [ ] dig";
  const all = extractBlocks(MD, "2020-02-29");
  const show = (n: EntryNode): unknown => [n.block?.text ?? `${n.level ? "#".repeat(n.level) : ""}(${n.context})`, ...n.children.map(show)];
  const topic = (tag: string) => nestEntries(tagged(MD, tag, "2020-02-29"), all).map(show);
  const todos = (key: string) => nestEntries(
    groupTasks(all.filter((b) => b.checked !== null), () => all, ["projects", "ui", "home"]).open.find((l) => l.key === key)!.tasks, all).map(show);

  it("shows a topic with its headings, each once", () => {
    expect(topic("projects")).toEqual([["#(Work)",
      ["Paper", ["intro"], ["commit"], ["read"], ["Figures", ["draw", ["axes"]]]],
      ["Empty", ["text only"]],
      ["App", ["list", ["keymaps #ui"]]]]]);
    expect(topic("ui")).toEqual([["#(Work)", ["##(App)", ["(list)", ["keymaps #ui"]]]]]);
    expect(topic("home")).toEqual([["#(Work)", ["Garden", ["dig"]]]]);
  });
  it("shows tasks below their headings, without other text or empty headings", () => {
    expect(todos("projects")).toEqual([["#(Work)",
      ["##(Paper)", ["commit"], ["###(Figures)", ["draw", ["axes"]]]],
      ["##(App)", ["(list)", ["keymaps #ui"]]]]]);
    expect(todos("ui")).toEqual([["#(Work)", ["##(App)", ["(list)", ["keymaps #ui"]]]]]);
  });
  it("keeps headings without tags, and headings that read the same apart", () => {
    const md = "- [ ] first\n\n## Same #t\n\n- [ ] a\n\n## Same\n\n- - [ ] b";
    const blocks = extractBlocks(md, "d");
    expect(nestEntries(blocks.filter((b) => b.checked !== null), blocks).map(show)).toEqual([["first"], ["##(Same)", ["a"]], ["##(Same)", ["b"]]]);
  });
});

describe("hiding the topic's own tag", () => {
  const shown = (md: string, tag: string) => {
    const { blocks, tagRanges } = parseNote(md);
    let out = "";
    let at = 0;
    for (const r of hiddenRanges(blocks[0].text, tagRanges[0], tag)) {
      out += blocks[0].text.slice(at, r.start);
      at = r.end;
    }
    return out + blocks[0].text.slice(at);
  };
  it("removes only that tag, with its space", () => {
    expect(shown("- [ ] African Daisy #buy #gardening", "buy")).toBe("African Daisy #gardening");
    expect(shown("- [ ] African Daisy #buy #gardening", "gardening")).toBe("African Daisy #buy");
    expect(shown("#buy #Buy seeds #buy and #buying pots #buy.", "buy")).toBe("seeds and #buying pots.");
    expect(shown("#to\\_read a", "to_read")).toBe("a");
  });
  it("removes a line with nothing else, but never the whole entry", () => {
    expect(shown("#buy\nseeds", "buy")).toBe("seeds");
    expect(shown("a\n#buy\nb", "buy")).toBe("a\nb");
    expect(shown("a\n#buy", "buy")).toBe("a");
    expect(shown("- [ ] #buy", "buy")).toBe("#buy");
  });
  it("leaves what only looks like the tag", () => {
    expect(shown("`#buy` \\#buy https://a.b/#buy [#buy](https://a.b) x#buy #buy", "buy")).toBe("#buy #buy https://a.b/#buy #buy x#buy");
  });
});

describe("task lists", () => {
  const lists = (notes: Record<string, string>, order: string[]) => {
    const all = Object.fromEntries(Object.entries(notes).map(([d, md]) => [d, extractBlocks(md, d)]));
    const tasks = Object.values(all).flat().filter((b) => b.checked !== null);
    const { open, done } = groupTasks(tasks, (d) => all[d], order);
    const show = (l: typeof open) => l.map(({ key, tasks }) => [key, ...tasks.map((t) => t.text)]);
    return { open: show(open), done: show(done), raw: open };
  };
  it("come from the tags, in the order of the topics, with the untagged first", () => {
    expect(lists({
      "2026-12-26": "- [ ] African Daisy #buy\n- [ ] Renew licence\n- [ ] Cubic #learning\n- [ ] real #general",
      "2020-01-01": "#buy\n\n- [ ] Hydrangea\n- [x] done",
    }, ["learning", "buy", "general"])).toMatchObject({
      open: [[UNTAGGED, "Renew licence"], ["learning", "Cubic #learning"], ["buy", "African Daisy #buy", "Hydrangea"], ["general", "real #general"]],
      done: [["buy", "done"]],
    });
  });
  it("show a task under each tag, but once when it is done", () => {
    const { open, raw } = lists({ "2026-12-26": "- [ ] DNS #project #learning" }, ["learning", "project"]);
    expect(open.map(([key]) => key)).toEqual(["learning", "project"]);
    expect(raw[0].tasks[0]).toBe(raw[1].tasks[0]);
    expect(lists({ "2026-12-26": "- [x] DNS #project #learning" }, ["learning", "project"])).toMatchObject({ open: [], done: [["learning", "DNS #project #learning"]] });
  });
  it("keep untagged steps with their task", () => {
    expect(lists({ "2026-12-26": "- [ ] DNS #a #b\n  - [ ] step\n    - [ ] deeper\n  - [ ] own #c\n- plain #b\n  - [x] sub" }, ["a", "b", "c"])).toMatchObject({
      open: [["a", "DNS #a #b", "step", "deeper"], ["b", "DNS #a #b", "step", "deeper"], ["c", "own #c"]], done: [["b", "sub"]],
    });
  });
  it("don't move when others appear", () => {
    expect(mergeOrder(["b", "a"], ["a", "new", "b", "last"])).toEqual(["b", "a", "new", "last"]);
    expect(mergeOrder([], ["a", "b"])).toEqual(["a", "b"]);
    expect(mergeOrder(["b"], ["a", "b"])).toEqual(["a", "b"]);
  });
});
