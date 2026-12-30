import { describe, expect, it } from "vitest";
import { covers, headingIds, hiddenBlocks, type Outline } from "../../src/folds";

/** "1a" is a heading of level 1, "0" a rule, "." is text. */
const outline = (s: string): Outline[] => s.split(" ").map((w) => ({ level: /^\d/.test(w) ? Number(w[0]) : null, text: w.slice(1) }));
const shown = (s: string, ...folded: number[]) => {
  const hidden = hiddenBlocks(outline(s), (i) => folded.includes(i));
  return s.split(" ").filter((_, i) => !hidden[i]).join(" ");
};

describe("folding", () => {
  it("hides up to the next heading of the same or a higher level", () => {
    expect(shown(". 1a . 2b . 3c . 2d . 1e .", 1)).toBe(". 1a 1e .");
    expect(shown(". 1a . 2b . 3c . 2d . 1e .", 3)).toBe(". 1a . 2b 2d . 1e .");
    expect(shown("3a . 2b . 3c .", 0)).toBe("3a 2b . 3c .");
    expect(shown("1a . 2b . 1c .", 0, 2, 4)).toBe("1a 1c");
    expect(shown("1a .")).toBe("1a .");
  });
  it("stops at a rule, whatever the level", () => {
    expect(shown("1a . 2b . 0 . 2c .", 0)).toBe("1a 0 . 2c .");
    expect(shown("1a . 2b . 0 . 2c .", 2)).toBe("1a . 2b 0 . 2c .");
    expect(shown("1a . 0 . 0 .", 0, 2)).toBe("1a 0 . 0 .");
    expect(covers(outline("1a 0 ."), 0, 1)).toBe(false);
    expect(covers(outline("1a . 0 ."), 0, 3)).toBe(false);
    expect(headingIds(outline("1a 0 1a"))).toEqual(["1 a", null, "1 a (2)"]);
  });
  it("knows what belongs to a heading", () => {
    const o = outline("1a . 2b . 1c .");
    expect([1, 2, 3, 4, 5].map((i) => covers(o, 0, i))).toEqual([true, true, true, false, false]);
    expect(covers(o, 2, 1)).toBe(false);
  });
  it("tells headings with the same text apart", () => {
    expect(headingIds(outline("1a . 1a 2a 1a"))).toEqual(["1 a", null, "1 a (2)", "2 a", "1 a (3)"]);
  });
});
