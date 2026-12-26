// The Todos view: every task in the daily notes, open ones first. Nothing is stored here.
import { UNTAGGED, type NoteBlock } from "./blocks";
import { shortDate, todayKey } from "./dates";
import { button, h } from "./dom";
import { isIndexed } from "./notes";
import { blockList } from "./results";
import { allTasks, createTask } from "./tasks";

const DONE_KEY = "notes-todos-completed";

/** Tags offered at once; with more than this there is a field to find the others. */
const MAX_CHIPS = 30;

/** Links that select tags. The address of a selection is #todos/tag,tag. */
class TagChips {
  private chips = h("div", { className: "chips", attrs: { role: "group", "aria-label": "Filter by tag" } });
  private find = h("input", { type: "search", placeholder: "Find a tag", className: "find-tag", attrs: { "aria-label": "Find a tag" } });
  readonly el = h("div", {}, this.find, this.chips);
  private counts: [string, number][] = [];
  private selected: string[] = [];

  constructor() {
    this.find.addEventListener("input", () => this.render());
  }

  update(counts: [string, number][], selected: string[]): void {
    this.selected = selected;
    this.counts = [...counts, ...selected.filter((t) => !counts.some(([c]) => c === t)).map((t): [string, number] => [t, 0])];
    this.find.hidden = this.counts.length <= MAX_CHIPS;
    this.chips.hidden = !this.counts.length;
    this.render();
  }

  private render(): void {
    const wanted = this.find.hidden ? "" : this.find.value.trim().toLowerCase().replace(/^#/, "");
    const tags = this.counts.filter(([t]) => t.includes(wanted) || this.selected.includes(t));
    // Selected tags always stay in reach.
    const shown = tags.filter(([t], i) => i < MAX_CHIPS || this.selected.includes(t));
    const chip = (next: string[], on: boolean, ...label: (string | Node)[]) =>
      h("a", { className: "chip", href: next.length ? `#todos/${next.map(encodeURIComponent).join(",")}` : "#todos", attrs: on ? { "aria-current": "true" } : {} }, ...label);
    this.chips.replaceChildren(
      chip([], !this.selected.length, "All"),
      ...shown.map(([tag, n]) => {
        const on = this.selected.includes(tag);
        const next = on ? this.selected.filter((t) => t !== tag) : [...this.selected, tag];
        return chip(next, on, tag === UNTAGGED ? "Untagged " : `#${tag} `, h("small", {}, String(n)));
      }),
      ...(tags.length > shown.length ? [h("span", { className: "hint" }, `${tags.length - shown.length} more`)] : []),
    );
  }
}

export class TodosView {
  readonly el = h("div", { className: "todos", data: { tasks: "" } });
  private selected: string[] = [];
  private oldestFirst = false;
  /** How far each list was paged, so checking a task doesn't fold the list up again. */
  private pages = new Map<string, number>();
  private chips = new TagChips();
  private count = h("span", { className: "muted", attrs: { role: "status" } });
  private order = button("", () => {
    this.oldestFirst = !this.oldestFirst;
    this.render();
  }, "link");
  private add = button("+ Add task…", () => this.openAdd(), "add-task");
  private input = h("input", { type: "text", enterKeyHint: "done", placeholder: "Something to do. #tag", attrs: { "aria-label": "New task in today's note" } });
  private addMessage = h("p", { className: "hint", attrs: { role: "status" } });
  private form = h("form", { className: "add-form", hidden: true }, this.input, this.addMessage);
  private open = h("div");
  private doneToggle = h("button", { type: "button", className: "month-toggle", attrs: { "aria-controls": "completed-tasks" } });
  private done = h("div", { id: "completed-tasks" });
  private doneSection = h("section", { className: "completed" }, h("h2", {}, this.doneToggle), this.done);

  constructor(private today: () => string, private openBlock: (block: NoteBlock) => void) {
    this.el.append(
      h("div", { className: "todos-head" }, h("h2", {}, "Open tasks"), this.count, h("span", { className: "spacer" }), this.order),
      this.chips.el,
      this.add,
      this.form,
      this.open,
      this.doneSection,
    );
    this.doneToggle.addEventListener("click", () => {
      try {
        sessionStorage.setItem(DONE_KEY, this.showsDone ? "" : "open");
      } catch {
        /* unavailable */
      }
      this.render();
    });
    this.form.addEventListener("submit", (e) => {
      e.preventDefault();
      this.submitAdd();
    });
    this.input.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      this.input.value = "";
      this.closeAdd();
      this.add.focus();
    });
    this.input.addEventListener("blur", () => {
      if (!this.input.value.trim()) this.closeAdd();
    });
  }

  private get showsDone(): boolean {
    try {
      return sessionStorage.getItem(DONE_KEY) === "open";
    } catch {
      return false;
    }
  }

  show(tags: string[]): void {
    if (tags.join() !== this.selected.join()) this.pages.clear();
    this.selected = tags;
    this.render();
  }

  render(): void {
    const tasks = allTasks();
    const counts = new Map<string, number>();
    for (const t of tasks) for (const tag of t.tags.length ? t.tags : [UNTAGGED]) counts.set(tag, (counts.get(tag) ?? 0) + (t.checked ? 0 : 1));
    // Without any tags there is nothing to choose between.
    if ([...counts.keys()].every((k) => k === UNTAGGED)) counts.clear();
    this.chips.update([...counts].sort((a, b) => Number(a[0] === UNTAGGED) - Number(b[0] === UNTAGGED) || b[1] - a[1] || (a[0] < b[0] ? -1 : 1)), this.selected);

    const matching = tasks.filter((t) => !this.selected.length || this.selected.some((tag) => (tag === UNTAGGED ? !t.tags.length : t.tags.includes(tag))));
    if (this.oldestFirst) {
      // Turn the days around, not the order within a day.
      matching.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.index - b.index));
    }
    const open = matching.filter((t) => !t.checked);
    const done = matching.filter((t) => t.checked);
    const list = (blocks: NoteBlock[], name: string) =>
      blockList(blocks, { formatDate: (d) => shortDate(d, this.today()), open: this.openBlock, name, pages: this.pages, showInherited: true });

    this.count.textContent = isIndexed() ? `${open.length.toLocaleString()} remaining` : "";
    this.order.textContent = this.oldestFirst ? "Oldest first" : "Newest first";
    this.order.setAttribute("aria-label", `${this.order.textContent}, change order`);
    this.order.hidden = matching.length < 2;
    this.open.replaceChildren(open.length ? list(open, "open") : h("p", { className: "hint" }, isIndexed() ? "No open tasks." : "Reading your notes…"));

    this.doneSection.hidden = !done.length;
    this.doneToggle.replaceChildren(h("span", {}, `Completed (${done.length.toLocaleString()})`));
    this.doneToggle.setAttribute("aria-expanded", String(this.showsDone));
    this.done.hidden = !this.showsDone;
    this.done.replaceChildren(...(this.showsDone ? [list(done, "done")] : []));
  }

  // ---------- adding ----------

  private openAdd(): void {
    this.add.hidden = true;
    this.form.hidden = false;
    this.input.focus();
  }

  private closeAdd(): void {
    this.form.hidden = true;
    this.add.hidden = false;
    this.addMessage.textContent = "";
  }

  private submitAdd(): void {
    const text = this.input.value;
    if (!text.trim()) return;
    if (!createTask(todayKey(), text)) {
      this.addMessage.textContent = "Could not add this as a task. Your text is still here.";
      return;
    }
    this.input.value = "";
    this.addMessage.textContent = "Added to today's note.";
  }
}
