import type { Page } from "@playwright/test";
import { editorOf, expect, note, open, SAMPLE, test, TODAY } from "./helpers";

const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const box = async (page: Page, date: string, inner = "") => (await note(page, date).locator(inner || "xpath=.").first().boundingBox())!;

const LONG = `https://example.com/${"long-path/".repeat(20)}\n\n\`\`\`\n${"wide ".repeat(60)}\n\`\`\``;

test("fits the screen in both themes, with the text in the same place in every view", async ({ page }) => {
  await open(page, { ...SAMPLE, "2026-12-23": LONG });
  expect((await page.locator(".toolbar").boundingBox())!.height).toBeLessThan(57);
  for (const b of await page.locator(".actions > button").all()) await expect(b).toBeInViewport({ ratio: 1 });
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    const widths: number[] = [];
    for (const view of ["timeline", "topics", "todos"]) {
      await page.locator(`[data-view="${view}"]`).click();
      expect(await overflow(page)).toBeLessThanOrEqual(0);
      // Where the text starts; the table of contents stands beside it.
      widths.push((await page.locator({ timeline: ".note", topics: ".section", todos: ".todos .add-task" }[view]!).first().boundingBox())!.x);
    }
    expect(widths[1]).toEqual(widths[0]);
    expect(widths[2]).toEqual(widths[0]);
    await page.locator("#search-btn").click();
    await page.keyboard.type("dns");
    await expect(page.locator("dialog mark").first()).toBeVisible();
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await page.keyboard.press("Escape");
  }
});

test("fits a narrow phone", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 700 });
  await open(page, { ...SAMPLE, "2026-12-23": LONG });
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  expect((await page.locator(".toolbar").boundingBox())!.height).toBeLessThan(57);
  for (const b of await page.locator(".actions > button").all()) await expect(b).toBeInViewport({ ratio: 1 });
});

test("a day is as tall as its text, and today looks like the others", async ({ page }) => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i}`).join("\n\n");
  await open(page, { "2026-12-22": lines(1), "2026-12-21": lines(5), "2026-12-20": lines(40) });
  const LINE = 24;
  const body = async (date: string) => (await box(page, date, ".note-body")).height;
  expect(await body(TODAY)).toBe(LINE); // empty: one placeholder line
  expect(await body("2026-12-22")).toBe(LINE);
  expect(await body("2026-12-21")).toBe(5 * LINE + 4 * 8);
  expect(await body("2026-12-20")).toBe(40 * LINE + 39 * 8);
  expect((await box(page, TODAY)).height).toBeLessThanOrEqual((await box(page, "2026-12-22")).height);
  expect((await box(page, TODAY, "h3")).x).toBe((await box(page, "2026-12-22", "h3")).x);
  expect((await box(page, TODAY, ".note-body")).x).toBe((await box(page, "2026-12-22", ".note-body")).x);
  // The editor grows with the text.
  await editorOf(page, TODAY).click();
  await page.keyboard.type("a");
  await page.keyboard.press("Enter");
  await page.keyboard.type("b");
  expect(await body(TODAY)).toBe(2 * LINE + 8);
});

const SHAPES: Record<string, string> = {
  paragraphs: "one #tag\n\ntwo\nsoft break\n\nthree  \nhard break",
  "blank lines": "a\n\n\n\nb\n\n# h\n\n\n\nc",
  "ends in a list": "text\n\n- a\n  - b\n  - c\n- d",
  "ends in a heading": "text\n\n## heading",
  "ends in code": "text\n\n```\ncode\nmore\n```",
  "loose list and quote": "1. a\n\n2. b\n\n> q\n>\n> r",
  "long code lines": `text\n\n\`\`\`\n${"wide ".repeat(60)}\nshort\n\`\`\``,
  tasks: "text\n\n- [ ] one #tag\n  - [x] two [l](https://a.b)\n  - plain\n- [x] three #tag\n  soft\n\ntext",
  "folded headings": "text\n\n# One\n\nhidden\n\n## Two\n\nhidden\n\n# Three\n\nshown",
  rule: "a\n\n---\n\n`code` **b** [l](https://a.b)",
};
for (const [name, text] of Object.entries(SHAPES)) {
  test(`editing does not move the text: ${name}`, async ({ page }) => {
    if (name.startsWith("folded")) await page.addInitScript(() => localStorage.setItem("notes-folds", JSON.stringify({ "2026-12-22": ["1 One"] })));
    await open(page, { "2026-12-22": text, "2026-12-20": "below" });
    const before = [await box(page, "2026-12-22", ".note-body"), await box(page, "2026-12-20")];
    await note(page, "2026-12-22").locator(".note-body").click({ position: { x: 3, y: 10 } });
    await expect(editorOf(page, "2026-12-22")).toBeFocused();
    expect([await box(page, "2026-12-22", ".note-body"), await box(page, "2026-12-20")]).toEqual(before);
  });
}

test("the scratchpad fits the screen and keeps its controls in reach", async ({ page }, info) => {
  await open(page, SAMPLE);
  await page.getByRole("button", { name: "Scratchpad" }).click();
  const pad = page.getByRole("dialog", { name: "Scratchpad" });
  const close = pad.getByRole("button", { name: "Close scratchpad" });
  const screen = page.viewportSize()!;
  const atRight = async () => expect(screen.width - (await close.boundingBox())!.x).toBeLessThan(75);
  await atRight(); // also while there is no status to show
  await page.keyboard.type("line\n".repeat(60));
  await atRight();
  for (const name of ["Close scratchpad", "Move to daily note", "Copy all", "More scratchpad actions"]) {
    await expect(pad.getByRole("button", { name })).toBeInViewport({ ratio: 1 });
  }
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  const more = pad.getByRole("button", { name: "More scratchpad actions" });
  await more.click();
  const menu = (await page.locator(".scratchpad .menu").boundingBox())!;
  expect((await more.boundingBox())!.y - (menu.y + menu.height)).toBeLessThan(20); // right above its button
  await page.keyboard.press("Escape");
  const phone = info.project.name === "mobile";
  if (phone) expect((await pad.boundingBox())!.width).toBe(screen.width);
  await expect(page.locator("main")).toHaveJSProperty("inert", phone); // it covers everything there
  await close.click();
  await expect(pad).toBeHidden();
  await expect(page.locator("main")).toHaveJSProperty("inert", false);
});

test("notes can be edited by touch", async ({ page }, info) => {
  await open(page, SAMPLE);
  const edit = note(page, "2026-12-22").getByRole("button", { name: "Edit" });
  if (info.project.name === "mobile") await expect(edit).toHaveCSS("opacity", "1");
  else await note(page, "2026-12-22").hover();
  await edit.click();
  await expect(editorOf(page, "2026-12-22")).toBeFocused();
});

test("tags are violet and links blue, in previews and while editing", async ({ page }) => {
  await open(page, { "2026-12-22": "a #tag and [link](https://a.b)" });
  const body = note(page, "2026-12-22").locator(".note-body");
  const check = async (tag: string, link: string) => {
    await expect(body.locator(".tag")).toHaveCSS("color", tag);
    await expect(body.locator('a[href^="https"]')).toHaveCSS("color", link);
  };
  for (const editing of [false, true]) {
    if (editing) await body.getByText("and").click({ position: { x: 3, y: 10 } });
    await page.emulateMedia({ colorScheme: "light" });
    await check("rgb(108, 113, 196)", "rgb(38, 139, 210)");
    await page.emulateMedia({ colorScheme: "dark" });
    await check("rgb(108, 113, 196)", "rgb(38, 139, 210)");
  }
  await expect(editorOf(page, "2026-12-22")).toBeFocused();
});

test("while writing by touch, formatting buttons are there and work", async ({ page }, info) => {
  await open(page);
  await editorOf(page, TODAY).click();
  await page.keyboard.type("words");
  const bar = page.getByRole("toolbar", { name: "Formatting" });
  if (info.project.name !== "mobile") return expect(bar).toHaveCount(0);
  await expect(bar).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Control+a");
  await bar.getByRole("button", { name: "Bold" }).tap();
  await expect(editorOf(page, TODAY).locator("strong")).toHaveText("words");
  await expect(editorOf(page, TODAY)).toBeFocused();
  const status = (await page.locator("#save-status").boundingBox())!;
  expect(status.y + status.height).toBeLessThan((await bar.boundingBox())!.y);
  await page.keyboard.press("Escape");
  await expect(bar).toBeHidden();
});

test("windows scroll only their list, never themselves", async ({ page }) => {
  await open(page, { "2026-12-22": Array.from({ length: 60 }, (_, i) => `line ${i} #tag${i}`).join("\n\n") });
  const extra = () => page.locator("dialog[open]").evaluate((d) => [d.scrollHeight - d.clientHeight, d.scrollWidth - d.clientWidth]);
  await page.keyboard.press("Control+/");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
  expect(await extra()).toEqual([0, 0]);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+k");
  await page.keyboard.type("line");
  await expect(page.locator("dialog mark").first()).toBeVisible();
  expect(await extra()).toEqual([0, 0]);
  await page.keyboard.press("Escape");
  await page.locator("#menu-btn").click();
  await page.locator("#export-btn").click();
  await page.getByRole("combobox", { name: "Include" }).selectOption("tags");
  expect(await extra()).toEqual([0, 0]);
});
