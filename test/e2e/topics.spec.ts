import type { Page } from "@playwright/test";
import { fakeServer } from "../fakes";
import { device, expect, note, open, storedText, test, type Notes } from "./helpers";

const filler = (tag: string, n: number) => Array.from({ length: n }, (_, i) => `${tag} entry ${i} #${tag}`).join("\n\n");
const NOTES: Notes = {
  "2026-12-24": `- [ ] African Daisy #buy #gardening\n- [ ] Regal Geranium #buy\n\n${filler("buy", 14)}`,
  "2026-12-14": `#useful-links\n\n[Take home](https://example.com)\n\n${filler("useful-links", 10)}`,
  "2026-12-12": `#companies\n\n- Ren AI\n- Ninebark\n  - HNSW graph\n\n${filler("companies", 20)}`,
  "2025-11-02": "Old company #companies\n\nlast words #zebra",
};
const nav = (page: Page) => page.getByRole("navigation", { name: "Topics" });
const section = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const current = (page: Page) => page.locator('.section-nav [aria-current="location"]');
const topOf = async (page: Page, name: string) => (await section(page, name).getByRole("heading", { name, exact: true }).boundingBox())!.y;
const settled = (page: Page) => page.waitForTimeout(700);

test("shows every topic on one page, with a table of contents that doesn't filter", async ({ page }) => {
  await open(page, NOTES, "#topics");
  const labels = ["Companies", "Buy", "Useful links", "Gardening", "Zebra"];
  await expect(nav(page).getByRole("link")).toHaveText(labels);
  await expect(page.locator(".section-head > h2")).toHaveText(labels);
  await expect(page.locator(".topics select, .topics .chip")).toHaveCount(0);
  await expect(current(page)).toHaveText("Companies");
  const url = page.url();
  const history = await page.evaluate(() => window.history.length);
  await nav(page).getByRole("link", { name: "Buy" }).click();
  await settled(page);
  expect(await topOf(page, "Buy")).toBeGreaterThan(50);
  expect(await topOf(page, "Buy")).toBeLessThan(110);
  await expect(current(page)).toHaveText("Buy");
  await expect(page.locator(".section-head > h2")).toHaveText(labels);
  expect([page.url(), await page.evaluate(() => window.history.length)]).toEqual([url, history]);
  // By keyboard, and a topic too close to the end to reach the top.
  await nav(page).getByRole("link", { name: "Gardening" }).focus();
  await page.keyboard.press("Enter");
  await settled(page);
  await expect(current(page)).toHaveText("Gardening");
  await expect(section(page, "Gardening")).toBeInViewport();
});

test("follows the reader through the topics", async ({ page }) => {
  await open(page, NOTES, "#topics");
  const seen: string[] = [];
  const max = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
  for (let y = 0; y <= max + 60; y += 60) {
    await page.evaluate((to) => window.scrollTo(0, to), y);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const now = (await current(page).textContent())!;
    if (seen.at(-1) !== now) seen.push(now);
  }
  expect(seen).toEqual(["Companies", "Buy", "Useful links", "Gardening", "Zebra"]); // in order, no flicker
});

test("groups by day, nests children and leaves out the topic's own tag", async ({ page }) => {
  await open(page, NOTES, "#topics");
  const companies = section(page, "Companies");
  await expect(companies.locator(".source")).toHaveText(["12 Dec", "2 Nov 2025"]);
  await expect(companies.locator("li li")).toHaveCount(1);
  await expect(companies.locator("li", { hasText: "Ninebark" }).first().locator("li .entry-text")).toHaveText("HNSW graph");
  await expect(companies).not.toContainText("#companies");
  await expect(section(page, "Buy").locator(".entry-text").first()).toHaveText("African Daisy #gardening");
  await expect(section(page, "Gardening").locator(".entry-text")).toHaveText("African Daisy #buy");
  await section(page, "Buy").getByRole("link", { name: "#gardening" }).click();
  await settled(page);
  await expect(current(page)).toHaveText("Gardening");
  await expect(section(page, "Useful links").getByRole("link", { name: "Take home" })).toHaveAttribute("href", "https://example.com");
  expect(await storedText(page, "2026-12-24")).toBe(NOTES["2026-12-24"]);
});

test("checking a task keeps the place and updates the other views", async ({ page }) => {
  await open(page, NOTES, "#topics/buy");
  await settled(page);
  await expect(current(page)).toHaveText("Buy");
  const before = await page.evaluate(() => scrollY);
  const box = section(page, "Buy").getByRole("checkbox", { name: "Regal Geranium" });
  await box.focus();
  await page.keyboard.press("Space");
  await expect(box).toBeChecked();
  await expect(box).toBeFocused();
  expect(await page.evaluate(() => scrollY)).toBe(before);
  await expect(current(page)).toHaveText("Buy");
  await expect(section(page, "Buy").locator(".entry-text").nth(1)).toHaveText("Regal Geranium");
  expect(await storedText(page, "2026-12-24")).toBe(NOTES["2026-12-24"].replace("[ ] Regal", "[x] Regal"));
  await page.locator('[data-view="todos"]').click();
  await expect(section(page, "Buy").locator(".entry-text")).toHaveText(["African Daisy #gardening"]);
  await page.locator('[data-view="timeline"]').click();
  await expect(note(page, "2026-12-24").getByRole("checkbox", { name: "Regal Geranium" })).toBeChecked();
});

test("leads to the source, and back to the same place", async ({ page }) => {
  await open(page, NOTES, "#topics");
  await nav(page).getByRole("link", { name: "Useful links" }).click();
  await settled(page);
  const before = await page.evaluate(() => scrollY);
  const entry = section(page, "Useful links").locator(".list-entry", { hasText: "entry 3" });
  await entry.hover();
  await entry.getByRole("button", { name: /^Open in its note/ }).click();
  await expect(note(page, "2026-12-14").getByText("useful-links entry 3")).toHaveClass(/flash/);
  await page.goBack();
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(before);
  await expect(current(page)).toHaveText("Useful links");
  await section(page, "Useful links").getByRole("button", { name: /^14 December 2026/ }).click();
  await expect(note(page, "2026-12-14")).toHaveClass(/flash/);
  await page.locator('[data-view="topics"]').click();
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(before);
});

test("changes from another device appear without moving the page", async ({ browser }) => {
  const server = fakeServer(Object.fromEntries(Object.entries(NOTES).map(([d, text]) => [d, { text, updatedAt: 1 }])));
  const { page } = await device(browser, server);
  await page.locator('[data-view="topics"]').click();
  await nav(page).getByRole("link", { name: "Useful links" }).click();
  await settled(page);
  const before = await topOf(page, "Useful links");
  server.set("2026-12-20", { text: `new one #companies\n\nanother #companies\n\nfresh #added`, updatedAt: 5 });
  server.set("2025-11-02", { text: "Old company #companies", updatedAt: 5 });
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(nav(page).getByRole("link")).toHaveText(["Companies", "Buy", "Useful links", "Added", "Gardening"]);
  await expect(section(page, "Companies")).toContainText("new one");
  expect(Math.abs((await topOf(page, "Useful links")) - before)).toBeLessThan(2);
  await expect(current(page)).toHaveText("Useful links");
});

test("no topics, one topic, and tags that read the same", async ({ page }) => {
  await open(page, { "2026-12-22": "nothing here" }, "#topics");
  await expect(page.locator(".topics")).toHaveText(/No topics yet\.\s*Add a hashtag to a daily note/);
  await expect(nav(page)).toHaveCount(0);
  const write = async (text: string) => {
    await page.evaluate((t) => localStorage.setItem("notes:2026-12-22", JSON.stringify({ text: t, updatedAt: 2000 })), text);
    await page.reload();
  };
  await write("one #only");
  await expect(section(page, "Only")).toContainText("one");
  await expect(nav(page)).toHaveCount(0);
  await write("a #use-it\n\nb #use_it");
  await expect(nav(page).getByRole("link")).toHaveText(["Use it (use-it)", "Use it (use_it)"]);
  await nav(page).getByRole("link", { name: "(use_it)" }).click();
  await expect(current(page)).toHaveText("Use it (use_it)");
});

test("on a phone: jumps through a sheet", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, NOTES, "#topics");
  await expect(nav(page)).toBeHidden();
  const jump = page.getByRole("button", { name: /^Jump to topic/ });
  await expect(jump).toContainText("Companies");
  const day = section(page, "Companies").locator(".topic-day").first();
  expect((await day.locator("li").first().boundingBox())!.y).toBeGreaterThan((await day.locator(".source").boundingBox())!.y + 15); // date above
  await jump.click();
  const sheet = page.getByRole("dialog", { name: "Jump to topic" });
  await expect(sheet.getByRole("link")).toHaveText(["Companies", "Buy", "Useful links", "Gardening", "Zebra"]);
  await expect(sheet.getByRole("link", { name: "Companies" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(jump).toBeFocused();
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await jump.click();
  await page.mouse.click(200, 60); // the backdrop
  await expect(sheet).toBeHidden();
  await jump.click();
  await sheet.getByRole("link", { name: "Buy" }).click();
  await expect(sheet).toBeHidden();
  await settled(page);
  expect(await topOf(page, "Buy")).toBeLessThan(110);
  await expect(jump).toContainText("Buy");
  await expect(page.locator(".section")).toHaveCount(5);
  // The control never covers the end, and turning the screen keeps the place.
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(current(page)).toHaveText("Buy");
  await page.setViewportSize({ width: 390, height: 844 });
  await settled(page);
  await page.evaluate(() => window.scrollTo(0, 1e6));
  await settled(page);
  const last = (await page.getByText("last words").boundingBox())!;
  expect(last.y + last.height).toBeLessThan((await jump.boundingBox())!.y);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});
