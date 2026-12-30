import type { Page } from "@playwright/test";
import { fakeServer } from "../fakes";
import { device, editorOf, expect, note, open, storedText, test, TODAY } from "./helpers";

const D = "2026-12-22";
const TEXT = "intro\n\n# Plan\n\nfirst\n\n## Details\n\n- deep item\n\n###### Tiny\n\nsix\n\n# Later\n\nend\n\n# Empty";
const fold = (page: Page, name: string, date = D) => note(page, date).getByRole("button", { name: `Text below “${name}”`, includeHidden: true });
const text = (page: Page, t: string, date = D) => note(page, date).getByText(t, { exact: true });

test("headings of every level fold, stay folded after a reload, and leave the note alone", async ({ page }) => {
  await open(page, { [D]: TEXT, "2026-12-20": "# Plan\n\nother day" });
  await expect(note(page, D).locator(".fold")).toHaveCount(4); // nothing below "Empty"
  const heading = (await note(page, D).getByRole("heading", { name: "Plan" }).boundingBox())!;
  await fold(page, "Details").click();
  await expect(text(page, "deep item")).toBeHidden();
  await expect(text(page, "six")).toBeHidden();
  await expect(text(page, "first")).toBeVisible();
  await fold(page, "Plan").click();
  await expect(text(page, "first")).toBeHidden();
  await expect(text(page, "end")).toBeVisible();
  await expect(text(page, "other day", "2026-12-20")).toBeVisible(); // each note for itself
  expect(await note(page, D).getByRole("heading", { name: "Plan" }).boundingBox()).toEqual(heading);
  await expect(note(page, D).locator(".tiptap")).toHaveCount(0); // didn't start editing
  await page.reload();
  await expect(text(page, "first")).toBeHidden();
  await fold(page, "Plan").click();
  await expect(text(page, "first")).toBeVisible();
  await expect(text(page, "deep item")).toBeHidden(); // still folded inside
  await fold(page, "Details").press("Enter");
  await page.reload();
  await expect(text(page, "deep item")).toBeVisible();
  expect(await storedText(page, D)).toBe(TEXT);
  expect(await page.evaluate(() => localStorage.getItem("notes-folds"))).toBe("{}");
});

test("folds while writing too, following the heading as it changes", async ({ page }) => {
  await open(page, { [D]: TEXT });
  await fold(page, "Plan").click();
  await text(page, "end").click();
  await expect(editorOf(page, D)).toBeFocused();
  await expect(text(page, "first")).toBeHidden(); // as it was in the preview
  await text(page, "intro").click(); // above
  await page.keyboard.type(" new");
  await note(page, D).getByRole("heading", { name: "Plan" }).click();
  await page.keyboard.press("End");
  await page.keyboard.type("ning");
  await expect(text(page, "first")).toBeHidden();
  await expect.poll(() => storedText(page, D)).toBe(TEXT.replace("intro", "intro new").replace("Plan", "Planning"));
  await fold(page, "Later").click();
  await expect(text(page, "end")).toBeHidden();
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(text(page, "first")).toBeHidden();
  await expect(text(page, "end")).toBeHidden();
  await expect(text(page, "intro new")).toBeVisible();
});

test("a line of --- ends what a heading folds, here and while writing", async ({ page }) => {
  const md = "# Plan\n\n## Details\n\ninside\n\n---\n\noutside\n\n## Next\n\nmore";
  await open(page, { [D]: md });
  await fold(page, "Plan").click();
  const check = async () => {
    await expect(text(page, "inside")).toBeHidden();
    await expect(note(page, D).getByRole("heading", { name: "Details" })).toBeHidden();
    await expect(note(page, D).locator("hr")).toBeVisible();
    for (const t of ["outside", "more"]) await expect(text(page, t)).toBeVisible();
  };
  await check();
  await text(page, "outside").click();
  await expect(editorOf(page, D)).toBeFocused();
  await check();
  await page.keyboard.press("Escape");
  await page.reload();
  await check();
  expect(await storedText(page, D)).toBe(md);
});

test("the cursor never works in folded text", async ({ page }) => {
  await open(page, { [TODAY]: "# A\n\nalpha\n\n# B\n\nbeta" });
  await fold(page, "B", TODAY).click();
  await page.keyboard.press("Alt+n"); // to the end of the note, which is folded
  await expect(text(page, "beta", TODAY)).toBeVisible();
  await fold(page, "B", TODAY).click(); // with the cursor inside: it moves out to the heading
  await expect(text(page, "beta", TODAY)).toBeHidden();
  await page.keyboard.type("!");
  await expect.poll(() => storedText(page, TODAY)).toBe("# A\n\nalpha\n\n# B!\n\nbeta");
  await expect(text(page, "beta", TODAY)).toBeHidden();
  await page.keyboard.press("Enter"); // a new line below the heading is part of what was folded
  await expect(text(page, "beta", TODAY)).toBeVisible();
});

test("search and topics unfold what they lead to", async ({ page }) => {
  await open(page, { [D]: `${TEXT}\n\n# Tagged\n\nfind #me` });
  for (const name of ["Details", "Plan", "Later", "Tagged"]) await fold(page, name).click();
  await page.keyboard.press("Control+k");
  await page.keyboard.type("deep item");
  await page.keyboard.press("Enter");
  await expect(text(page, "deep item")).toBeInViewport();
  await expect(text(page, "end")).toBeHidden(); // only what is in the way
  await page.locator('[data-view="topics"]').click();
  await page.locator(".list-entry").hover();
  await page.getByRole("button", { name: /^Open in its note/ }).click();
  await expect(note(page, D).locator("p", { hasText: "find" })).toBeInViewport();
});

test("a synced change keeps the folds of an open note", async ({ browser }) => {
  const server = fakeServer({ [TODAY]: { text: "# A\n\nalpha\n\n# B\n\nbeta", updatedAt: 1 } });
  const { page } = await device(browser, server);
  await expect(editorOf(page, TODAY)).toBeVisible();
  await fold(page, "A", TODAY).click();
  server.set(TODAY, { text: "top\n\n# A\n\nalpha 2\n\n# B\n\nbeta 2", updatedAt: 5 });
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(text(page, "beta 2", TODAY)).toBeVisible();
  await expect(text(page, "alpha 2", TODAY)).toBeHidden();
});

test("the scratchpad folds as well, and copies everything", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Control+Shift+Period");
  await page.keyboard.type("# Ideas\nsecret idea");
  const pad = page.getByRole("dialog", { name: "Scratchpad" });
  await pad.getByRole("heading", { name: "Ideas" }).hover();
  await pad.getByRole("button", { name: "Text below “Ideas”" }).click();
  await expect(pad.getByText("secret idea")).toBeHidden();
  await pad.getByRole("button", { name: "Copy all" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("# Ideas\n\nsecret idea");
  await page.waitForTimeout(400);
  await page.reload();
  await page.keyboard.press("Control+Shift+Period");
  await expect(pad.getByRole("heading", { name: "Ideas" })).toBeVisible();
});
