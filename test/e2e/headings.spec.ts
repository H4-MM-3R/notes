// Tags and headings together, as Topics, Todos and the timeline show them.
import type { Page } from "@playwright/test";
import { expect, note, open, storedText, test } from "./helpers";

const NOTES = {
  "2026-12-24": "#projects\n\n## Explain Research Paper\n\nSome background.\n\n- [ ] Added the initial commit\n\n## Notes Application\n\n- [ ] Implement keymaps\n\n### Editor\n\n- [ ] Fold headings #ui\n  - [ ] Remember them\n\n## Only text\n\nNothing to do here.\n\n#home\n\n## Garden\n\n- [ ] Dig",
  "2023-03-05": "# Old plans\n\n#projects\n\n- [ ] Ancient task\n\n## Done\n\n- [x] Finished long ago",
  "2022-01-01": "## Errands\n\n- [ ] Untagged errand",
};
const section = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
/** Every row of a section with its depth. */
const outline = (page: Page, name: string) => section(page, name).locator(".entry-text, .context, .context-heading").evaluateAll((els) => els.map((el) => {
  let depth = 0;
  for (let ul = el.closest("ul"); ul?.parentElement?.closest("li"); ul = ul.parentElement.closest("ul")) depth++;
  return `${"  ".repeat(depth)}${el.getAttribute("role") === "heading" ? "# " : ""}${el.textContent}`;
}));

test("topics keep the headings of their text", async ({ page }) => {
  await open(page, NOTES, "#topics");
  await expect(section(page, "Projects").locator(".source")).toHaveText(["24 Dec", "5 Mar 2023"]);
  expect(await outline(page, "Projects")).toEqual([
    "# Explain Research Paper", "  Some background.", "  Added the initial commit",
    "# Notes Application", "  Implement keymaps", "  # Editor", "    Fold headings #ui", "      Remember them",
    "# Only text", "  Nothing to do here.",
    "# Old plans", "  Ancient task", "  # Done", "    Finished long ago"]);
  expect(await outline(page, "Ui")).toEqual(["# Notes Application", "  # Editor", "    Fold headings"]);
  expect(await outline(page, "Home")).toEqual(["# Garden", "  Dig"]);
  // A heading leads to its place in the note as well.
  const heading = section(page, "Projects").locator(".list-entry", { hasText: "Notes Application" });
  await heading.hover();
  await heading.getByRole("button", { name: /^Open in its note/ }).click();
  await expect(note(page, "2026-12-24").getByRole("heading", { name: "Notes Application" })).toHaveClass(/flash/);
});

test("todos show tasks below their headings, and nothing else", async ({ page }) => {
  await open(page, NOTES, "#todos");
  const projects = ["# Explain Research Paper", "  Added the initial commit", "# Notes Application", "  Implement keymaps", "  # Editor",
    "    Fold headings #ui", "      Remember them", "# Old plans", "  Ancient task"];
  expect(await outline(page, "Projects")).toEqual(projects);
  expect(await outline(page, "Tasks")).toEqual(["# Errands", "  Untagged errand"]);
  expect(await outline(page, "Home")).toEqual(["# Garden", "  Dig"]);
  // The heading goes with its last open task, and comes back.
  await section(page, "Projects").getByRole("checkbox", { name: "Added the initial commit" }).click();
  await expect(section(page, "Projects")).not.toContainText("Explain Research Paper");
  expect(await outline(page, "Projects")).toEqual(projects.slice(2));
  expect(await storedText(page, "2026-12-24")).toBe(NOTES["2026-12-24"].replace("[ ] Added", "[x] Added"));
  await page.getByRole("button", { name: "Completed" }).click();
  expect(await outline(page, "Completed")).toEqual(["# Explain Research Paper", "  Added the initial commit", "# Old plans", "  # Done", "    Finished long ago"]);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(section(page, "Projects")).toContainText("Explain Research Paper");
  expect(await outline(page, "Projects")).toEqual(projects);
  // The source reference still leads to the task.
  const entry = section(page, "Projects").locator(".list-entry", { hasText: "Implement keymaps" });
  await entry.hover();
  await entry.getByRole("button", { name: /^Open in its note, 24 December 2026/ }).click();
  await expect(note(page, "2026-12-24").locator("li", { hasText: "Implement keymaps" })).toHaveClass(/flash/);
});

test("a line of --- ends a heading in topics and todos too", async ({ page }) => {
  await open(page, { "2026-12-24": "## Paper\n\n- [ ] inside #work\n\n---\n\n- [ ] outside #work" }, "#topics");
  for (const view of ["topics", "todos"]) {
    await page.locator(`[data-view="${view}"]`).click();
    await expect(section(page, "Work")).toContainText("outside");
    expect(await outline(page, "Work")).toEqual(["# Paper", "  inside", "outside"]);
  }
});

for (const [name, width] of [["desktop", 1280], ["phone", 390]] as const) {
  test(`nested headings fit on a ${name}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, NOTES, "#topics");
    for (const view of ["topics", "todos"]) {
      await page.locator(`[data-view="${view}"]`).click();
      await expect(section(page, "Projects")).toContainText("Implement keymaps");
      await info.attach(view, { body: await page.screenshot({ path: info.outputPath(`${view}.png`), fullPage: true }), contentType: "image/png" });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    }
  });
}
