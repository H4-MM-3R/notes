import type { Page } from "@playwright/test";
import { fakeServer } from "../fakes";
import { device, editorOf, expect, open, storedText, test, TODAY } from "./helpers";

const dialog = (page: Page) => page.getByRole("dialog", { name: /^(Add|Edit) link$/ });
const field = (page: Page, name: "Text" | "Address") => dialog(page).getByRole("textbox", { name });
const text = (page: Page) => storedText(page, TODAY);
const start = async (page: Page, note?: string) => {
  await open(page, note === undefined ? {} : { [TODAY]: note });
  await page.keyboard.press("Alt+n");
};

test("a new link asks for its text and its address", async ({ page }) => {
  await start(page);
  await page.keyboard.type("see ");
  await page.keyboard.press("Control+Shift+k");
  await expect(field(page, "Text")).toBeFocused();
  await page.keyboard.type("the docs");
  await page.keyboard.press("Enter"); // on to the address
  await expect(field(page, "Address")).toBeFocused();
  await page.keyboard.type("not an address");
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toContainText("That isn't an address");
  await field(page, "Address").fill("example.com/a");
  await page.waitForTimeout(500); // the note is saved meanwhile
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toHaveCount(0);
  await expect(editorOf(page, TODAY)).toBeFocused();
  await page.keyboard.type(" today");
  await expect.poll(() => text(page)).toBe("see [the docs](https://example.com/a) today");
  await page.reload();
  await expect(page.locator('a[href="https://example.com/a"]')).toHaveText("the docs");
});

test("without a text, the link shows its address", async ({ page }) => {
  await start(page);
  await page.keyboard.press("Control+Shift+k");
  await field(page, "Address").fill("https://a.b/c");
  await dialog(page).getByRole("button", { name: "Add" }).click();
  await expect(editorOf(page, TODAY).locator("a")).toHaveText("https://a.b/c");
  await expect.poll(() => text(page)).toContain("https://a.b/c");
});

test("selected text is filled in, and keeps its formatting unless it is changed", async ({ page }) => {
  await start(page, "some **bold** words");
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+Shift+k");
  await expect(field(page, "Text")).toHaveValue("some bold words");
  await expect(field(page, "Address")).toBeFocused();
  await page.keyboard.type("a.b");
  await page.keyboard.press("Enter");
  await expect(editorOf(page, TODAY).locator("a strong")).toHaveText("bold");
  await page.keyboard.press("Control+z");
  await expect.poll(() => text(page)).toBe("some **bold** words");
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+Shift+k");
  await field(page, "Text").fill("other");
  await field(page, "Address").fill("a.b");
  await page.keyboard.press("Enter");
  await expect.poll(() => text(page)).toBe("[other](https://a.b)");
});

test("a link can be changed, removed, or left alone", async ({ page }) => {
  await start(page, "go to [here](https://a.b/x)");
  const reopen = async () => {
    await page.keyboard.press("Control+Shift+k");
    await expect(field(page, "Text")).toHaveValue(/here/);
  };
  await page.keyboard.press("ArrowLeft");
  await reopen();
  await expect(field(page, "Address")).toHaveValue("https://a.b/x");
  await field(page, "Text").fill("lost");
  await page.keyboard.press("Escape");
  await expect(editorOf(page, TODAY)).toBeFocused();
  expect(await text(page)).toBe("go to [here](https://a.b/x)");
  await reopen();
  await field(page, "Text").fill("over here");
  await page.keyboard.press("Enter");
  await expect.poll(() => text(page)).toBe("go to [over here](https://a.b/x)");
  await page.keyboard.press("ArrowLeft");
  await reopen();
  await field(page, "Address").fill("c.d");
  await page.keyboard.press("Enter");
  await expect.poll(() => text(page)).toBe("go to [over here](https://c.d)");
  await reopen();
  await dialog(page).getByRole("button", { name: "Remove link" }).click();
  await expect.poll(() => text(page)).toBe("go to over here");
});

test("several blocks are linked without a text field", async ({ page }) => {
  await start(page, "one\n\ntwo");
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+Shift+k");
  await expect(field(page, "Text")).toHaveCount(0);
  await page.keyboard.type("a.b");
  await page.keyboard.press("Enter");
  await expect.poll(() => text(page)).toBe("[one](https://a.b)\n\n[two](https://a.b)");
});

test("brackets in the text survive saving", async ({ page }) => {
  await start(page);
  await page.keyboard.press("Control+Shift+k");
  await field(page, "Text").fill("a [1] and ] b");
  await field(page, "Address").fill("https://a.b/x_(y)");
  await page.keyboard.press("Enter");
  await expect.poll(() => text(page)).toContain("a.b");
  await page.reload();
  await expect(page.locator(".note a")).toHaveText("a [1] and ] b");
  await expect(page.locator(".note a")).toHaveAttribute("href", "https://a.b/x_(y)");
});

test("a change synced while the window is open doesn't misplace the link", async ({ browser }) => {
  const server = fakeServer({ [TODAY]: { text: "first\n\nsee here", updatedAt: 1 } });
  const { page } = await device(browser, server);
  await page.keyboard.press("Alt+n");
  await page.keyboard.press("Control+Shift+ArrowLeft");
  await page.keyboard.press("Control+Shift+k");
  await expect(field(page, "Text")).toHaveValue("here");
  server.set(TODAY, { text: "first, and longer\n\nsee here", updatedAt: 5 });
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByText("first, and longer")).toBeVisible();
  await field(page, "Address").fill("a.b");
  await page.keyboard.press("Enter");
  await expect.poll(() => text(page)).toBe("first, and longer\n\nsee [here](https://a.b)");
});

test("works in the scratchpad", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Control+Shift+Period");
  await page.keyboard.press("Control+Shift+k");
  await page.keyboard.type("docs");
  await page.keyboard.press("Tab");
  await page.keyboard.type("a.b");
  await page.keyboard.press("Enter");
  await expect(page.locator(".scratchpad .tiptap a")).toHaveText("docs");
  await page.keyboard.type("!");
  await expect(page.locator(".scratchpad .tiptap")).toHaveText("docs!");
});

test("the window fits a phone", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await start(page, "[a](https://a.b)");
  await page.keyboard.press("Control+Shift+k");
  const box = (await dialog(page).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(360);
  expect(await dialog(page).evaluate((e) => [e.scrollWidth - e.clientWidth, e.scrollHeight - e.clientHeight])).toEqual([0, 0]);
});
