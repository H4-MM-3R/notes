import type { Page } from "@playwright/test";
import { editorOf, expect, note, open, SAMPLE, stored, storedText, test, TODAY, visibleDates } from "./helpers";

const month = (page: Page, key: string) => page.locator(`[data-month="${key}"] .month-toggle`);
const period = (page: Page) => page.getByRole("combobox", { name: "Period" });

test("shows today and only days with notes, newest first", async ({ page }) => {
  await open(page, { ...SAMPLE, "2026-12-23": "", "2026-12-21": "  \n", "2026-12-20": "- " });
  await expect(page.locator("#views a")).toHaveText(["Timeline", "Topics", "Todos"]);
  await expect(note(page, TODAY).getByRole("heading", { name: "Today, 25 December" })).toBeVisible();
  await expect(note(page, "2026-12-22").getByRole("heading", { name: "22 December, Tuesday" })).toHaveText("22Tue");
  expect(await visibleDates(page)).toEqual([TODAY, "2026-12-22", "2026-12-19", "2026-12-16"]);
  await expect(page.locator(".month-toggle")).toHaveText(["December 2026", "October 20261 note", "March 20251 note"]);
  await expect(editorOf(page, TODAY)).toBeFocused();
  await expect(page.locator(".tiptap")).toHaveCount(1);
});

test("stores nothing until something is written", async ({ page }) => {
  await open(page);
  expect(await visibleDates(page)).toEqual([TODAY]);
  await page.locator("#calendar-btn").click();
  await page.locator('[data-date="2026-12-08"].cal-day').click();
  await expect(editorOf(page, "2026-12-08")).toBeFocused();
  await page.keyboard.type("   ");
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("notes:")))).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(note(page, "2026-12-08")).toHaveCount(0);
});

test("today reads like any other day and continues at the end", async ({ page }) => {
  await open(page, { ...SAMPLE, [TODAY]: "first #one\n\n- last" });
  await expect(page.locator(".tiptap")).toHaveCount(0);
  await note(page, TODAY).getByRole("button", { name: "Continue writing" }).click();
  await expect(editorOf(page, TODAY)).toBeFocused();
  await expect(note(page, TODAY).getByRole("button", { name: "Continue writing" })).toBeHidden();
  await page.waitForTimeout(500);
  expect(await stored(page, TODAY)).toEqual({ text: "first #one\n\n- last", updatedAt: 1000 }); // not touched
  await page.keyboard.type(" item");
  await expect.poll(() => storedText(page, TODAY)).toBe("first #one\n\n- last item");
  // Clicking a tag while editing only moves the cursor.
  await editorOf(page, TODAY).locator(".tag").click();
  await expect(editorOf(page, TODAY)).toBeFocused();
  await expect(page).not.toHaveURL(/topics/);
  await page.keyboard.press("Escape");
  await expect(page.locator(".tiptap")).toHaveCount(0);
});

test("creates today's note, saves it and reloads it", async ({ page }) => {
  await open(page);
  await page.keyboard.type("Understand TCP Cubic. #learning");
  await expect(page.locator("#save-status")).toHaveText("Saved");
  expect(await storedText(page, TODAY)).toBe("Understand TCP Cubic. #learning");
  await page.reload();
  await expect(note(page, TODAY).locator(".note-body")).toHaveText("Understand TCP Cubic. #learning");
});

test("edits a historical note in place without moving it", async ({ page }) => {
  await open(page, SAMPLE);
  const before = await visibleDates(page);
  await note(page, "2026-12-16").locator(".note-body p").click();
  await expect(editorOf(page, "2026-12-16")).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.type(" Twice.");
  await expect(page.locator("#save-status")).toHaveText("Saved");
  expect(await storedText(page, "2026-12-16")).toBe("Read the Dynamo paper. #read Twice.");
  expect(await visibleDates(page)).toEqual(before);
  await expect(editorOf(page, "2026-12-16")).toBeFocused();

  await page.keyboard.press("Control+z");
  await expect.poll(() => storedText(page, "2026-12-16")).toBe("Read the Dynamo paper. #read");
  await page.keyboard.press("Control+Shift+z");
  await expect.poll(() => storedText(page, "2026-12-16")).toBe("Read the Dynamo paper. #read Twice.");

  // Opening another note closes this one.
  await note(page, "2026-12-22").locator(".note-body p").click();
  await expect(page.locator(".tiptap")).toHaveCount(2); // with today's empty line
  await page.keyboard.press("Escape");
  await expect(page.locator(".tiptap")).toHaveCount(1);
});

test("puts the cursor where the preview was clicked", async ({ page }) => {
  await open(page, { "2026-12-22": "first\n\nsecond\n\nthird" });
  const box = (await note(page, "2026-12-22").getByText("second").boundingBox())!;
  await page.mouse.click(box.x + 1, box.y + box.height / 2);
  await page.keyboard.type("X");
  await expect.poll(() => storedText(page, "2026-12-22")).toBe("first\n\nXsecond\n\nthird");
});

test("opening and closing a note does not rewrite it", async ({ page }) => {
  const text = "* star bullets\n* kept as they are\n\nSetext\n======";
  await open(page, { "2026-12-22": text });
  await note(page, "2026-12-22").hover();
  await note(page, "2026-12-22").getByRole("button", { name: "Edit" }).click();
  await page.keyboard.type("x");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Escape");
  expect(await storedText(page, "2026-12-22")).toBe(text);
});

test("notes the rich editor would damage open as plain markdown", async ({ page }) => {
  const table = "| a | b |\n|---|---|\n| 1 | 2 |\n\n- [ ] todo";
  await open(page, { "2026-12-22": table });
  await expect(note(page, "2026-12-22").locator("td")).toHaveText(["1", "2"]);
  await expect(note(page, "2026-12-22").locator("input[type=checkbox]")).toHaveCount(1);
  await note(page, "2026-12-22").locator("td").first().click();
  const area = note(page, "2026-12-22").locator("textarea");
  await expect(area).toHaveValue(table);
  await area.press("Control+End");
  await area.pressSequentially(" more");
  await expect.poll(() => storedText(page, "2026-12-22")).toBe(`${table} more`);
});

test("removing all content deletes the note and its month", async ({ page }) => {
  await open(page, { "2026-11-22": "only one", "2026-12-16": "x" });
  await month(page, "2026-11").click();
  await note(page, "2026-11-22").locator("p").click();
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Backspace");
  await expect.poll(() => storedText(page, "2026-11-22")).toBe("");
  await expect(editorOf(page, "2026-11-22")).toBeFocused(); // still there to undo
  await page.keyboard.press("Escape");
  await expect(note(page, "2026-11-22")).toHaveCount(0);
  await expect(month(page, "2026-11")).toHaveCount(0);
});

test("months fold, and stay that way for the session", async ({ page }) => {
  await open(page, SAMPLE);
  await month(page, "2026-12").click();
  await expect(month(page, "2026-12")).toHaveText("December 20263 notes");
  await expect(page.locator(".note")).toHaveCount(0);
  await month(page, "2025-03").click();
  await expect(note(page, "2025-03-09").getByRole("heading")).toHaveAccessibleName("9 March 2025");
  await page.reload();
  expect(await visibleDates(page)).toEqual(["2025-03-09"]);
  await page.locator("#menu-btn").click();
  await page.getByRole("button", { name: "Write today" }).click();
  await expect(editorOf(page, TODAY)).toBeFocused();
});

test("calendar marks notes, opens the group and scrolls there", async ({ page }) => {
  await open(page, SAMPLE);
  await page.locator("#calendar-btn").click();
  await expect(page.locator(".cal-day.has-note")).toHaveCount(3);
  await page.getByRole("button", { name: "Previous month" }).click();
  await page.getByRole("button", { name: "Previous month" }).click();
  await page.getByRole("button", { name: "5 October 2026, has a note" }).click();
  await expect(page.locator(".calendar")).toBeHidden();
  await expect(note(page, "2026-10-05")).toBeInViewport();
  await expect(note(page, "2026-10-05")).toHaveClass(/flash/);
  await page.locator("#calendar-btn").click();
  await page.locator(".calendar .today-btn").click();
  await expect(note(page, TODAY)).toBeInViewport();

  // A date the filter hides: the filter gives way.
  await period(page).selectOption("This week");
  await page.locator("#calendar-btn").click();
  await page.locator('.cal-day[data-date="2026-12-16"]').click();
  await expect(period(page)).toHaveValue("");
  await expect(note(page, "2026-12-16")).toBeInViewport();
});

test("writing on an empty past date files it in order", async ({ page }) => {
  await open(page, SAMPLE);
  await page.locator("#calendar-btn").click();
  await page.locator('.cal-day[data-date="2026-12-18"]').click();
  await page.keyboard.type("Late entry");
  await expect.poll(() => storedText(page, "2026-12-18")).toBe("Late entry");
  await page.keyboard.press("Escape");
  expect(await visibleDates(page)).toEqual([TODAY, "2026-12-22", "2026-12-19", "2026-12-18", "2026-12-16"]);
});

test("filters the timeline by week, month and range", async ({ page }) => {
  await open(page, SAMPLE);
  await period(page).selectOption("This week");
  expect(await visibleDates(page)).toEqual([TODAY, "2026-12-22"]);
  await expect(page.locator(".month")).toHaveCount(0);
  await page.getByRole("button", { name: "Previous week" }).click();
  await expect(page.getByRole("heading", { name: "14–20 December" })).toBeVisible();
  await expect(period(page)).toHaveValue("week:2026-12-14");
  expect(await visibleDates(page)).toEqual(["2026-12-19", "2026-12-16"]);
  await page.getByRole("button", { name: "Previous week" }).click();
  await expect(page.getByText("No notes in this period.")).toBeVisible();
  await page.goBack();
  expect(await visibleDates(page)).toEqual(["2026-12-19", "2026-12-16"]);
  await page.getByRole("button", { name: "Next week" }).click();
  await expect(page).toHaveURL(/#timeline\/week$/);

  await period(page).selectOption("Previous month");
  await expect(page.getByRole("heading", { name: "November 2026" })).toBeVisible();
  await page.getByRole("button", { name: "Previous month" }).click();
  expect(await visibleDates(page)).toEqual(["2026-10-05"]);

  await period(page).selectOption("Custom range");
  await page.locator('.period input[aria-label="From"]').fill("2026-10-01");
  await expect(page.locator(".month-toggle")).toHaveCount(2);
  expect(await visibleDates(page)).toEqual([TODAY, "2026-12-22", "2026-12-19", "2026-12-16", "2026-10-05"]);
  await page.locator('.period input[aria-label="To"]').fill("2026-09-01");
  await expect(page.getByRole("alert")).toHaveText("The first date is after the last one.");
  await period(page).selectOption("All time");
  await expect(page.locator(".month")).toHaveCount(3);
});

test("old links to the weekly view still work", async ({ page }) => {
  await open(page, SAMPLE, "#weekly/2026-12-14");
  await expect(page).toHaveURL(/#timeline\/week:2026-12-14$/);
  expect(await visibleDates(page)).toEqual(["2026-12-19", "2026-12-16"]);
});

test("midnight: text stays with the day it was written on", async ({ page }) => {
  await open(page);
  await page.keyboard.type("before midnight");
  await page.clock.setFixedTime("2026-12-26T00:00:10+05:30");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(note(page, "2026-12-26").getByRole("heading")).toHaveAccessibleName("Today, 26 December");
  await expect(note(page, TODAY).getByRole("heading")).toHaveAccessibleName("Yesterday, 25 December");
  await expect(editorOf(page, TODAY)).toBeFocused();
  await page.keyboard.type(" and after");
  await expect.poll(() => storedText(page, TODAY)).toBe("before midnight and after");
  expect(await stored(page, "2026-12-26")).toBeNull();
});

test("midnight: an empty line moves on to the new day", async ({ page }) => {
  await open(page);
  await page.clock.setFixedTime("2027-01-01T00:00:10+05:30");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(editorOf(page, "2027-01-01")).toBeFocused();
  expect(await visibleDates(page)).toEqual(["2027-01-01"]);
});

test("a failed save says so, keeps the text and retries", async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const real = Storage.prototype.setItem;
    Storage.prototype.setItem = () => { throw new DOMException("full", "QuotaExceededError"); };
    Object.assign(window, { restore: () => (Storage.prototype.setItem = real) });
  });
  await page.keyboard.type("precious");
  await expect(page.locator("#save-status")).toContainText("Not saved");
  await page.locator('[data-view="topics"]').click();
  await page.locator('[data-view="timeline"]').click();
  await expect(editorOf(page, TODAY)).toHaveText("precious");
  await page.evaluate(() => (window as unknown as { restore(): void }).restore());
  await expect(page.locator("#save-status")).toHaveText(/^Saved/, { timeout: 7000 });
  expect(await storedText(page, TODAY)).toBe("precious");
});

test("shortcuts", async ({ page }) => {
  await open(page, SAMPLE);
  await page.keyboard.type("a");
  await page.keyboard.press("Control+Enter"); // editor's own line break
  await page.keyboard.type("b");
  await expect.poll(() => storedText(page, TODAY)).toBe("a  \nb");
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("searchbox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator("dialog.search")).toBeHidden();
  await page.locator('[data-view="topics"]').click();
  await expect(page.locator(".topics")).toBeVisible();
  await page.keyboard.press("Control+Enter");
  await expect(editorOf(page, TODAY)).toBeFocused();
});

test("typing or pasting [text](address) makes a link", async ({ page }) => {
  await open(page);
  const links = editorOf(page, TODAY).locator("a");
  await page.keyboard.type("see [the docs](https://a.b/x_(y)) now");
  await expect(links).toHaveText(["the docs"]);
  await expect(links).toHaveAttribute("href", "https://a.b/x_(y)");
  await expect.poll(() => storedText(page, TODAY)).toMatch(/^see \[the docs\]\(.*\) now$/);
  await page.keyboard.press("Escape");
  await expect(note(page, TODAY).locator("a")).toHaveText("the docs");
  await expect(note(page, TODAY).locator("a")).toHaveAttribute("href", "https://a.b/x_(y)");

  await note(page, TODAY).getByRole("button", { name: "Continue writing" }).click();
  await page.keyboard.press("Enter");
  await page.evaluate(() => navigator.clipboard.writeText("a [one](https://a.b/1) and [two](example.com/2) end"));
  await page.keyboard.press("Control+v");
  await expect(links).toHaveText(["the docs", "one", "two"]);
  await expect(links.nth(2)).toHaveAttribute("href", "https://example.com/2");
  await page.keyboard.press("Enter");
  await page.keyboard.type("[bad](javascript:alert) ![img](https://a.b/p.png) `[code](https://a.b)`");
  await expect(links.filter({ hasText: /^(bad|img|code)$/ })).toHaveCount(0);
});

test("note text is never run as HTML", async ({ page }) => {
  await open(page, { "2026-12-22": "<img src=x onerror=\"document.title='pwned'\"> [x](javascript:alert(1))\n\n<script>document.title='pwned'</script>" });
  await expect(note(page, "2026-12-22")).toContainText("onerror");
  await expect(note(page, "2026-12-22").locator("img, script, a")).toHaveCount(0);
  await expect(page).toHaveTitle("Notes");
});
