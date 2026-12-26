import { fakeServer } from "../fakes";
import { device, editorOf, expect, note, storedText, test, TODAY } from "./helpers";

const wake = (page: import("@playwright/test").Page) => page.evaluate(() => window.dispatchEvent(new Event("online")));

test("a note written on one device shows up on another, and updates topics", async ({ browser }) => {
  const server = fakeServer();
  const [a, b] = await Promise.all([device(browser, server), device(browser, server)]);
  await expect(a.page.locator("#sync-btn")).toHaveText("Synced ✓");
  await a.page.keyboard.type("shared #topic");
  await expect.poll(() => server.get(TODAY)?.text).toBe("shared #topic");
  await wake(b.page);
  await expect(note(b.page, TODAY).locator(".note-body")).toHaveText("shared #topic");
  await b.page.locator('[data-view="topics"]').click();
  await expect(b.page.locator(".section-head > h2")).toHaveText(["Topic"]);
});

test("offline edits and deletions sync after reconnecting", async ({ browser }) => {
  const server = fakeServer({ "2026-12-22": { text: "keep", updatedAt: 1 }, "2026-12-21": { text: "remove", updatedAt: 1 } });
  const { page, context } = await device(browser, server);
  await expect(note(page, "2026-12-21")).toBeVisible();
  await context.unroute("**/api/notes");
  await context.route("**/api/notes", (r) => r.abort());
  await page.keyboard.type("written offline");
  await note(page, "2026-12-22").getByText("keep").click();
  await page.keyboard.press("End");
  await page.keyboard.type("ing");
  await note(page, "2026-12-21").getByText("remove").click();
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Backspace");
  await expect.poll(() => storedText(page, "2026-12-21")).toBe("");
  await expect(page.locator("#save-status")).toContainText("Offline");
  await context.unroute("**/api/notes");
  await context.route("**/api/notes", async (route) => {
    const q = route.request();
    const res = await server.handle(new Request(q.url(), { method: q.method(), headers: { authorization: q.headers().authorization }, body: q.postData() ?? undefined }));
    await route.fulfill({ status: res.status, body: await res.text() });
  });
  await wake(page);
  await expect.poll(() => [TODAY, "2026-12-22", "2026-12-21"].map((d) => server.get(d)?.text)).toEqual(["written offline", "keeping", ""]);
  await expect(page.locator("#sync-btn")).toHaveText("Synced ✓");
});

test("a remote change never replaces unsaved typing and both versions survive", async ({ browser }) => {
  const server = fakeServer({ [TODAY]: { text: "base", updatedAt: 1 } });
  const { page } = await device(browser, server);
  await expect(note(page, TODAY).locator(".note-body")).toHaveText("base");
  server.set(TODAY, { text: "from my phone", updatedAt: Date.parse("2026-12-24T19:00:00Z") });
  await page.keyboard.type(" plus laptop"); // the cursor went to the end of the note that arrived
  await wake(page);
  await expect.poll(() => server.get(TODAY)?.text).toBe("base plus laptop");
  await expect(editorOf(page, TODAY)).toHaveText("base plus laptop");
  await expect(page.locator(".conflict")).toContainText("from my phone");
  await expect(page.locator(".notice")).toContainText("edited in two places");
  await page.getByRole("button", { name: "Add to note" }).click();
  await expect(page.locator(".conflict")).toHaveCount(0);
  await expect.poll(() => server.get(TODAY)?.text).toBe("base plus laptop\n\nfrom my phone");
  await expect(editorOf(page, TODAY).locator("p")).toHaveText(["base plus laptop", "from my phone"]);
});

test("a remote update keeps the cursor in an open, unchanged note", async ({ browser }) => {
  const server = fakeServer({ [TODAY]: { text: "one two", updatedAt: 1 } });
  const { page } = await device(browser, server);
  await expect(note(page, TODAY).locator(".note-body")).toHaveText("one two");
  await expect(editorOf(page, TODAY)).toBeFocused();
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowLeft");
  server.set(TODAY, { text: "one two three", updatedAt: 5 });
  await wake(page);
  await expect(editorOf(page, TODAY)).toHaveText("one two three");
  await page.keyboard.type("X");
  await expect.poll(() => storedText(page, TODAY)).toBe("oneX two three");
});

test("two tabs of one browser stay in step", async ({ browser }) => {
  const { page, context } = await device(browser, fakeServer());
  const other = await context.newPage();
  await other.clock.setFixedTime("2026-12-25T01:00:00+05:30");
  await other.goto("/");
  await page.bringToFront();
  await editorOf(page, TODAY).click();
  await page.keyboard.type("first tab");
  await expect(note(other, TODAY).locator(".note-body")).toHaveText("first tab");
});
