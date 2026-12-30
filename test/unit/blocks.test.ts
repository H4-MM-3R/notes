import { describe, expect, it } from "vitest";
import { extractBlocks, headingsOf, isEmptyMarkdown, parseNote } from "../../src/blocks";
import { survivesRichEditor } from "../../src/editor";
import { buildExport, excerpt } from "../../src/export";
import { findHits, matches, NO_FILTER, parseQuery } from "../../src/search";

const tags = (md: string) => extractBlocks(md, "2026-12-25").map((b) => b.tags);
const allTags = (md: string) => tags(md).flat();

describe("empty markdown", () => {
  it.each(["", "  \n\t\n", "- ", "-\n-\n", "#", "> ", "&nbsp;", "\u00a0", "```\n```", "1. ", "---", "- [ ] ", "****"])(
    "%j is empty", (md) => expect(isEmptyMarkdown(md)).toBe(true));
  it.each(["a", "- a", "42", "!", "😀", "```\nx\n```", "![](http://x.y/z.png)", "https://a.b", "# h", "<!-- x -->", "नोट"])(
    "%j has content", (md) => expect(isEmptyMarkdown(md)).toBe(false));
});

describe("tags", () => {
  it("belong to their own block", () => {
    expect(tags("intro #a\n\n- one #b #c\n- two\n  - nested #d\n\n> quote #e")).toEqual([["a"], ["b", "c"], [], ["d"], ["e"]]);
  });
  it("are lowercased, deduplicated and allow - _ digits and other scripts", () => {
    expect(allTags("#Learning #learning #web-dev #to_read #2026 #日本語 (#paren), #end.")).toEqual(
      ["learning", "web-dev", "to_read", "2026", "日本語", "paren", "end"]);
  });
  it("survive the editor's underscore escaping", () => {
    expect(allTags("#some\\_long\\_tag")).toEqual(["some_long_tag"]);
  });
  it.each([
    ["heading", "# Heading\n\n## Two"],
    ["fenced code", "```\n#no\n```"],
    ["indented code", "    #no"],
    ["inline code", "`#no` and `a #no`"],
    ["url fragment", "https://a.b/c#no and www.a.b/#no"],
    ["bare url", "a.b/#no a.b#no"],
    ["link", "[text #no](https://a.b/#no) <https://a.b/#no>"],
    ["reference", "[r]\n\n[r]: https://a.b/#no"],
    ["escaped", "\\#no"],
    ["escaped in the rich editor", "\\\\#no"],
    ["mid-word", "a#no C#"],
    ["entity", "&#35;&amp;#no"],
    ["image", "![#no](http://a.b/#no)"],
  ])("are not taken from: %s", (_, md) => expect(allTags(md)).toEqual([]));
  it("work inside headings and formatting", () => {
    expect(allTags("# Plan #project")).toEqual(["project"]);
    expect(allTags("**#bold** and _#it_")).toEqual(["bold", "it"]);
  });
});

describe("tag sections", () => {
  /** Content blocks with their tags, as Topics sees them. */
  const content = (md: string) =>
    extractBlocks(md, "d").filter((b) => !b.tagOnly && b.tags.length).map((b) => [b.text, ...b.tags].join(" | "));

  it("a line of its own covers the blocks below it", () => {
    expect(content("#learning\n\nUnderstand TCP Cubic.\n\nResearch congestion avoidance.")).toEqual([
      "Understand TCP Cubic. | learning", "Research congestion avoidance. | learning"]);
    expect(content("#learning #networking\n\nUnderstand DNS.")).toEqual(["Understand DNS. | learning | networking"]);
  });
  it("ends at the next tag line, not at a heading", () => {
    expect(content("before\n\n#project\n\nBuild it.\n\n#learning\n\nTCP.\n\n## General\n\nUnrelated.")).toEqual([
      "Build it. | project", "TCP. | learning", "General | learning", "Unrelated. | learning"]);
    expect(content("#a\n\n# Title #b\n\nplain")).toEqual(["Title #b | b | a", "plain | a"]);
    expect(content("#a\n\n# One\n\n### Deep\n\nx\n\n## Two\n\n- [ ] y #c\n\n#b\n\nz\n\n# Three\n\n- p\n  - q")).toEqual([
      "One | a", "Deep | a", "x | a", "Two | a", "y #c | c | a", "z | b", "Three | b", "p | b", "q | b"]);
  });
  it("ends at a rule, which the app writes to keep text apart", () => {
    expect(content("#a\n\n## One\n\nx\n\n---\n\ny\n\n## Two\n\nz")).toEqual(["One | a", "x | a"]);
  });
  it("isn't started by a heading, whatever it says", () => {
    expect(content("# projects\n\nx\n\n# #projects\n\ny")).toEqual([]);
    expect(content("#a\n\n# #b\n\ny")).toEqual(["y | a"]);
  });
  it("combines with inline tags without duplicates", () => {
    const [, block] = extractBlocks("#learning #Learning\n\nTCP. #networking #learning", "d");
    expect(block).toMatchObject({ inlineTags: ["networking", "learning"], inheritedTags: ["learning"], tags: ["networking", "learning"], section: 0 });
  });
  it("covers lists, quotes and code, but takes no tags from code", () => {
    expect(content("#x\n\n- one\n  - two\n\n> three\n\n```\n#no\n```")).toEqual(["one | x", "two | x", "three | x", "#no | x"]);
  });
  it("inside a list, a tag item covers only what is nested in it", () => {
    expect(content("- #x\n  - one\n- two")).toEqual(["one | x"]);
  });
  it("needs a line of nothing but tags", () => {
    expect(content("#x is text\n\nbelow")).toEqual(["#x is text | x"]);
    expect(content("#x\nsame paragraph\n\nbelow")).toEqual(["#x\nsame paragraph | x"]);
    expect(content("`#x`\n\nbelow")).toEqual([]);
    expect(content("\\#x\n\nbelow")).toEqual([]);
    expect(content("# Learning\n\nbelow")).toEqual([]);
  });
  it("is not content itself", () => {
    expect(content("#hello")).toEqual([]);
    expect(content("#hello\n\n&nbsp;\n\n")).toEqual([]);
    expect(isEmptyMarkdown("#hello")).toBe(false); // still a note
    const [label] = extractBlocks("#hello", "d");
    expect(matches(label, { ...NO_FILTER, tags: ["hello"] })).toBe(false);
    expect(matches(label, { ...NO_FILTER, terms: ["hello"] })).toBe(true);
  });
});

describe("headings above a block", () => {
  const outline = (md: string) => {
    const { blocks } = parseNote(md);
    return blocks.filter((b) => b.level === null && !b.tagOnly && b.text).map((b) => [...headingsOf(b, blocks).map((x) => x.text), b.text].join(" > "));
  };
  it("follow the levels, also skipped ones, and both ways to write them", () => {
    expect(outline("a\n\n# A\n\nb\n\n### C\n\nc\n\n## B\n\nd\n\nE\n===\n\ne\n\nF\n---\n\nf")).toEqual([
      "a", "A > b", "A > C > c", "A > B > d", "E > e", "E > F > f"]);
  });
  it("end at a rule, but not at a tag line", () => {
    expect(outline("## A\n\n#x\n\na\n\n#y\n\nb\n\n---\n\nc")).toEqual(["A > a", "A > b", "c"]);
    expect(outline("# A\n\n## B\n\na\n\n---\n\nb\n\n### C\n\nc")).toEqual(["A > B > a", "b", "C > c"]);
    expect(outline("# A\n\n> q\n>\n> ---\n>\n> r\n\nb")).toEqual(["A > q", "A > r", "A > b"]);
  });
  it("reach into lists and quotes, but not out of them", () => {
    expect(outline("# A\n\n- a\n  - b\n\n> ## Q\n> q\n\nc")).toEqual(["A > a", "A > b", "A > Q > q", "A > c"]);
  });
  it("end at an empty one, which isn't one itself", () => {
    expect(outline("# A\n\n## B\n\n##\n\na")).toEqual(["A > a"]);
  });
});

describe("blocks", () => {
  const source = (md: string) => extractBlocks(md, "d").map((b) => md.slice(b.startOffset, b.endOffset));

  it("point at the original source lines", () => {
    const md = "# T\n\npara\nmore\n\n- a\n  cont\n\n  second\n  - b\n    - c\n- d\n\n> q\n> - e\n\n```js\nx\n```\n";
    expect(source(md)).toEqual([
      "# T", "para\nmore", "- a\n  cont\n\n  second", "  - b", "    - c", "- d", "> q", "> - e", "```js\nx\n```",
    ]);
  });
  it("keep nesting", () => {
    const blocks = extractBlocks("- a\n  - b\n    - c\n- d", "d");
    expect(blocks.map((b) => b.parent)).toEqual([null, 0, 1, null]);
  });
  it("handle CRLF", () => {
    expect(source("a\r\n\r\n- b\r\n- c")).toEqual(["a\r", "- b\r", "- c"]);
  });
  it("decode what the editor escapes", () => {
    expect(extractBlocks("a &lt; b &amp; c\\*", "d")[0].text).toBe("a < b & c*");
  });
});

describe("search", () => {
  const [dns, cache] = extractBlocks("- Build a DNS resolver. #project\n- [Paper](https://dynamo.dev/x) on caching. #read", "2026-12-19");
  const found = (q: string, extra = {}) =>
    [dns, cache].filter((b) => matches(b, { ...NO_FILTER, ...parseQuery(q), ...extra })).length;

  it("matches all terms, any case, partial words, phrases and link targets", () => {
    expect(found("dns")).toBe(1);
    expect(found("RESOLV build")).toBe(1);
    expect(found("dns caching")).toBe(0);
    expect(found('"a dns"')).toBe(1);
    expect(found('"dns a"')).toBe(0);
    expect(found("dynamo.dev")).toBe(1);
    expect(found("")).toBe(2);
  });
  it("filters by tag and date", () => {
    expect(found("#proj")).toBe(1);
    expect(found("", { tags: ["project", "read"] })).toBe(2);
    expect(found("", { tags: ["project", "read"], tagMode: "all" })).toBe(0);
    expect(found("", { from: "2026-12-19", to: "2026-12-19" })).toBe(2);
    expect(found("", { from: "2026-12-20" })).toBe(0);
    expect(found("", { to: "2026-12-18" })).toBe(0);
  });
  it("finds hit positions and treats regex characters literally", () => {
    expect(findHits("DNS and dns", ["dns"])).toEqual([{ start: 0, end: 3 }, { start: 8, end: 11 }]);
    expect(findHits("a.b (c)", ["(c)", "."])).toHaveLength(2);
  });
});

describe("export", () => {
  const md = "Intro #x\n\n- Networking\n  - TCP Cubic #learning\n    - detail\n  - Unrelated\n- Other #project\n\nEnd #learning";
  const pick = (tag: string) =>
    excerpt(md, "d", new Set(extractBlocks(md, "d").filter((b) => b.tags.includes(tag)).map((b) => b.index)));

  it("keeps parents and children of a tagged block and drops siblings", () => {
    expect(pick("learning")).toBe("- Networking\n  - TCP Cubic #learning\n    - detail\n\nEnd #learning");
    expect(pick("project")).toBe("- Other #project");
  });
  it("keeps the tag line a block gets its tag from", () => {
    const text = "#a\n\none\n\n#b\n\ntwo\n\nthree";
    expect(excerpt(text, "d", new Set([3]))).toBe("#b\n\ntwo");
  });
  it("keeps the headings a block is below, and no others", () => {
    const text = "# Work\n\n#a\n\n## One\n\none\n\n## Two\n\n### Deep\n\n- two #t\n- no\n\n## Three";
    const picked = extractBlocks(text, "d").filter((b) => b.tags.includes("t")).map((b) => b.index);
    expect(excerpt(text, "d", new Set(picked))).toBe("# Work\n\n#a\n\n## Two\n\n### Deep\n\n- two #t");
  });
  it("keeps text apart that a rule keeps apart", () => {
    const all = (md: string) => excerpt(md, "d", new Set(extractBlocks(md, "d").filter((b) => b.tags.includes("t")).map((b) => b.index)));
    expect(all("# A\n\na #t\n\n---\n\nno\n\nb #t\n\nc #t")).toBe("# A\n\na #t\n\n---\n\nb #t\n\nc #t");
    expect(all("#t\n\na\n\n---\n\nb #t #u")).toBe("#t\n\na\n\n---\n\nb #t #u");
    expect(all("# A\n\na #t\n\n---\n\n## B\n\nb #t")).toBe("# A\n\na #t\n\n---\n\n## B\n\nb #t");
    expect(all("# A\n\na #t\n\n---\n\n# B\n\nb #t")).toBe("# A\n\na #t\n\n# B\n\nb #t"); // no need
  });
  it("does not drag in the first item of a quoted list", () => {
    expect(excerpt("> - a\n> - b #t", "d", new Set([2]))).toBe("> - b #t");
  });
  it("writes the documented format and skips empty notes", () => {
    const notes = [
      { date: "2026-12-19", markdown: "- Build a DNS resolver. #project\n" },
      { date: "2026-12-25", markdown: "\n\n- Understand TCP Cubic. #learning" },
      { date: "2026-12-20", markdown: " \n" },
    ];
    const range = { from: "2026-12-01", to: "2026-12-25" };
    const newest = buildExport(notes, { ...range, newestFirst: true });
    expect(newest.count).toBe(2);
    expect(newest.markdown).toBe(
      "# Personal Notes\n\nPeriod: 2026-12-01 to 2026-12-25\n\n## 2026-12-25\n\n- Understand TCP Cubic. #learning\n\n## 2026-12-19\n\n- Build a DNS resolver. #project\n");
    const oldest = buildExport(notes, { from: "", to: "", newestFirst: false }).markdown;
    expect(oldest).toContain("Period: 2026-12-19 to 2026-12-25");
    expect(oldest.indexOf("2026-12-19\n\n-")).toBeLessThan(oldest.indexOf("2026-12-25\n\n-"));
  });
});

describe("rich editor safety check", () => {
  it.each(["a\n\n- b\n  - c", "# h\n\n> q\n\n```js\nx\n```", "**b** _i_ ~~s~~ `c` <u>u</u> [l](https://a.b)", "1. a\n2. b #t", "* star\n* list", "a &lt; b", "one  \ntwo", "", "- [ ] todo #a\n  - [x] done\n  - plain", "* [X] up", "> - [ ] q", "- a\n- [ ] b\n- c"])(
    "%j can be edited richly", (md) => expect(survivesRichEditor(md)).toBe(true));
  it.each(["|a|b|\n|-|-|\n|1|2|", "1. [ ] numbered\n2. [x] tasks", "![alt](http://a.b/c.png)", "text[^1]\n\n[^1]: note", "\\#not-a-tag"])(
    "%j needs the plain editor", (md) => expect(survivesRichEditor(md)).toBe(false));
});
