import type { Browser, BrowserContext, Page } from "@playwright/test";
import type { Entry } from "../../src/storage";
import { fakeServer, TOKEN } from "../fakes";

export { expect, test } from "@playwright/test";

/** Friday 25 December 2026, 01:00 in Kolkata, which is still the 24th in UTC. */
export const NOW = "2026-12-25T01:00:00+05:30";
export const TODAY = "2026-12-25";

export type Notes = Record<string, string>;

export const SAMPLE: Notes = {
  "2026-12-22": "Research PostgreSQL indexing. #learning",
  "2026-12-19": "- Networking\n  - Build a DNS resolver. #project\n- Buy milk",
  "2026-12-16": "Read the Dynamo paper. #read",
  "2026-10-05": "Understand DNS caching and TTL. #learning",
  "2025-03-09": "Notes from last year about resolvers",
};

async function seed(page: Page, notes: Notes): Promise<void> {
  await page.addInitScript((data) => {
    if (sessionStorage.getItem("seeded")) return; // not again after a reload
    sessionStorage.setItem("seeded", "1");
    for (const [date, text] of Object.entries(data)) {
      localStorage.setItem(`notes:${date}`, JSON.stringify({ text, updatedAt: 1000 }));
    }
  }, notes);
}

export async function open(page: Page, notes: Notes = {}, hash = ""): Promise<void> {
  await page.clock.setFixedTime(NOW);
  await seed(page, notes);
  await page.goto(`/${hash}`);
}

export const note = (page: Page, date: string) => page.locator(`.note[data-date="${date}"]`);
export const editorOf = (page: Page, date: string) => note(page, date).locator(".tiptap");
export const stored = (page: Page, date: string) =>
  page.evaluate((d) => JSON.parse(localStorage.getItem(`notes:${d}`) ?? "null") as Entry | null, date);
export const storedText = async (page: Page, date: string) => (await stored(page, date))?.text;
export const visibleDates = (page: Page) =>
  page.locator(".note").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.date));

export type Server = ReturnType<typeof fakeServer>;

/** A separate browser profile connected to the shared fake server. */
export async function device(browser: Browser, server: Server, notes: Notes = {}): Promise<{ page: Page; context: BrowserContext }> {
  const context = await browser.newContext();
  await context.route("**/api/notes", async (route) => {
    const req = route.request();
    const res = await server.handle(new Request(req.url(), {
      method: req.method(),
      headers: { authorization: req.headers().authorization ?? "" },
      body: req.postData() ?? undefined,
    }));
    await route.fulfill({ status: res.status, body: await res.text(), contentType: "application/json" });
  });
  const page = await context.newPage();
  await page.addInitScript((t) => localStorage.setItem("notes-sync-token", t), TOKEN);
  await open(page, notes);
  return { page, context };
}
