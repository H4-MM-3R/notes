import type { Page } from "@playwright/test";
import type { FromWorker } from "../../src/speech/protocol";
import { editorOf, expect, note, open, SAMPLE, storedText, test, TODAY } from "./helpers";

test.use({ launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] } });

type Fake = { onmessage: (e: { data: FromWorker }) => void; sent: { type: string }[]; terminated: boolean };
declare global {
  interface Window { workers: Fake[] }
}

/** The real recognizer needs a download of 35 MB, so the tests say what it hears. */
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.workers = [];
    window.Worker = class {
      onmessage = () => {};
      sent: unknown[] = [];
      terminated = false;
      constructor() { window.workers.push(this as unknown as Fake); }
      postMessage(m: unknown) { this.sent.push(m); }
      terminate() { this.terminated = true; }
    } as unknown as typeof Worker;
  });
});

const hear = (page: Page, message: FromWorker) => page.evaluate((data) => window.workers.at(-1)!.onmessage({ data }), message);
const say = (page: Page, text: string) => hear(page, { type: "final", words: text.split(" ").map((t) => ({ text: t })) });
const sent = (page: Page, type: string) => page.evaluate((t) => window.workers.at(-1)!.sent.filter((m) => m.type === t).length, type);
const line = (page: Page) => page.locator(".speech-line");
const mic = (page: Page) => page.locator("#dictate-btn");
const listen = async (page: Page) => {
  await hear(page, { type: "ready" });
  await expect(line(page)).toContainText("Listening…");
};

test("writes what is said at the cursor, and only once it is final", async ({ page }) => {
  await open(page);
  await page.keyboard.type("Before.");
  await mic(page).click();
  await hear(page, { type: "progress", percent: 40 });
  await expect(line(page)).toContainText("40%");
  await listen(page);
  await expect(editorOf(page, TODAY)).toBeFocused();
  await expect.poll(() => sent(page, "audio")).toBeGreaterThan(2);
  await hear(page, { type: "partial", words: [{ text: "Buy" }, { text: "mill" }] });
  await expect(line(page)).toContainText("Buy mill");
  await expect(editorOf(page, TODAY)).toHaveText("Before.");
  await say(page, "Buy milk.");
  await page.keyboard.type(" Typed.");
  await line(page).getByRole("button", { name: "Stop" }).click();
  expect(await sent(page, "stop")).toBe(1);
  await say(page, "The end."); // the last words come after stopping
  await hear(page, { type: "stopped" });
  await expect(line(page)).toBeHidden();
  await expect(mic(page)).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => storedText(page, TODAY)).toBe("Before. Buy milk. Typed. The end.");
  await page.keyboard.press("Control+z");
  await expect.poll(() => storedText(page, TODAY)).toBe("Before. Buy milk. Typed.");
});

test("keeps selected text, and opens today when nothing is being written", async ({ page }) => {
  await open(page, { ...SAMPLE, [TODAY]: "Kept" }, "#topics");
  await page.keyboard.press("Alt+m");
  await listen(page);
  await expect(editorOf(page, TODAY)).toBeFocused();
  await page.keyboard.press("Control+a");
  await say(page, "and more");
  await expect.poll(() => storedText(page, TODAY)).toBe("Kept and more");
});

test("works in notes that open as plain markdown", async ({ page }) => {
  await open(page, { [TODAY]: "| a |\n|---|\n| b |" });
  await note(page, TODAY).getByRole("button", { name: /^Edit/ }).click();
  await expect(page.locator("textarea.plain-editor")).toBeFocused();
  await page.keyboard.type("\n\nx");
  await mic(page).click();
  await listen(page);
  await say(page, "Spoken.");
  await expect.poll(() => storedText(page, TODAY)).toBe("| a |\n|---|\n| b |\n\nx Spoken.");
});

test("stops when the note is closed, without losing the last words", async ({ page }) => {
  await open(page);
  await page.keyboard.type("a");
  await mic(page).click();
  await listen(page);
  await page.keyboard.press("Alt+2");
  await expect.poll(() => sent(page, "stop")).toBe(1);
  await say(page, "last words");
  await hear(page, { type: "stopped" });
  await expect(page.locator(".bottom-notice")).toContainText("last words");
  await page.locator(".bottom-notice").getByRole("button", { name: "Copy" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("last words");
  expect(await storedText(page, TODAY)).toBe("a");
});

test("can be cancelled while loading, and says when it fails", async ({ page }) => {
  await open(page);
  await mic(page).click();
  await line(page).getByRole("button", { name: "Cancel" }).click();
  await expect(line(page)).toBeHidden();
  expect(await page.evaluate(() => window.workers[0].terminated)).toBe(true);
  await mic(page).click();
  await hear(page, { type: "error", text: "No network." });
  await expect(page.locator(".bottom-notice")).toContainText("No network.");
  await expect(line(page)).toBeHidden();
});

test("says when the microphone is silent", async ({ page }) => {
  await page.addInitScript(() => {
    // A real stream, but muted.
    const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (c) => {
      const stream = await open(c);
      stream.getAudioTracks()[0].enabled = false;
      return stream;
    };
  });
  await open(page);
  await mic(page).click();
  await listen(page);
  await expect(line(page)).toContainText("No sound from the microphone", { timeout: 8000 });
});
