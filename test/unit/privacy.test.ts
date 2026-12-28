import { describe, expect, it } from "vitest";
import { shareable } from "../../server/context/privacy";
import { parseNote } from "../../src/blocks";

const shared = (md: string) => shareable(md).markdown;

describe("private text", () => {
  it("hides a tagged block and nothing else", () => {
    expect(shareable("Public information. #learning\n\nPrivate information. #private")).toEqual({
      markdown: "Public information. #learning", tags: ["learning"], blocks: 1,
    });
    expect(shared("a\n\nb #work #PRIVATE\nstill b\n\nc")).toBe("a\n\nc");
  });
  it("hides a private section up to the next one", () => {
    expect(shared("#private\n\nPrivate paragraph one.\n\nPrivate paragraph two.\n\n#project\n\nBuild a DNS resolver.")).toBe(
      "#project\n\nBuild a DNS resolver.");
    expect(shared("#work\n\na\n\n#private #work\n\nb\n\n- c\n\n```\nd\n```\n\n| e |\n|---|\n| f |\n\n---\n\ng")).toBe("#work\n\na\n\n---\n\ng");
  });
  it("hides a private section across headings, up to the next tag line or rule", () => {
    expect(shared("#private\n\na\n\n## Still\n\nb\n\n# Too\n\nc")).toBe("");
    expect(shared("x\n\n#private\n\n## A\n\na\n\n#project\n\nb\n\n### C\n\nc")).toBe("x\n\n#project\n\nb\n\n### C\n\nc");
    expect(shared("#private\n\n## A\n\na\n\n---\n\nb")).toBe("---\n\nb");
  });
  it("doesn't give text the tags of another section when its own tag line is hidden", () => {
    const { markdown, tags } = shareable("#work\n\na\n\n## Health #private\n\n#clinic\n\nb\n\n## Next\n\nc");
    expect(markdown).toBe("#work\n\na\n\n---\n\n## Next\n\nc");
    expect(tags).toEqual(["work"]);
    expect(parseNote(markdown).blocks.at(-1)).toMatchObject({ text: "c", tags: [] });
  });
  it("hides everything under a private heading", () => {
    expect(shared("x\n\n## Health #private\n\na\n\n### Sub\n\nb\n\n#learning\n\nc\n\n---\n\nd\n\n## Work\n\ne")).toBe("x\n\n---\n\n## Work\n\ne");
    expect(shared("Title #private\n===\n\na\n\nSub\n---\n\nb\n\n# Next\n\nc")).toBe("# Next\n\nc");
  });
  it("hides private list items with their children, and keeps the others", () => {
    expect(shared("- a\n- b #private\n  - b1\n    - b2\n\n  more b\n- c\n  - c1 #private\n  - c2")).toBe("- a\n- c\n  - c2");
    expect(shared("- #private\n  - a\n  - b\n- c")).toBe("- c");
    expect(shared("- - a #private\n- b")).toBe("- b");
    expect(shared("- # Head #private\n  - a\n- b")).toBe("- b");
    expect(shared("1. a\n2. b #private\n3. c")).toBe("1. a\n3. c");
  });
  it("hides private quotes and tables", () => {
    expect(shared("> a\n> b #private\n\nc")).toBe("c");
    expect(shared("> a\n>\n> - b #private\n> - c")).toBe("> a\n>\n> - c");
    expect(shared("| a |\n|---|\n| b #private |\n\nc")).toBe("c");
  });
  it("hides link targets defined in a private section", () => {
    expect(shared("#private\n\n[x]: https://secret.example\n\n#open\n\nhi")).toBe("#open\n\nhi");
    expect(shared("see [it][x]\n\n#private\n\n[x]: https://secret.example")).toBe("");
  });
  it("leaves nothing of an entirely private note", () => {
    for (const md of ["#private", "#private\n\na", "a #private", "# a #private\n\nb", "- a #private", ""]) {
      expect(shareable(md)).toEqual({ markdown: "", tags: [], blocks: 0 });
    }
  });

  it("treats the word in real code or after a backslash as text", () => {
    for (const md of ["```\ngrep '#private' .\n```", "- ```\n  #private\n  ```", "use `#private` here", "\\#private", "https://a.b/#private", "#private-ish", "#privateer"]) {
      expect(shared(md)).toBe(md);
    }
  });
  it.each([
    ["an unclosed fence", "secret\n\n```\ncode\n\n#private\n\nmore secret"],
    ["HTML", "<div>\n#private\n\nsecret"],
    ["an unclosed comment", "a\n\n<!--\n#private\nsecret"],
    ["indented text", "a\n\n    #private\n\nsecret"],
  ])("shares nothing when it is unclear whether it counts: %s", (_, md) => expect(shared(md)).toBe(""));

  it("copes with Windows line ends, odd ones and blank lines", () => {
    expect(shared("a\r\n\r\nb #private\r\nb2\r\n\r\nc")).toBe("a\n\nc");
    expect(shared("a\r\rb #private\r\rc")).toBe("a\n\nc");
    expect(shared("a\n\n\n\nb")).toBe("a\n\n\n\nb");
    expect(shared("a\n\nx #private\n\n```\n1\n\n\n\n2\n```")).toBe("a\n\n```\n1\n\n\n\n2\n```");
  });
  it("doesn't join what stood around the text", () => {
    expect(shared("a\n# b #private\n# c\nd")).toBe("a\n# c\nd");
    expect(shared("a\n## b #private\n\n# c")).toBe("a\n\n# c");
  });

  it("never lets a private word through, whatever the structure around it", () => {
    let seed = 11;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const pick = <T,>(a: T[]) => a[rnd(a.length)];
    let withPublic = 0;
    for (let i = 0; i < 3000; i++) {
      const parts: string[] = [];
      for (let n = 1 + rnd(6); n > 0; n--) {
        const secret = rnd(3) === 0;
        const w = secret ? "SECRET #private" : pick(["open", "open #x", "**open**", "open [l](https://a.b)"]);
        const child = secret ? "SECRET" : pick(["open", "SECRET #private"]);
        parts.push(pick([
          w, `## ${w}\n\n${child}`, `- ${w}\n  - ${child}\n- open`, `> ${w}\n> - ${child}`, `1. ${w}\n\n   ${child}`, `${w}\n${child}`,
          `- ${w}\n\n  \`\`\`\n  ${secret ? "SECRET" : "open"}\n  \`\`\``, `* ${w}\n\t* ${child}`, `| ${w} |\n|---|\n| ${child} |`,
          ...(n === 1 ? ["#private\n\nSECRET\n\n- SECRET\n\n> SECRET"] : []),
        ]));
      }
      const md = parts.join(pick(["\n\n", "\n\n\n", "\r\n\r\n"]));
      const out = shared(md);
      // "SECRET" next to its tag, or below it, must be gone in every arrangement.
      if (/SECRET/.test(out)) throw new Error(`leaked from ${JSON.stringify(md)} as ${JSON.stringify(out)}`);
      if (out) withPublic++;
    }
    expect(withPublic).toBeGreaterThan(1000); // and it doesn't just hide everything
  });
});
