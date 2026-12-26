import { readFile } from "node:fs/promises";
import { expect, note, open, SAMPLE, storedText, test, TODAY } from "./helpers";

const clip = (page: import("@playwright/test").Page) => page.evaluate(() => navigator.clipboard.readText());

test("a tag in a note leads to its topic, and an entry back to the block", async ({ page }) => {
  await open(page, SAMPLE);
  await note(page, "2026-12-22").getByRole("link", { name: "#learning" }).click();
  await expect(page).toHaveURL(/#topics$/);
  const learning = page.getByRole("region", { name: "Learning" });
  await expect(learning.locator(".source")).toHaveText(["22 Dec", "5 Oct"]);
  const entry = learning.locator(".list-entry").nth(1);
  await entry.hover();
  await entry.getByRole("button", { name: /^Open in its note/ }).click(); // inside a collapsed month
  await expect(note(page, "2026-10-05").locator("[data-block]")).toBeInViewport();
  await expect(note(page, "2026-10-05").locator("[data-block]")).toHaveClass(/flash/);
  await page.goBack();
  await expect(learning).toBeVisible();
});

test("topics and search follow edits and deletions", async ({ page }) => {
  await open(page, { "2026-12-22": "alpha #one" });
  await note(page, "2026-12-22").getByText("alpha").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" #two");
  await page.locator('[data-view="topics"]').click();
  await expect(page.locator(".section-head > h2")).toHaveText(["One", "Two"]);
  await page.locator('[data-view="timeline"]').click();
  await note(page, "2026-12-22").getByText("alpha").click();
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Control+k");
  await page.keyboard.type("alpha");
  await expect(page.getByText("Nothing matches.")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.locator('[data-view="topics"]').click();
  await expect(page.getByText("No topics yet.")).toBeVisible();
});

test("search highlights, filters and opens a collapsed note", async ({ page }) => {
  await open(page, SAMPLE);
  await page.keyboard.press("Control+k");
  await page.keyboard.type("dns");
  await expect(page.locator("dialog .entry .source")).toHaveText(["19 Dec", "5 Oct"]);
  await expect(page.locator("dialog mark")).toHaveText(["DNS", "DNS"]);
  await expect(page.locator("dialog .entry").first()).not.toContainText("milk");
  await page.getByRole("combobox", { name: "Tag" }).selectOption("learning");
  await expect(page.locator("dialog .entry")).toHaveCount(1);
  await page.getByRole("combobox", { name: "Tag" }).selectOption("");
  await page.locator("dialog.search").getByRole("textbox", { name: "From", exact: true }).fill("2026-12-01");
  await expect(page.locator("dialog .entry")).toHaveCount(1);
  await page.locator("dialog.search").getByRole("button", { name: "Clear" }).click();
  await page.keyboard.type("last year");
  await page.keyboard.press("Enter");
  await expect(page.locator("dialog.search")).toBeHidden();
  await expect(note(page, "2025-03-09").locator("[data-block]")).toBeInViewport();
  expect(await storedText(page, "2025-03-09")).toBe(SAMPLE["2025-03-09"]);
});

test("copy to agent includes the last 30 days and unsaved typing", async ({ page }) => {
  await open(page, SAMPLE);
  await page.keyboard.type("just now");
  await page.locator("#menu-btn").click();
  await page.locator("#copy-agent").click();
  await expect(page.locator("#copy-agent")).toHaveText("Copied 4d");
  const text = await clip(page);
  expect(text).toContain("My daily scratch notes");
  expect(text).toContain("Period: 2026-11-26 to 2026-12-25\n\n## 2026-12-25\n\njust now\n\n## 2026-12-22\n\n");
  expect(text).not.toContain("2026-10-05");
});

test("copies a single day", async ({ page }) => {
  await open(page, SAMPLE);
  await note(page, "2026-12-19").hover();
  await note(page, "2026-12-19").getByRole("button", { name: "Copy" }).click();
  await expect.poll(() => clip(page)).toBe(SAMPLE["2026-12-19"]);
});

test("exports by date, tag, selected days and search results", async ({ page }) => {
  await open(page, SAMPLE);
  await page.locator("#menu-btn").click();
  await page.locator("#export-btn").click();
  const dialog = page.locator("dialog.export");
  await expect(dialog.locator(".summary")).toContainText(/3 notes, about \d+ B/);

  await dialog.getByRole("combobox", { name: "Period" }).selectOption("all");
  await dialog.getByRole("combobox", { name: "Include" }).selectOption("tags");
  await expect(dialog.getByRole("button", { name: "Copy as Markdown" })).toBeDisabled();
  await dialog.getByLabel("#project").check();
  await dialog.getByRole("button", { name: "Copy as Markdown" }).click();
  await expect.poll(() => clip(page)).toBe(
    "# Personal Notes\n\nPeriod: 2026-12-19 to 2026-12-19\n\n## 2026-12-19\n\n- Networking\n  - Build a DNS resolver. #project\n");

  await dialog.getByRole("combobox", { name: "Include" }).selectOption("days");
  await dialog.locator(".choices label", { hasText: "9 Mar 2025" }).click();
  await dialog.locator(".choices label", { hasText: "5 Oct" }).click();
  await dialog.getByRole("combobox", { name: "Order" }).selectOption("old");
  const [download] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "Download .md" }).click()]);
  expect(download.suggestedFilename()).toBe(`notes-${TODAY}.md`);
  const file = await readFile(await download.path(), "utf8");
  expect(file).toMatch(/## 2025-03-09[\s\S]*## 2026-10-05/);

  await dialog.getByRole("combobox", { name: "Period" }).selectOption("custom");
  await dialog.getByRole("combobox", { name: "Include" }).selectOption("all");
  await dialog.getByRole("textbox", { name: "From", exact: true }).fill("2026-10-01");
  await dialog.getByRole("textbox", { name: "To", exact: true }).fill("2026-12-16");
  await expect(dialog.locator(".summary")).toContainText("2 notes");
  await page.keyboard.press("Escape");

  await page.keyboard.press("Control+k");
  await page.keyboard.type("dns");
  await page.getByRole("button", { name: "Export these results" }).click();
  await expect(dialog.locator(".summary")).toContainText("2 notes");
});

test("a tag on its own line covers what follows, and isn't a result itself", async ({ page }) => {
  await open(page, {
    [TODAY]: "its just a hello message #hello\n\nhi there #hi\n\nanother hello message\n\n#hello\n\nhello",
    "2026-12-24": "#hello\n\nits the same hello message but from past",
    "2026-12-23": "#lonely",
  }, "#topics");
  await expect(page.locator(".section-head > h2")).toHaveText(["Hello", "Hi"]); // and no "Lonely"
  await expect(page.getByRole("region", { name: "Hello" }).locator(".entry-text")).toHaveText(["its just a hello message", "hello", "its the same hello message but from past"]);
});

test("search comes back with its terms and position", async ({ page }) => {
  await open(page, { "2026-12-22": Array.from({ length: 45 }, (_, i) => `- match ${i}`).join("\n") });
  await page.keyboard.press("Control+k");
  await page.keyboard.type("match");
  await page.locator("dialog .entry").nth(40).click();
  await expect(note(page, "2026-12-22").getByText("match 40")).toBeInViewport();
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("searchbox", { name: "Search notes" })).toHaveValue("match");
  await expect(page.locator("dialog .entry").nth(40)).toBeInViewport();
});
