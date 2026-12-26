import { describe, expect, it } from "vitest";
import { extractBlocks, parseNote } from "../../src/blocks";
import { groupByDate, hiddenRanges, nestEntries, topicLabel, topicLabels, type TopicNode } from "../../src/topicSections";

const tagged = (md: string, tag: string, date = "2026-12-12") => extractBlocks(md, date).filter((b) => !b.tagOnly && b.tags.includes(tag));

describe("labels", () => {
  it("read like words", () => {
    expect(["companies", "useful-links", "blogs_read", "hiring-related", "ölfarben", "日本語", "2026", "-x-"].map(topicLabel)).toEqual(
      ["Companies", "Useful links", "Blogs read", "Hiring related", "Ölfarben", "日本語", "2026", "X"]);
  });
  it("keep different tags apart when they read the same", () => {
    expect([...topicLabels(["useful-links", "useful_links", "buy"])]).toEqual([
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
    const show = (n: TopicNode): unknown => [n.block?.text ?? `(${n.context})`, ...n.children.map(show)];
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
