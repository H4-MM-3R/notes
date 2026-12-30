import { TOKEN } from "../fakes";
import { expect, NOW, test } from "./helpers";
import { site } from "./site";

const PASSWORD = "correct horse battery";

test("from setting it up to reading, changing and revoking it", async ({ browser }, info) => {
  const app = await site();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()); // the API uses the real clock
  app.set(today, { text: "# Plan\n\nBuild a **DNS** resolver. #project\n\nSECRET diary #private\n\n```js\nlet a = 1;\n```", updatedAt: 1 });
  try {
    const owner = await (await browser.newContext()).newPage();
    const reader = await (await browser.newContext({ javaScriptEnabled: false })).newPage(); // it needs no scripts
    await reader.goto(`${app.url}/context`);
    await expect(reader.getByText("Context access is turned off.")).toBeVisible();

    await owner.addInitScript((t) => localStorage.setItem("notes-sync-token", t), TOKEN);
    await owner.goto(app.url);
    await owner.locator("#menu-btn").click();
    await owner.getByRole("button", { name: "Context access…" }).click();
    const dialog = owner.getByRole("dialog", { name: "Context access" });
    await expect(dialog.getByLabel("Enable context access")).toBeDisabled();
    await dialog.getByLabel("New context password").fill(PASSWORD);
    await dialog.getByRole("button", { name: "Set password" }).click();
    await expect(dialog.getByRole("status")).toContainText("Password saved.");
    await dialog.getByLabel("Enable context access").check();
    await expect(dialog.getByRole("status")).toHaveText("Saved.");

    // The filters survive signing in.
    await reader.goto(`${app.url}/context?days=7`);
    await reader.getByLabel("Password").fill("wrong");
    await reader.getByLabel("Password").press("Enter");
    await expect(reader.getByRole("alert")).toHaveText("Invalid credentials.");
    await reader.getByLabel("Password").fill(PASSWORD);
    await reader.getByRole("button", { name: "Sign in" }).click();
    await expect(reader).toHaveURL(`${app.url}/context?days=7`);
    await expect(reader.getByText("Authentication successful.")).toBeVisible();
    await reader.reload();
    await expect(reader.getByText("Authentication successful.")).toBeVisible();

    await dialog.getByLabel("Share my real notes").check();
    await expect(dialog.getByRole("status")).toHaveText("Saved.");
    await reader.reload();
    await expect(reader.getByRole("heading", { name: "Plan" })).toBeVisible();
    await expect(reader.locator("strong")).toHaveText("DNS");
    await expect(reader.locator("body")).not.toContainText("SECRET");
    await expect(reader.locator("body")).toContainText(/Asia\/(Kolkata|Calcutta)/);
    await expect(reader.locator("body")).toHaveCSS("max-width", "752px"); // the policy allows the stylesheet
    await expect(reader.locator("script, img, iframe, link")).toHaveCount(0);

    // The timeout can be changed, and the reader's cookie follows with the next visit.
    const timeout = dialog.getByLabel("Session inactivity timeout");
    await expect(timeout).toHaveValue("30");
    await expect(timeout.locator("option")).toHaveText(["1 day", "7 days", "30 days", "90 days"]);
    await expect(dialog).toContainText("Each successful visit renews the session.");
    const daysLeft = async () => ((await reader.context().cookies(`${app.url}/context`))[0].expires - Date.now() / 1000) / 86_400;
    expect(await daysLeft()).toBeCloseTo(30, 1);
    await timeout.selectOption("90");
    await expect(dialog.getByRole("status")).toHaveText("Saved.");
    await reader.reload();
    expect(await daysLeft()).toBeCloseTo(90, 1);
    await timeout.selectOption("30");
    await expect(dialog.getByRole("status")).toHaveText("Saved.");
    await owner.screenshot({ path: info.outputPath("settings.png") });

    // The reader's cookie opens nothing else.
    for (const path of ["/api/notes", "/api/context-settings"]) expect((await reader.request.get(app.url + path)).status()).toBe(401);

    await dialog.getByRole("button", { name: "Sign out all readers" }).click();
    await expect(dialog.getByRole("status")).toHaveText("All readers were signed out.");
    await expect(dialog).not.toContainText("Last read: never");
    await reader.reload();
    await expect(reader.getByLabel("Password")).toBeVisible();
    await expect(reader.locator("body")).not.toContainText("Plan");
  } finally {
    app.close();
  }
});

test("the settings need the sync token", async ({ page }) => {
  const app = await site();
  try {
    await page.clock.setFixedTime(NOW);
    await page.goto(app.url);
    await page.locator("#menu-btn").click();
    await page.getByRole("button", { name: "Context access…" }).click();
    await expect(page.getByRole("dialog", { name: "Context access" })).toContainText("Unlock sync first");
  } finally {
    app.close();
  }
});
