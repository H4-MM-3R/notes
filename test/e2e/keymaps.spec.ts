import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { editorOf, expect, note, open, SAMPLE, storedText, test, TODAY } from "./helpers";

const keymaps = (page: Page) => page.getByRole("dialog", { name: "Keyboard shortcuts" });
const row = (page: Page, id: string) => keymaps(page).locator(`[data-command="${id}"]`);
const recorder = (page: Page) => keymaps(page).locator(".recorder");
const view = (page: Page) => page.locator("#views [aria-current]");
/** Open the window, find a command, start recording and press something. */
const record = async (page: Page, id: string, keys: string) => {
  if (!(await keymaps(page).isVisible())) await page.keyboard.press("Control+/");
  await row(page, id).getByRole("button", { name: /shortcut of/ }).click();
  await expect(recorder(page)).toBeFocused();
  await page.keyboard.press(keys);
};
const TAGS = { ...SAMPLE, "2026-12-24": "- [ ] Daisy #buy\n- [ ] Cubic #learning\n- [ ] Licence\n- [x] old" };

test("gets around without a mouse, keeping what is open", async ({ page }) => {
  await open(page, TAGS);
  await page.keyboard.type("unsaved");
  await page.keyboard.press("Alt+2");
  await expect(view(page)).toHaveText("Topics");
  expect(await storedText(page, TODAY)).toBe("unsaved");
  const active = page.locator('.section-nav [aria-current="location"]');
  await expect(active).toHaveText("Learning");
  await page.keyboard.press("Alt+ArrowDown");
  await expect(active).toHaveText("Buy");
  await page.keyboard.press("Alt+ArrowUp");
  await expect(active).toHaveText("Learning");
  await expect(page.locator(".section")).toHaveCount(4);
  await page.keyboard.press("Alt+j");
  await expect(page.getByRole("dialog", { name: "Jump to topic" })).toBeVisible();
  await page.keyboard.press("Alt+3"); // not over an open window
  await expect(view(page)).toHaveText("Topics");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Alt+3");
  for (let i = 0; i < 9; i++) await page.keyboard.press("Alt+ArrowDown");
  await expect(active).toHaveText("Completed");
  await expect(page.locator('[data-key="~completed"] .list-entry')).toHaveCount(1); // unfolded
  await page.keyboard.press("Alt+c");
  await expect(page.locator(".calendar .today")).toBeFocused();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+Shift+Period");
  await page.keyboard.type("pad");
  await page.keyboard.press("Control+Shift+Period");
  await expect(view(page)).toHaveText("Todos");
  await page.keyboard.press("Alt+n");
  await expect(view(page)).toHaveText("Timeline");
  await expect(editorOf(page, TODAY)).toBeFocused();
  await page.keyboard.type("!");
  await expect.poll(() => storedText(page, TODAY)).toBe("unsaved!");
});

test("writing today creates nothing until something is written", async ({ page }) => {
  await open(page, SAMPLE, "#timeline/month:2026-10-01");
  await page.keyboard.press("Alt+n");
  await expect(editorOf(page, TODAY)).toBeFocused();
  await page.keyboard.press("Alt+t");
  await page.waitForTimeout(500);
  expect(await storedText(page, TODAY)).toBeUndefined();
});

test("formats text in the editor, with undo", async ({ page }) => {
  await open(page);
  const text = () => storedText(page, TODAY);
  await page.keyboard.type("Understand TCP");
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+b");
  await expect.poll(text).toBe("**Understand TCP**");
  await page.keyboard.press("Control+i");
  await expect.poll(text).toBe("***Understand TCP***");
  await page.keyboard.press("Control+b");
  await page.keyboard.press("Control+i");
  await page.keyboard.press("Control+e");
  await expect.poll(text).toBe("`Understand TCP`");
  await page.keyboard.press("Control+e");
  await page.keyboard.press("Control+Shift+Digit9");
  await expect.poll(text).toBe("- [ ] Understand TCP");
  await page.keyboard.press("Control+Shift+Digit8");
  await expect.poll(text).toBe("- Understand TCP");
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await expect.poll(text).toBe("Understand TCP");
  await page.keyboard.press("Control+Alt+2");
  await expect.poll(text).toBe("## Understand TCP");
  await page.keyboard.press("Control+Alt+0");
  await page.keyboard.press("End");
  await page.keyboard.type(" and ");
  await page.keyboard.press("Control+b"); // for what comes next
  await page.keyboard.type("BBR");
  await page.keyboard.press("Control+b");
  await page.keyboard.type(" now");
  await expect.poll(text).toBe("Understand TCP and **BBR** now");
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+Shift+k");
  await page.keyboard.type("example.com/x");
  await page.keyboard.press("Enter");
  await expect(editorOf(page, TODAY).locator("a").first()).toHaveAttribute("href", "https://example.com/x");
});

test("moves, copies and deletes list items through assigned keys", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("notes-keymap", JSON.stringify({ schemaVersion: 1, overrides: {
    "editor.moveUp": "Alt+Shift+ArrowUp", "editor.moveDown": "Alt+Shift+ArrowDown", "editor.duplicate": "Mod+Shift+D", "editor.remove": "Mod+Shift+X", "editor.toggleTask": "Mod+J" } })));
  await open(page, { [TODAY]: "text\n\n- [ ] a\n- [ ] b\n  - [ ] b1\n- [ ] c" });
  const text = () => storedText(page, TODAY);
  await page.keyboard.press("Alt+n"); // the cursor is at the end, in c
  await page.keyboard.press("Alt+Shift+ArrowUp");
  await expect.poll(text).toBe("text\n\n- [ ] a\n- [ ] c\n- [ ] b\n  - [ ] b1");
  await page.keyboard.press("Control+j");
  await page.keyboard.type("!");
  await expect.poll(text).toBe("text\n\n- [ ] a\n- [x] c!\n- [ ] b\n  - [ ] b1");
  await page.keyboard.press("Alt+Shift+ArrowDown");
  await page.keyboard.press("Alt+Shift+ArrowDown"); // already last
  await page.keyboard.press("Control+Shift+d");
  await expect.poll(text).toBe("text\n\n- [ ] a\n- [ ] b\n  - [ ] b1\n- [x] c!\n- [x] c!");
  await page.keyboard.press("Control+Shift+x");
  await page.keyboard.press("Control+Shift+x");
  await expect.poll(text).toBe("text\n\n- [ ] a\n- [ ] b\n  - [ ] b1");
  await page.keyboard.press("Control+z");
  await expect.poll(text).toContain("c!");
});

test("only the editor being used is formatted, and typing elsewhere is left alone", async ({ page }) => {
  await open(page, TAGS);
  await page.keyboard.type("note");
  await page.keyboard.press("Control+Shift+Period");
  await page.keyboard.type("pad");
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+b");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("notes-scratchpad"))).toContain("**pad**");
  expect(await storedText(page, TODAY)).toBe("note");
  await page.keyboard.press("Control+Shift+Period");
  await page.keyboard.press("Control+k");
  await page.keyboard.type("dns 123?/");
  await page.keyboard.press("Alt+2");
  await page.keyboard.press("Control+b");
  await expect(page.getByRole("searchbox", { name: "Search notes" })).toHaveValue("dns 123?/");
  await page.getByRole("searchbox", { name: "Search notes" }).fill("dns");
  await expect(page.locator("dialog.search .source")).toHaveCount(2);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(page.locator("dialog.search .source").nth(1)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(note(page, "2026-10-05")).toBeInViewport();
});

test("adds a task to the list being read", async ({ page }) => {
  await open(page, TAGS, "#todos/buy");
  await page.waitForTimeout(500);
  await page.keyboard.press("Control+Shift+Enter");
  await page.keyboard.type("Rose plant");
  await page.keyboard.press("Enter");
  expect(await storedText(page, TODAY)).toBe("- [ ] Rose plant #buy");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Alt+1");
  await page.keyboard.press("Control+Shift+Enter");
  await expect(view(page)).toHaveText("Todos");
  await page.keyboard.type("Anything #new");
  await page.keyboard.press("Enter");
  expect(await storedText(page, TODAY)).toBe("- [ ] Rose plant #buy\n- [ ] Anything #new");
});

test("a changed shortcut works, the old one doesn't, and it stays changed", async ({ page }) => {
  await open(page);
  await page.keyboard.type("word");
  await page.keyboard.press("Control+/");
  await page.keyboard.type("bold");
  await expect(keymaps(page).locator("[data-command]")).toHaveCount(1);
  await record(page, "editor.bold", "Control+j");
  await expect(recorder(page)).toHaveText(/CtrlJ/);
  await keymaps(page).getByRole("button", { name: "Save" }).click();
  await expect(keymaps(page).getByRole("status")).toContainText("Bold is now Ctrl J.");
  await expect(row(page, "editor.bold")).toContainText("Changed");
  await page.keyboard.press("Escape");
  await expect(editorOf(page, TODAY)).toBeFocused(); // with its selection
  const text = () => storedText(page, TODAY);
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+b"); // neither the editor's own nor the browser's
  await page.waitForTimeout(500);
  expect(await text()).toBe("word");
  await page.keyboard.press("Control+j");
  await expect.poll(text).toBe("**word**");

  await page.reload();
  await page.keyboard.press("Alt+n");
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+j");
  await expect.poll(text).toBe("word");
  await page.keyboard.press("Control+/");
  await row(page, "editor.bold").getByRole("button", { name: /shortcut of/ }).click();
  await keymaps(page).getByRole("button", { name: /^Default/ }).click();
  await keymaps(page).getByRole("button", { name: "Save" }).click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+b");
  await expect.poll(text).toBe("**word**");
});

test("asks before taking a shortcut from something else, and recording runs nothing", async ({ page }) => {
  await open(page, SAMPLE);
  await record(page, "navigation.topics", "Control+k");
  await expect(keymaps(page)).toContainText("Ctrl K is assigned to “Search”.");
  await expect(page.locator("dialog.search")).toBeHidden();
  await page.keyboard.press("Escape"); // only the recording
  await expect(keymaps(page)).toBeVisible();
  await expect(row(page, "search.open")).toContainText("CtrlK");
  await record(page, "navigation.topics", "j");
  await expect(keymaps(page).getByRole("button", { name: "Save" })).toBeDisabled();
  await page.keyboard.press("Control+w");
  await expect(keymaps(page)).toContainText("most likely never reach the app");
  await page.keyboard.press("Control+k");
  await keymaps(page).getByRole("button", { name: "Reassign" }).click();
  await expect(row(page, "search.open")).toContainText("Not assigned");
  await expect(page.locator("#search-btn")).toHaveAttribute("title", "Search");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+k");
  await expect(view(page)).toHaveText("Topics");
  await expect(page.locator("dialog.search")).toBeHidden();

  await page.locator("#menu-btn").click(); // always reachable
  await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
  page.once("dialog", (d) => d.accept());
  await keymaps(page).getByRole("button", { name: "Reset all" }).click();
  await expect(row(page, "search.open")).toContainText("CtrlK");
  await expect(page.locator("#search-btn")).toHaveAttribute("title", "Search — Ctrl K");
  expect(await page.evaluate(() => localStorage.getItem("notes-keymap"))).toBeNull();
});

test("removes a shortcut, runs commands from the list, and finds them by key", async ({ page }) => {
  await open(page, TAGS);
  await page.keyboard.type("word");
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+/");
  await keymaps(page).getByRole("searchbox").fill("Control + Shift");
  await expect(row(page, "editor.taskList")).toBeVisible();
  await expect(row(page, "editor.bold")).toHaveCount(0);
  await keymaps(page).getByRole("searchbox").fill("quote");
  await row(page, "editor.blockquote").getByRole("button", { name: "Quote", exact: true }).click();
  await expect(keymaps(page)).toBeHidden();
  await expect.poll(() => storedText(page, TODAY)).toBe("> word");
  await page.keyboard.press("Alt+2");
  await page.keyboard.press("Control+/");
  await expect(row(page, "editor.bold").getByRole("button", { name: "Bold", exact: true })).toBeDisabled(); // nothing to format here
  await row(page, "navigation.todos").getByRole("button", { name: /shortcut of/ }).click();
  await keymaps(page).getByRole("button", { name: "Remove", exact: true }).click();
  await expect(row(page, "navigation.todos").getByRole("button", { name: /^Assign/ })).toBeFocused();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Alt+3");
  await expect(view(page)).toHaveText("Topics");
});

test("exports and imports", async ({ page }) => {
  await open(page);
  await record(page, "editor.bold", "Control+j");
  await keymaps(page).getByRole("button", { name: "Save" }).click();
  const [file] = await Promise.all([page.waitForEvent("download"), keymaps(page).getByRole("button", { name: "Export", exact: true }).click()]);
  const text = await readFile(await file.path(), "utf8");
  expect(JSON.parse(text)).toEqual({ schemaVersion: 1, overrides: { "editor.bold": "Mod+J" } });
  page.once("dialog", (d) => d.accept());
  await keymaps(page).getByRole("button", { name: "Reset all" }).click();
  const choose = (content: string) => keymaps(page).locator("input[type=file]").setInputFiles({ name: "k.json", mimeType: "application/json", buffer: Buffer.from(content) });
  await choose("{}");
  await expect(keymaps(page)).toContainText("Nothing was imported.");
  await choose(text);
  await expect(keymaps(page)).toContainText("Bold: Ctrl B → Ctrl J");
  await expect(row(page, "editor.bold")).toContainText("CtrlB");
  await keymaps(page).locator(".keymap-message").getByRole("button", { name: "Import" }).click();
  await expect(row(page, "editor.bold")).toContainText("CtrlJ");
});

test("Tab still moves between controls, and only indents in lists", async ({ page }) => {
  await open(page, { [TODAY]: "- a\n- b" });
  await page.keyboard.press("Alt+n");
  await page.keyboard.press("Tab");
  await expect.poll(() => storedText(page, TODAY)).toBe("- a\n  - b");
  await page.keyboard.press("Shift+Tab");
  await expect.poll(() => storedText(page, TODAY)).toBe("- a\n- b");
  await page.keyboard.press("Escape");
  const before = await page.evaluate(() => document.activeElement?.outerHTML);
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => document.activeElement?.outerHTML)).not.toBe(before);
});
