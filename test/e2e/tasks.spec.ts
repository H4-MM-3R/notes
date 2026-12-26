import type { Page } from "@playwright/test";
import { fakeServer } from "../fakes";
import { device, editorOf, expect, note, open, storedText, test, TODAY } from "./helpers";

const LEARNING = "#learning\n\nTCP congestion control regulates network traffic.\n\n- [ ] Understand TCP Cubic.\n\n- [x] Study DNS resolution.";
const NOTES = {
  "2026-12-24": LEARNING,
  "2026-12-23": "- [ ] Build a DNS resolver. #project\n  - [x] Understand the format.\n  - [ ] Serialize queries.\n\nA plain line. #project",
  "2024-02-29": "- [ ] Investigate copy-on-write. #learning\n- [ ] Untagged and old",
};
const box = (page: Page, name: string) => page.locator("#view").getByRole("checkbox", { name });
const go = (page: Page, view: string) => page.locator(`[data-view="${view}"]`).click();
const openList = (page: Page) => page.locator('.todos [data-list="open"]');
const completed = (page: Page) => page.getByRole("button", { name: /^Completed/ });

test("one task, checked and reopened from every view", async ({ page }) => {
  await open(page, { "2026-12-24": LEARNING });
  await expect(note(page, "2026-12-24").getByRole("checkbox")).toHaveCount(2);

  await go(page, "topics");
  await expect(page.locator(".chip")).toHaveText(["All", "#learning 3"]);
  await expect(page.locator(".entry-text")).toHaveText(["TCP congestion control regulates network traffic.", "Understand TCP Cubic.", "Study DNS resolution."]);
  await expect(page.locator(".entry").first().getByRole("checkbox")).toHaveCount(0);
  await box(page, "Understand TCP Cubic.").check();
  await expect(page).toHaveURL(/#topics$/); // no navigation
  expect(await storedText(page, "2026-12-24")).toBe(LEARNING.replace("[ ]", "[x]"));

  await go(page, "todos");
  await expect(page.getByText("No open tasks.")).toBeVisible();
  await expect(completed(page)).toHaveText("Completed (2)");
  await completed(page).click();
  await box(page, "Understand TCP Cubic.").uncheck();
  await expect(openList(page).locator(".entry")).toHaveText(/Understand TCP Cubic\. #learning/);
  expect(await storedText(page, "2026-12-24")).toBe(LEARNING);

  await go(page, "timeline");
  await expect(box(page, "Understand TCP Cubic.")).not.toBeChecked();
  await box(page, "Understand TCP Cubic.").check();
  await expect(note(page, "2026-12-24").locator(".tiptap")).toHaveCount(0); // didn't start editing
  await page.keyboard.press("Control+k");
  await page.keyboard.type("cubic");
  const hit = page.locator("dialog").getByRole("checkbox", { name: "Understand TCP Cubic." });
  await expect(hit).toBeChecked();
  await hit.uncheck();
  await expect(hit).not.toBeChecked();
  await expect(page.locator("dialog mark")).toHaveText("Cubic");
  await page.keyboard.press("Escape");
  await expect(box(page, "Understand TCP Cubic.")).not.toBeChecked();
  await page.reload();
  expect(await storedText(page, "2026-12-24")).toBe(LEARNING);
});

test("todos shows open tasks of every date, filters them and leads to the source", async ({ page }) => {
  await open(page, NOTES, "#todos");
  await expect(page.locator(".todos-head")).toContainText("5 remaining");
  await expect(openList(page).locator(".source")).toHaveText(["24 Dec", "23 Dec", "23 Dec", "29 Feb 2024", "29 Feb 2024"]);
  await expect(openList(page).locator(".entry").nth(2)).toContainText("Build a DNS resolver. #project ›");
  await expect(page.locator(".chip")).toHaveText(["All", "#learning 2", "#project 1", "Untagged 2"]);
  await page.locator(".chip", { hasText: "#learning" }).click();
  await expect(page.locator(".todos-head")).toContainText("2 remaining");
  await expect(completed(page)).toHaveText("Completed (1)");
  await page.locator(".chip", { hasText: "All" }).click();
  await page.locator(".chip", { hasText: "Untagged" }).click();
  await expect(openList(page).locator(".entry-text")).toHaveText(["Serialize queries.", "Untagged and old"]);
  await page.getByRole("button", { name: /Newest first/ }).click();
  await expect(openList(page).locator(".entry-text")).toHaveText(["Untagged and old", "Serialize queries."]);
  await openList(page).locator(".source").first().click();
  const target = note(page, "2024-02-29").locator("li", { hasText: "Untagged and old" });
  await expect(target).toHaveClass(/flash/);
  await expect(target).toBeInViewport();
});

test("topics can show only notes or only tasks", async ({ page }) => {
  await open(page, NOTES, "#topics/project");
  await expect(page.locator(".entry")).toHaveCount(2);
  await page.getByRole("combobox", { name: "Show" }).selectOption("Tasks only");
  await expect(page.locator(".entry-text")).toHaveText("Build a DNS resolver. #project");
  await page.getByRole("combobox", { name: "Show" }).selectOption("Notes only");
  await expect(page.locator(".entry-text")).toHaveText("A plain line. #project");
});

test("focus stays useful when tasks move", async ({ page }) => {
  await open(page, NOTES, "#todos");
  await openList(page).getByRole("checkbox").nth(1).focus();
  await page.keyboard.press("Space");
  await expect(openList(page).getByRole("checkbox").nth(1)).toBeFocused();
  await expect(openList(page).getByRole("checkbox").nth(1)).toHaveAccessibleName("Serialize queries.");
  for (let i = 4; i > 0; i--) {
    await expect(openList(page).getByRole("checkbox")).toHaveCount(i);
    await page.keyboard.press("Space");
  }
  await expect(page.getByText("No open tasks.")).toBeVisible();
  await expect(page.locator(".todos :focus")).toHaveCount(1);
  await go(page, "timeline");
  await box(page, "Understand TCP Cubic.").focus();
  await page.keyboard.press("Space");
  await expect(box(page, "Understand TCP Cubic.")).toBeFocused();
});

test("typing makes tasks, also from list items, and they can be checked while editing", async ({ page }) => {
  await open(page);
  await page.keyboard.type("- one");
  await page.keyboard.press("Enter");
  await page.keyboard.type("[ ] two #x");
  await page.keyboard.press("Enter");
  await page.keyboard.type("three");
  await expect.poll(() => storedText(page, TODAY)).toBe("- one\n\n- [ ] two #x\n- [ ] three");
  await editorOf(page, TODAY).getByRole("checkbox", { name: "two" }).check();
  await expect.poll(() => storedText(page, TODAY)).toBe("- one\n\n- [x] two #x\n- [ ] three");
  await page.keyboard.press("Control+z");
  await expect.poll(() => storedText(page, TODAY)).toBe("- one\n\n- [ ] two #x\n- [ ] three");
  await editorOf(page, TODAY).press("Control+a");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("- [x] straight away");
  await expect.poll(() => storedText(page, TODAY)).toBe("- [x] straight away");
});

test("adds tasks to today's note without disturbing it", async ({ page }) => {
  await open(page, NOTES, "#todos");
  await page.getByRole("button", { name: "Add task" }).click();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Add task" })).toBeFocused();
  expect(await storedText(page, TODAY)).toBeUndefined();
  await page.keyboard.press("Enter");
  await page.keyboard.type("First #home");
  await page.keyboard.press("Enter");
  await page.keyboard.type("- [ ] Second");
  await page.keyboard.press("Enter");
  expect(await storedText(page, TODAY)).toBe("- [ ] First #home\n- [ ] Second");
  await expect(openList(page).locator(".source").first()).toHaveText("25 Dec");
  await expect(page.locator(".chip", { hasText: "#home" })).toBeVisible();
});

test("a checkbox doesn't disturb unsaved typing in the same note", async ({ page }) => {
  await open(page, { [TODAY]: "- [ ] task\n\ntext" });
  await note(page, TODAY).getByRole("button", { name: "Continue writing" }).click();
  await page.keyboard.type(" typed");
  await page.keyboard.press("Control+k"); // saves
  await page.keyboard.type("task");
  await page.locator("dialog").getByRole("checkbox", { name: "task" }).check();
  await page.keyboard.press("Escape");
  expect(await storedText(page, TODAY)).toBe("- [x] task\n\ntext typed");
  await expect(editorOf(page, TODAY)).toBeFocused();
  await page.keyboard.type("!");
  await expect.poll(() => storedText(page, TODAY)).toBe("- [x] task\n\ntext typed!");
  for (let i = 0; i < 4; i++) await page.keyboard.press("Control+z");
  await expect.poll(() => storedText(page, TODAY)).toBe("- [x] task\n\ntext"); // undo still knows the typing
});

test("says so when a change can't be saved, and can retry", async ({ page }) => {
  await open(page, { "2026-12-24": "- [ ] a" }, "#todos");
  await page.evaluate(() => {
    const real = Storage.prototype.setItem;
    Storage.prototype.setItem = () => { throw new DOMException("full", "QuotaExceededError"); };
    Object.assign(window, { restore: () => (Storage.prototype.setItem = real) });
  });
  await box(page, "a").click();
  await expect(page.getByRole("alert")).toContainText("Could not update the task.");
  await expect(box(page, "a")).not.toBeChecked();
  await page.evaluate(() => (window as unknown as { restore(): void }).restore());
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByText("No open tasks.")).toBeVisible();
  expect(await storedText(page, "2026-12-24")).toBe("- [x] a");
});

test("another tab changed the note: finds the task, or leaves it alone", async ({ page }) => {
  await open(page, { "2026-12-24": "- [ ] a\n- [ ] b" }, "#todos");
  // Behind this page's back: no storage event reaches it.
  const behind = (text: string, updatedAt: number) => page.evaluate(([t, u]) => localStorage.setItem("notes:2026-12-24", JSON.stringify({ text: t, updatedAt: u })), [text, updatedAt] as const);
  await behind("new\n\n- [ ] b\n- [ ] a", 2000);
  await box(page, "a").click();
  await expect.poll(() => storedText(page, "2026-12-24")).toBe("new\n\n- [ ] b\n- [x] a");
  await behind("- [ ] b, reworded", 9e12);
  await box(page, "b").click();
  await expect(page.getByRole("alert")).toContainText("changed in the meantime");
  expect(await storedText(page, "2026-12-24")).toBe("- [ ] b, reworded");
  await expect(openList(page).locator(".entry-text")).toHaveText("b, reworded");
});

test("syncs checkboxes, also from offline, and a clash keeps both versions", async ({ browser }) => {
  const server = fakeServer({ "2026-12-24": { text: "- [ ] a\n- [ ] b", updatedAt: 1 } });
  const { page, context } = await device(browser, server);
  await go(page, "todos");
  await box(page, "a").click();
  await expect.poll(() => server.get("2026-12-24")?.text).toBe("- [x] a\n- [ ] b");
  await context.setOffline(true);
  await context.unroute("**/api/notes");
  await box(page, "b").click();
  await expect(page.locator("#save-status")).toContainText("Offline");
  server.set("2026-12-24", { text: "- [x] a\n- [ ] b and more", updatedAt: 9e12 });
  await context.setOffline(false);
  await context.route("**/api/notes", async (route) => {
    const q = route.request();
    const res = await server.handle(new Request(q.url(), { method: q.method(), headers: { authorization: q.headers().authorization }, body: q.postData() ?? undefined }));
    await route.fulfill({ status: res.status, body: await res.text() });
  });
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(openList(page).locator(".entry-text")).toHaveText("b and more");
  await go(page, "timeline");
  await expect(page.locator(".conflict")).toContainText("Another version of this day was kept");
  await expect(page.locator(".conflict").getByRole("checkbox").first()).toBeDisabled();
});

test("scratchpad tasks join only when they are moved to a day", async ({ page }) => {
  await open(page, {}, "#todos");
  await page.keyboard.press("Control+Shift+Period");
  await page.keyboard.type("- [ ] Temporary idea");
  await page.waitForTimeout(400);
  await expect(page.getByText("No open tasks.")).toBeVisible();
  await page.getByRole("button", { name: "Move to daily note" }).click();
  await page.getByRole("dialog", { name: "Move to daily note" }).getByRole("button", { name: "Move" }).click();
  await expect(openList(page).locator(".entry-text")).toHaveText("Temporary idea");
  expect(await storedText(page, TODAY)).toBe("- [ ] Temporary idea");
});
