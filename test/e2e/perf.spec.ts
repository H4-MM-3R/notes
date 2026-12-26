// Measures with 10 years of notes and prints the numbers. The limits are loose: they are
// there to catch something becoming quadratic, not to benchmark the machine.
import { addDays } from "../../src/dates";
import { editorOf, expect, note, open, storedText, test, TODAY, type Notes } from "./helpers";

function dataset(): { notes: Notes; blocks: number } {
  const words = "tcp dns cache index query paper memory vector lock raft paxos kernel socket buffer page tree".split(" ");
  const tags = ["learning", "project", "read", "blog", "idea", "web-dev", "to_check"];
  let seed = 7;
  const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const notes: Notes = {};
  let blocks = 0;
  let count = 0;
  for (let i = 1; count < 3650; i++) {
    const date = addDays(TODAY, -i);
    if (date.slice(5, 7) === "02" && rnd(10) > 1) continue; // sparse months
    const lines = count % 500 === 499 ? 400 : 1 + rnd(6); // now and then a very long document
    const text = Array.from({ length: lines }, () => {
      const line = Array.from({ length: 5 + rnd(12) }, () => words[rnd(words.length)]).join(" ");
      // Every fifth one is a task, sometimes nested or done, sometimes with repeated text.
      const task = rnd(5) === 0 ? `[${rnd(3) ? "x" : " "}] ` : "";
      if (task && rnd(4) === 0) return `- ${task}Read documentation. #${tags[rnd(7)]}\n  - [ ] nested`;
      return `- ${task}${line} [link](https://example.com/${rnd(1e6)}) #${tags[rnd(7)]} #${tags[rnd(7)]}`;
    });
    notes[date] = text.join("\n");
    blocks += lines;
    count++;
  }
  return { notes, blocks };
}

test("stays responsive with ten years of notes", async ({ page }) => {
  test.setTimeout(45_000);
  const { notes, blocks } = dataset();
  expect(blocks).toBeGreaterThan(10_000);
  const report: Record<string, string> = {
    notes: String(Object.keys(notes).length),
    blocks: String(blocks),
    size: `${(Object.values(notes).join("").length / 1e6).toFixed(1)} MB`,
  };
  await page.addInitScript(() => {
    const w = window as unknown as { longTasks: number[] };
    w.longTasks = [];
    new PerformanceObserver((l) => w.longTasks.push(...l.getEntries().map((e) => e.duration))).observe({ type: "longtask", buffered: true });
  });
  await open(page, notes);
  // Reload, so writing the dataset to localStorage isn't measured.
  await page.reload();
  await expect(editorOf(page, TODAY)).toBeFocused();
  report["load to usable"] = await page.evaluate(() => `${Math.round(performance.now())} ms (upper bound)`);
  await page.waitForTimeout(1500);
  report["long tasks while loading and indexing"] = await page.evaluate(() =>
    (window as unknown as { longTasks: number[] }).longTasks.map((d) => `${Math.round(d)} ms`).join(", ") || "none");
  await expect(page.locator(".tiptap")).toHaveCount(1);

  /** Time from an action to the next painted frame, median and worst of the runs. */
  const time = async (label: string, limit: number, runs: number, fn: (i: number) => void) => {
    const ms = await page.evaluate(async ([body, n]) => {
      const run = (0, eval)(`(${body})`) as (i: number) => void;
      const out: number[] = [];
      for (let i = 0; i < Number(n); i++) {
        await new Promise((r) => setTimeout(r, 30));
        const t = performance.now();
        run(i);
        await new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
        out.push(performance.now() - t);
      }
      return out.sort((a, b) => a - b);
    }, [fn.toString(), runs] as const);
    report[label] = `${ms[ms.length >> 1].toFixed(0)} ms median, ${ms.at(-1)!.toFixed(0)} ms worst`;
    expect(ms[ms.length >> 1], label).toBeLessThan(limit);
  };

  await time("keystroke to paint", 100, 40, () => void document.execCommand("insertText", false, "x"));
  await expect.poll(() => storedText(page, TODAY)).toBe("x".repeat(40));
  await time("save and refresh views", 200, 10, (i) => {
    document.execCommand("insertText", false, String(i));
    window.dispatchEvent(new Event("pagehide")); // saves immediately
  });
  await time("open and close a month of notes", 300, 10, () =>
    document.querySelector<HTMLElement>('[data-month="2021-07"] .month-toggle')!.click());

  // Everything open: scroll through all of it.
  const total = await page.evaluate(() => {
    const t = performance.now();
    for (let more = true; more; ) {
      const closed = [...document.querySelectorAll<HTMLElement>('.month-toggle[aria-expanded="false"]')];
      closed.forEach((b) => b.click());
      more = closed.length > 0;
    }
    return performance.now() - t;
  });
  report["expand every month of all ten years"] = `${Math.round(total)} ms in total`;
  await expect(page.locator(".note")).toHaveCount(3651);
  await expect(page.locator(".tiptap")).toHaveCount(1);
  await time("scroll with everything open", 200, 20, (i) => window.scrollTo(0, (document.body.scrollHeight * (i + 1)) / 20));
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    document.querySelector<HTMLElement>(".note.today .tiptap")!.focus();
  });
  await time("keystroke to paint, everything open", 200, 20, () => void document.execCommand("insertText", false, "y"));

  await time("filter to last month", 300, 1, () => {
    const select = document.querySelector<HTMLSelectElement>(".period-select")!;
    select.selectedIndex = 4;
    select.dispatchEvent(new Event("change"));
  });
  await time("back to all time, everything open", 5000, 1, () => {
    const select = document.querySelector<HTMLSelectElement>(".period-select")!;
    select.selectedIndex = 0;
    select.dispatchEvent(new Event("change"));
  });
  await time("open the topics view", 500, 1, () => document.querySelector<HTMLElement>('[data-view="topics"]')!.click());
  await time("jump to the last topic", 800, 1, () => [...document.querySelectorAll<HTMLElement>(".section-nav a")].at(-1)!.click());
  await time("scroll through topics", 200, 20, () => window.scrollBy({ top: -900, behavior: "instant" }));
  await time("check a task in topics", 800, 5, () => {
    [...document.querySelectorAll<HTMLElement>(".topics input")].find((i) => i.getBoundingClientRect().top > 100)!.click();
  });
  report["drawn of all topic entries"] = await page.evaluate(() => `${document.querySelectorAll(".list-entry").length} drawn`);
  await time("open the todos view", 500, 1, () => document.querySelector<HTMLElement>('[data-view="todos"]')!.click());
  await time("check a task in todos", 800, 10, () => document.querySelector<HTMLElement>(".todos input[type=checkbox]")!.click());
  await time("open the completed tasks", 800, 1, () => [...document.querySelectorAll<HTMLElement>(".section-nav a")].at(-1)!.click());
  report["drawn of all tasks"] = await page.evaluate(() => `${document.querySelectorAll(".todos .list-entry").length} drawn`);
  await page.keyboard.press("Control+k");
  await time("search (excluding the 80 ms typing pause)", 300, 6, (i) => {
    const input = document.querySelector<HTMLInputElement>("dialog input")!;
    input.value = ["t", "tcp", "raft paxos", '"tcp dns"', "#read cache", "nothing-like-this"][i];
    document.querySelector("dialog select")!.dispatchEvent(new Event("change"));
  });
  await page.locator("dialog input").first().fill("tcp dns");
  await expect(page.locator("dialog .entry .source").nth(40)).toBeVisible();
  // Worst case: every group is still open, so the whole timeline is rendered again.
  await time("jump from a result, everything open", 5000, 1, () => {
    document.querySelectorAll<HTMLElement>("dialog .entry .source")[40].click();
    const box = document.querySelector(".flash")!.getBoundingClientRect();
    if (box.top < 0 || box.top > innerHeight) throw new Error("the result is not on screen");
  });
  await expect(page.locator("dialog.search")).toBeHidden();
  await expect(note(page, TODAY)).toBeAttached();

  console.log(Object.entries(report).map(([k, v]) => `${k.padEnd(44)} ${v}`).join("\n"));
});
