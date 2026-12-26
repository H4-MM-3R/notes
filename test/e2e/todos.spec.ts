import type { Page } from "@playwright/test";
import { expect, note, open, storedText, test, TODAY } from "./helpers";

const NOTES = {
  "2026-12-24": "#buy\n\n- [ ] African Daisy\n- [ ] Regal Geranium\n\n#learning\n\n- [ ] Understand TCP.\n- [x] Study slow start.",
  "2026-12-20": "- [ ] Build a resolver. #learning #project\n  - [x] Understand the format.\n  - [ ] Serialize queries.",
  "2024-02-29": "- [ ] Renew licence",
};
const nav = (page: Page) => page.getByRole("navigation", { name: "Lists" });
const list = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const texts = (page: Page, name: string) => list(page, name).locator(".entry-text");
const tick = (page: Page, name: string, task: string) => list(page, name).getByRole("checkbox", { name: task }).click();
const current = (page: Page) => page.locator('.section-nav [aria-current="location"]');
const scroll = (page: Page) => page.evaluate(() => scrollY);
const settled = (page: Page) => page.waitForTimeout(600);

test("shows a list for each tag on one page, old tasks included, without dates or counts", async ({ page }) => {
  await open(page, NOTES, "#todos");
  await expect(nav(page).getByRole("link")).toHaveText(["Learning", "Buy", "Project", "General", "Completed"]);
  await expect(texts(page, "Learning")).toHaveText(["Understand TCP.", "Build a resolver. #project", "Serialize queries."]);
  await expect(texts(page, "Project")).toHaveText(["Build a resolver. #learning", "Serialize queries."]);
  await expect(list(page, "Project").locator("li li")).toHaveCount(1);
  await expect(texts(page, "General")).toHaveText(["Renew licence"]);
  await expect(page.locator(".todos")).not.toContainText(/remaining|Dec|2024|\(\d+\)/);
  await nav(page).getByRole("link", { name: "Buy" }).click();
  await settled(page);
  await expect(current(page)).toHaveText("Buy");
  await expect(page.locator(".section")).toHaveCount(5);
});

test("completing works across lists, can be undone, and doesn't move the page", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 420 }); // the text would shift here if the table of contents went
  await open(page, NOTES, "#todos/project");
  await settled(page);
  const [y, x] = [await scroll(page), (await list(page, "Project").boundingBox())!.x];
  await tick(page, "Project", "Build a resolver.");
  await expect(texts(page, "Project")).toHaveText(["Serialize queries."]); // under its parent's name
  await expect(list(page, "Project").locator(".context")).toHaveText("Build a resolver.");
  await expect(texts(page, "Learning")).toHaveText(["Understand TCP.", "Serialize queries."]);
  expect(await storedText(page, "2026-12-20")).toBe(NOTES["2026-12-20"].replace("[ ] Build", "[x] Build"));
  await tick(page, "Project", "Serialize queries.");
  await expect(list(page, "Project")).toContainText("No open tasks.");
  await expect(nav(page)).toBeVisible();
  expect((await list(page, "Project").boundingBox())!.x).toBe(x);
  expect(Math.abs((await scroll(page)) - y)).toBeLessThan(90); // only what the shorter lists took away
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(texts(page, "Project")).toHaveText(["Serialize queries."]);

  await nav(page).getByRole("link", { name: "Completed" }).click();
  await settled(page);
  await expect(list(page, "Completed").getByRole("checkbox", { name: "Build a resolver." })).toHaveCount(1);
  await expect(list(page, "Completed").locator(".entry-text", { hasText: "Build" })).toHaveText("Build a resolver. #project");
  await expect(list(page, "Completed").locator("h3")).toHaveText(["Learning"]);
  await tick(page, "Completed", "Build a resolver.");
  await expect(texts(page, "Project")).toHaveText(["Build a resolver. #learning", "Serialize queries."]);
  await expect(texts(page, "Learning")).toHaveCount(3);
  await page.locator('[data-view="topics"]').click();
  await expect(page.getByRole("region", { name: "Project" })).toContainText("Build a resolver.");
});

test("an emptied list stays for this visit, where more can be added", async ({ page }) => {
  await open(page, NOTES, "#todos");
  await list(page, "Buy").getByRole("checkbox").first().focus();
  await page.keyboard.press("Space");
  await expect(list(page, "Buy").getByRole("checkbox", { name: "Regal Geranium" })).toBeFocused();
  await page.keyboard.press("Space");
  await expect(list(page, "Buy").getByRole("button", { name: "Add to Buy" })).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.type("Rose plant");
  await page.keyboard.press("Enter");
  await expect(texts(page, "Buy")).toHaveText(["Rose plant"]);
  await page.keyboard.type("Pots #garden");
  await page.keyboard.press("Enter");
  await expect(texts(page, "Buy")).toHaveText(["Rose plant", "Pots #garden"]);
  expect(await storedText(page, TODAY)).toBe("- [ ] Rose plant #buy\n- [ ] Pots #garden #buy");
  await expect(nav(page).getByRole("link")).toHaveText(["Learning", "Buy", "Garden", "Project", "General", "Completed"]);
  await tick(page, "Buy", "Rose plant");
  await tick(page, "Buy", "Pots");
  await expect(list(page, "Buy").getByRole("textbox")).toBeVisible(); // stays put while clicking around
  await expect(list(page, "Garden")).toContainText("No open tasks.");
  await page.locator('[data-view="timeline"]').click();
  await expect(note(page, TODAY).getByRole("checkbox", { name: "Rose plant" })).toBeChecked();
  await page.locator('[data-view="todos"]').click();
  await expect(nav(page).getByRole("link")).toHaveText(["Learning", "Project", "General", "Completed"]);
  const add = list(page, "General").getByRole("button", { name: "Add to General" });
  await add.click();
  await expect(list(page, "General").getByRole("textbox")).toBeFocused();
  await add.click();
  await expect(list(page, "General").getByRole("textbox")).toBeHidden();
});

test("adding keeps what today's note has, and makes new lists", async ({ page }) => {
  await open(page, { ...NOTES, [TODAY]: "#work\n\nSome text" }, "#todos");
  const add = page.getByRole("button", { name: "Add task", exact: true });
  await add.click();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(add).toBeFocused();
  expect(await storedText(page, TODAY)).toBe("#work\n\nSome text");
  await page.keyboard.press("Enter");
  await page.keyboard.type("A monitor #wishlist");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Call back");
  await page.keyboard.press("Enter");
  expect(await storedText(page, TODAY)).toBe("#work\n\nSome text\n\n---\n\n- [ ] A monitor #wishlist\n- [ ] Call back");
  await expect(texts(page, "Wishlist")).toHaveText(["A monitor"]);
  await expect(texts(page, "General")).toHaveText(["Call back", "Renew licence"]);
  // A failed save keeps the text.
  await page.evaluate(() => void (Storage.prototype.setItem = () => { throw new DOMException("full", "QuotaExceededError"); }));
  await list(page, "General").getByRole("button", { name: "Add to General" }).click();
  await page.keyboard.type("precious");
  await page.keyboard.press("Enter");
  await expect(list(page, "General")).toContainText("Your text is still here.");
  await expect(list(page, "General").getByRole("textbox")).toHaveValue("precious");
});

test("leads to the source and back", async ({ page }) => {
  await open(page, NOTES, "#todos/project");
  await settled(page);
  const y = await scroll(page);
  const entry = list(page, "Project").locator(".list-entry", { hasText: "Serialize" });
  await entry.hover();
  await entry.getByRole("button", { name: /^Open in its note, 20 December 2026/ }).click();
  await expect(note(page, "2026-12-20").locator("li li", { hasText: "Serialize" })).toHaveClass(/flash/);
  await page.goBack();
  await expect.poll(() => scroll(page)).toBe(y);
  await expect(current(page)).toHaveText("Project");
  await list(page, "Project").getByRole("link", { name: "#learning" }).click(); // tags lead to Topics
  await expect(page).toHaveURL(/#topics$/);
  await expect(page.getByRole("region", { name: "Learning" })).toBeVisible();
});

test("one list needs no table of contents, none says how to start", async ({ page }) => {
  await open(page, { "2026-12-24": "- [ ] a #general\n- [x] b" }, "#todos");
  await expect(nav(page)).toHaveCount(0);
  await expect(list(page, "General (general)")).toBeVisible(); // not the untagged list
  await expect(list(page, "Completed")).toBeVisible();
  await expect(texts(page, "Completed")).toHaveCount(0); // folded
  await tick(page, "General (general)", "a");
  await page.reload();
  await expect(page.locator(".todos")).toContainText("No open tasks.");
  await page.evaluate(() => localStorage.removeItem("notes:2026-12-24"));
  await page.reload();
  await expect(page.locator(".todos")).toContainText("No tasks yet.");
});

test("on a phone: jumps through the same sheet, and the notice stays clear of it", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await open(page, NOTES, "#todos");
  await expect(nav(page)).toBeHidden();
  const jump = page.getByRole("button", { name: /^Jump to list/ });
  await jump.click();
  await page.getByRole("dialog", { name: "Jump to list" }).getByRole("link", { name: "Project" }).click();
  await settled(page);
  await expect(jump).toContainText("Project");
  await expect(list(page, "Project")).toBeInViewport();
  await tick(page, "Project", "Serialize queries.");
  const box = (await page.locator(".bottom-notice").boundingBox())!;
  expect(box.y + box.height).toBeLessThan((await jump.boundingBox())!.y);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});
