import { describe, expect, it } from "vitest";
import { spaced, wordsToText } from "../../src/speech/protocol";

describe("dictated text", () => {
  it("joins words, except where the model says they belong together", () => {
    expect(wordsToText([{ text: "Hello," }, { text: "wor" }, { text: "ld.", join: true }])).toBe("Hello, world.");
    expect(wordsToText([])).toBe("");
  });
  it("gets spaces only where it would stick to other text", () => {
    expect(spaced("a", "", "")).toBe("a");
    expect(spaced("a", "word", "")).toBe(" a");
    expect(spaced("a", "word ", ", next")).toBe("a");
    expect(spaced("a", "(", "next")).toBe("a ");
    expect(spaced("a", "line\n", "")).toBe("a");
  });
});
