import type { Page } from "@playwright/test";
import { fakeServer } from "../fakes";
import { device, editorOf, expect, note, open, SAMPLE, storedText, test, TODAY, visibleDates } from "./helpers";

const pad = (page: Page) => page.getByRole("dialog", { name: "Scratchpad" });
const editor = (page: Page) => pad(page).getByRole("textbox", { name: "Scratchpad" });
const padText = (page: Page) => page.evaluate(() => (JSON.parse(localStorage.getItem("notes-scratchpad") ?? "null") as { text: string } | null)?.text);
const toggle = (page: Page) => page.keyboard.press("Control+Shift+Period");
const setPad = (page: Page, text: string) =>
  page.addInitScript((t) => {
    if (!sessionStorage.getItem("pad")) localStorage.setItem("notes-scratchpad", JSON.stringify({ text: t, updatedAt: 1000 }));
    sessionStorage.setItem("pad", "1");
  }, text);
const paste = async (page: Page, text: string, key = "Control+v") => {
  await page.evaluate((t) => navigator.clipboard.writeText(t), text);
  await page.keyboard.press(key);
};
const message = (page: Page) => page.locator(".pad-message");
const moveDialog = (page: Page) => page.getByRole("dialog", { name: "Move to daily note" });

test("captures at once, over any view, and gives the page back as it was", async ({ page }) => {
  await open(page, SAMPLE, "#timeline/month");
  await note(page, "2026-12-16").getByText("Dynamo").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" unsaved");
  const width = (await page.locator("#view").boundingBox())!.width;
  await toggle(page);
  await page.keyboard.type("right away");
  expect((await page.locator("#view").boundingBox())!.width).toBe(width);
  await expect(pad(page).getByRole("status").first()).toHaveText("Saved locally");
  await toggle(page);
  await expect(pad(page)).toBeHidden();
  await expect(page).toHaveURL(/#timeline\/month$/);
  await expect(editorOf(page, "2026-12-16")).toBeFocused();
  await page.keyboard.type("!");
  await expect.poll(() => storedText(page, "2026-12-16")).toBe("Read the Dynamo paper. #read unsaved!");

  // The cursor is where it was, also from Topics and from the button.
  await page.locator('[data-view="topics"]').click();
  await page.getByRole("button", { name: "Scratchpad" }).click();
  await page.keyboard.type(" again");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Scratchpad" })).toBeFocused();
  await page.reload();
  await toggle(page);
  await expect(editor(page)).toHaveText("right away again");
});

test("opens from search, and Escape works in layers", async ({ page }) => {
  await open(page, SAMPLE);
  await page.keyboard.press("Control+k");
  await toggle(page);
  await expect(page.locator("dialog.search")).toBeHidden();
  await page.keyboard.type("x");
  await pad(page).getByRole("button", { name: "Expand scratchpad" }).click();
  await expect(editor(page)).toHaveText("x");
  await pad(page).getByRole("button", { name: "Move to daily note" }).click();
  await expect(moveDialog(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(moveDialog(page)).toBeHidden();
  await expect(pad(page)).toHaveClass(/expanded/);
  await page.keyboard.press("Escape");
  await expect(pad(page)).not.toHaveClass(/expanded/);
  await page.keyboard.press("Escape");
  await expect(pad(page)).toBeHidden();
});

test("stays out of the timeline, topics, search, calendar and exports, and stores nothing when empty", async ({ page }) => {
  await open(page, SAMPLE);
  await toggle(page);
  await toggle(page);
  expect(await padText(page)).toBeUndefined();
  await toggle(page);
  await page.keyboard.type("zebra #hidden");
  await expect.poll(() => padText(page)).toBe("zebra #hidden");
  await toggle(page);
  expect(await visibleDates(page)).toEqual([TODAY, "2026-12-22", "2026-12-19", "2026-12-16"]);
  await page.keyboard.press("Control+k");
  await page.keyboard.type("zebra");
  await expect(page.getByText("Nothing matches.")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.locator("#menu-btn").click();
  await page.locator("#copy-agent").click();
  await expect(page.locator("#copy-agent")).toHaveText("Copied 3d");
  expect(await page.evaluate(() => navigator.clipboard.readText())).not.toContain("zebra");
  await page.keyboard.press("Escape");
  await page.locator('[data-view="topics"]').click();
  await expect(page.locator(".section-head > h2")).toHaveText(["Learning", "Project", "Read"]);
});

test("survives midnight", async ({ page }) => {
  await open(page);
  await toggle(page);
  await page.keyboard.type("late idea");
  await page.clock.setFixedTime("2026-12-26T00:01:00+05:30");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(note(page, "2026-12-26")).toBeAttached();
  await expect(editor(page)).toHaveText("late idea");
  await expect.poll(() => padText(page)).toBe("late idea");
});

test("pastes markdown, code, plain text, and copies it all back", async ({ page }) => {
  await open(page);
  await toggle(page);
  const md = "## Notes\n\n- one\n  - two\n\n```ts\nif (a) {\n  b();\n}\n```";
  await paste(page, md);
  await expect(editor(page).locator("pre code")).toHaveText("if (a) {\n  b();\n}");
  await expect.poll(() => padText(page)).toBe(md);
  await pad(page).getByRole("button", { name: "Copy all" }).click();
  await expect(pad(page).getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(md);

  await editor(page).press("Control+a");
  await paste(page, "**raw**", "Control+Shift+v");
  await expect.poll(() => padText(page)).toBe("\\*\\*raw\\*\\*");
  await page.keyboard.press("Control+z");
  await expect.poll(() => padText(page)).toBe(md);

  await editor(page).press("Control+a");
  await paste(page, "def f():\n    return 1");
  await expect(editor(page).locator("pre")).toHaveText("def f():\n    return 1");
});

test("treats pasted HTML as untrusted and says when images are dropped", async ({ page }) => {
  await open(page);
  await toggle(page);
  await editor(page).evaluate((el) => {
    const data = new DataTransfer();
    data.setData("text/html", `<p style="color:red;font-family:Papyrus">Some <b>bold</b> text</p><img src="x" onerror="document.title='pwned'"><script>document.title='pwned'</script>`);
    data.setData("text/plain", "Some bold text");
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect.poll(() => padText(page)).toBe("Some **bold** text");
  await expect(message(page)).toContainText("Images and files can't be kept");
  await expect(editor(page).locator("img, script, [style*=color]")).toHaveCount(0);
  await expect(page).toHaveTitle("Notes");
});

test("moves only the selected paragraph to today", async ({ page }) => {
  await setPad(page, "keep this\n\nmove this\n\nkeep that");
  await open(page, { ...SAMPLE, [TODAY]: "existing" });
  await toggle(page);
  await editor(page).getByText("move this").click({ clickCount: 3 });
  await pad(page).getByRole("button", { name: "Move to daily note" }).click();
  await expect(moveDialog(page)).toContainText("Selected text · 1 block");
  await expect(moveDialog(page).getByLabel("To", { exact: false }).first()).toHaveValue(TODAY);
  await expect(editor(page).locator(".kept-selection")).toHaveText("move this");
  await moveDialog(page).getByLabel("Tags").fill("Project");
  await moveDialog(page).getByRole("button", { name: "Move" }).click();
  await expect(message(page)).toContainText("Moved to Today, 25 December.");
  expect(await storedText(page, TODAY)).toBe("existing\n\nmove this #project");
  expect(await padText(page)).toBe("keep this\n\nkeep that");
  await expect(editor(page).locator("p")).toHaveCount(2);
  await expect(note(page, TODAY)).toContainText("move this");
  await expect(editor(page)).toBeFocused();
});

test("copies a selection, then moves everything to an older day", async ({ page }) => {
  await setPad(page, "one\n\ntwo");
  await open(page, SAMPLE);
  await toggle(page);
  await editor(page).getByText("two").click({ clickCount: 3 });
  await pad(page).getByRole("button", { name: "Move to daily note" }).click();
  await moveDialog(page).getByRole("combobox").selectOption({ label: "Yesterday, 24 December" });
  await moveDialog(page).getByRole("button", { name: "Copy, keep original" }).click();
  await expect(message(page)).toContainText("Copied to Yesterday, 24 December.");
  expect(await storedText(page, "2026-12-24")).toBe("two");
  expect(await padText(page)).toBe("one\n\ntwo");

  await pad(page).getByRole("button", { name: "More scratchpad actions" }).click();
  await page.getByRole("button", { name: "Move all to daily note…" }).click();
  await expect(moveDialog(page)).toContainText("Everything · 2 blocks");
  await moveDialog(page).getByRole("combobox").selectOption({ label: "Another date…" });
  await moveDialog(page).getByRole("button", { name: "Move" }).click();
  await expect(moveDialog(page).getByRole("alert")).toHaveText("Choose a date.");
  await moveDialog(page).getByRole("textbox", { name: "Date" }).fill("2026-10-05");
  await moveDialog(page).getByRole("button", { name: "Move" }).click();
  await expect.poll(() => storedText(page, "2026-10-05")).toBe(`${SAMPLE["2026-10-05"]}\n\none\n\ntwo`);
  expect(await padText(page)).toBe("");
  await expect(editor(page)).toHaveText("");
});

test("adds to a note that is open with unsaved typing", async ({ page }) => {
  await setPad(page, "from the pad");
  await open(page);
  await page.keyboard.type("typing here");
  await toggle(page); // before the note's autosave
  await pad(page).getByRole("button", { name: "Move to daily note" }).click();
  await moveDialog(page).getByRole("button", { name: "Move" }).click();
  await expect(editorOf(page, TODAY).locator("p")).toHaveText(["typing here", "from the pad"]);
  await toggle(page);
  await expect(editorOf(page, TODAY)).toBeFocused();
  await page.keyboard.type("!"); // the cursor didn't move
  await expect.poll(() => storedText(page, TODAY)).toBe("typing here!\n\nfrom the pad");
});

test("a failed move removes nothing, and a half-done one completes once", async ({ page }) => {
  await setPad(page, "precious");
  await open(page, { [TODAY]: "existing" });
  await page.evaluate(() => {
    const real = Storage.prototype.setItem;
    const w = window as unknown as { refuse: RegExp | null };
    w.refuse = /^notes:/;
    Storage.prototype.setItem = function (k: string, v: string) {
      if (w.refuse?.test(k)) throw new DOMException("full", "QuotaExceededError");
      real.call(this, k, v);
    };
  });
  const refuse = (re: string | null) => page.evaluate((r) => void Object.assign(window, { refuse: r && new RegExp(r) }), re);
  const move = async () => {
    await pad(page).getByRole("button", { name: "Move to daily note" }).click();
    await moveDialog(page).getByRole("button", { name: "Move" }).click();
  };
  await toggle(page);
  await move();
  await expect(message(page)).toContainText("Nothing was removed.");
  expect([await storedText(page, TODAY), await padText(page)]).toEqual(["existing", "precious"]);

  await refuse("^notes-scratchpad$");
  await move();
  await expect(message(page)).toContainText("could not be removed yet");
  await expect(editor(page)).toHaveText("precious");
  await refuse(null);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(editor(page)).toHaveText("");
  expect([await storedText(page, TODAY), await padText(page)]).toEqual(["existing\n\nprecious", ""]);
});

test("finishes a move that was interrupted by closing the page", async ({ page }) => {
  await setPad(page, "text");
  await page.addInitScript(() => {
    if (sessionStorage.getItem("transfer")) return;
    sessionStorage.setItem("transfer", "1");
    localStorage.setItem("notes-scratchpad-transfer", JSON.stringify({
      id: "x", date: "2026-12-24", status: "pending", noteBefore: null,
      noteAfter: { text: "text", updatedAt: 2000 }, source: { before: 1000, after: { text: "", updatedAt: 2000 } },
    }));
  });
  await open(page);
  await expect(note(page, "2026-12-24")).toContainText("text");
  await toggle(page);
  await expect(message(page)).toContainText("Moved to Yesterday");
  expect(await padText(page)).toBe("");
  await page.reload();
  expect(await storedText(page, "2026-12-24")).toBe("text");
});

test("clearing can be undone, also after a reload and with new text", async ({ page }) => {
  await setPad(page, "old text");
  await open(page);
  await toggle(page);
  const menu = (item: string) => pad(page).getByRole("button", { name: "More scratchpad actions" }).click().then(() => page.getByRole("button", { name: item }).click());
  await menu("Clear scratchpad");
  await expect.poll(() => padText(page)).toBe("");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(editor(page)).toHaveText("old text");
  await menu("Clear scratchpad");
  await page.reload();
  await toggle(page);
  await page.keyboard.type("new text");
  await menu("Restore cleared text");
  await expect.poll(() => padText(page)).toBe("new text\n\nold text");
  const download = page.waitForEvent("download");
  await menu("Download Markdown");
  expect((await download).suggestedFilename()).toBe("scratchpad.md");
});

test("resizes by dragging and by keyboard, and remembers", async ({ page }) => {
  await open(page);
  await toggle(page);
  const width = async () => (await pad(page).boundingBox())!.width;
  expect(await width()).toBe(440);
  const grip = page.getByRole("separator", { name: "Resize scratchpad" });
  const box = (await grip.boundingBox())!;
  await page.mouse.move(box.x + 4, 300);
  await page.mouse.down();
  await page.mouse.move(700, 300, { steps: 3 });
  await page.mouse.up();
  expect(await width()).toBe(580);
  await grip.press("ArrowRight");
  expect(await width()).toBe(556);
  await page.reload();
  await toggle(page);
  expect(await width()).toBe(556);
});

test("syncs between devices, offline edits included, and keeps both on a conflict", async ({ browser }) => {
  const server = fakeServer();
  const a = await device(browser, server);
  await toggle(a.page);
  await a.page.keyboard.type("from A");
  await expect(pad(a.page).getByRole("status").first()).toHaveText("Saved");
  const b = await device(browser, server);
  await toggle(b.page);
  await expect(editor(b.page)).toHaveText("from A");

  await b.context.setOffline(true);
  await b.context.unroute("**/api/notes");
  await b.page.keyboard.type(" and offline B");
  await expect(pad(b.page).getByRole("status").first()).toHaveText("Saved locally · offline");
  await a.page.keyboard.type(", more A");
  await expect.poll(() => server.scratchpad()?.text).toBe("from A, more A");

  await b.context.setOffline(false);
  await b.context.route("**/api/notes", async (route) => {
    const q = route.request();
    const res = await server.handle(new Request(q.url(), { method: q.method(), headers: { authorization: q.headers().authorization }, body: q.postData() ?? undefined }));
    await route.fulfill({ status: res.status, body: await res.text() });
  });
  await b.page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(b.page.locator(".conflict")).toHaveCount(1);
  await b.page.getByRole("button", { name: "Add to scratchpad" }).click();
  await expect.poll(() => server.scratchpad()?.text).toMatch(/offline B[\s\S]*more A|more A[\s\S]*offline B/);
  expect(server.dates()).toEqual([]);
});

test("large and awkward content stays quick and intact", async ({ page }) => {
  await open(page);
  await toggle(page);
  const code = Array.from({ length: 1000 }, (_, i) => `${"  ".repeat(i % 5)}const value${i} = ${i};`).join("\n").trim();
  const mixed = Array.from({ length: 350 }, (_, i) => `## Part ${i}\n\nपाठ ${"word ".repeat(30).trim()} https://example.com/${"x".repeat(60)}\n\n- a\n  - b\n\n\`\`\`\n  code ${i}\n\`\`\``).join("\n\n");
  expect(mixed.length).toBeGreaterThan(95_000);
  const timing: Record<string, number> = {};
  for (const [name, text] of Object.entries({ code, mixed })) {
    await page.evaluate((t) => navigator.clipboard.writeText(t), text);
    await editor(page).press("Control+a");
    const start = Date.now();
    await page.keyboard.press("Control+v");
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r))));
    timing[`paste ${name} (${Math.round(text.length / 1000)} KB)`] = Date.now() - start;
    await expect.poll(async () => (await padText(page))?.length ?? 0).toBeGreaterThan(text.length * 0.95);
  }
  expect(await padText(page)).toBe(mixed.replace(/(https:\/\/\S+)/g, "[$1]($1)"));
  await toggle(page);
  const reopen = await page.evaluate(async () => {
    const t = performance.now();
    document.querySelector<HTMLElement>("#scratchpad-btn")!.click();
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
    return performance.now() - t;
  });
  timing["reopen with 100 KB"] = Math.round(reopen);
  console.log(JSON.stringify(timing));
  for (const ms of Object.values(timing)) expect(ms).toBeLessThan(3000);
});
