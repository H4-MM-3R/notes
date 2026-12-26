// The Todos view: the open tasks of all daily notes, first those without a tag, then a list for
// each tag, and the completed ones folded away below. Lists come from the tasks; nothing is stored here.
import { todayKey } from "./dates";
import type { NoteBlock } from "./blocks";
import { button, h } from "./dom";
import { entryItem } from "./entries";
import { blocksOf, isIndexed, topics } from "./notes";
import { SectionPage, type PageSection } from "./sectionPage";
import { COMPLETED, groupTasks, listTags, mergeOrder, nestEntries, tagLabels, UNTAGGED } from "./sections";
import { allTasks, createTask, setTaskDone, type TaskReference } from "./tasks";

const DONE_KEY = "notes-todos-completed";
/** Marks the parts of Completed, so they don't get mixed up with the lists of the same tag. */
const DONE_PART = "~done:";

/** A button that opens a field to write a task in. */
class QuickAdd {
  readonly button: HTMLButtonElement;
  readonly form: HTMLFormElement;
  private input: HTMLInputElement;
  private message = h("p", { className: "hint", attrs: { role: "status" } });

  constructor(tag: string | null, label: string, text: string, placeholder: string) {
    this.button = button(text, () => this.toggle(), "add-task");
    this.button.setAttribute("aria-label", label);
    this.button.setAttribute("aria-expanded", "false");
    this.input = h("input", { type: "text", enterKeyHint: "done", placeholder, attrs: { "aria-label": label } });
    this.form = h("form", { className: "add-form", hidden: true }, this.input, this.message);
    this.form.addEventListener("submit", (e) => {
      e.preventDefault();
      if (!this.input.value.trim()) return;
      const added = createTask(todayKey(), this.input.value, tag);
      if (added) this.input.value = "";
      this.message.textContent = added ? "Added to today's note." : "Could not add this as a task. Your text is still here.";
    });
    this.input.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      this.input.value = "";
      this.close();
      this.button.focus();
    });
  }

  private toggle(): void {
    if (!this.form.hidden) return this.closeIfEmpty();
    this.open();
  }

  open(): void {
    this.form.hidden = false;
    this.button.setAttribute("aria-expanded", "true");
    this.input.focus();
  }

  /** Not done when the field loses focus: the page would move away under the click that did it. */
  closeIfEmpty(): void {
    if (!this.input.value.trim()) this.close();
  }

  private close(): void {
    this.form.hidden = true;
    this.button.setAttribute("aria-expanded", "false");
    this.message.textContent = "";
  }
}

export class TodosView {
  readonly page: SectionPage;
  private add = new QuickAdd(null, "Add task", "+ Add task", "Something to do. #tag");
  private adds = new Map<string, QuickAdd>();
  /**
   * What this visit began with. Lists that become empty stay until the next one, and the table
   * of contents doesn't come or go, so checking a task never moves the page.
   */
  private visit: { order: string[]; navigable: boolean } | null = null;
  private doneToggle = button("Completed", () => this.toggleDone(), "completed-toggle");

  constructor(open: (block: NoteBlock) => void, private onCompleted: (undo: () => void) => void) {
    this.page = new SectionPage({
      name: "todos",
      listTitle: "Lists",
      jumpTitle: "Jump to list",
      holder: "ul",
      drawDay: (part, { date, entries }, note) => {
        const isDone = part.startsWith(DONE_PART);
        const tag = isDone ? part.slice(DONE_PART.length) : part;
        const all = blocksOf(date);
        // A completed task is shown once, so it names the other lists it is from.
        const moreTags = (b: NoteBlock) => listTags(b, all).filter((t) => t !== tag && !b.inlineTags.includes(t));
        return nestEntries(entries, all).map((n) =>
          entryItem(n, note, { tag, open, onTask: (task, done) => this.changed(task, done), moreTags: isDone ? moreTags : undefined }));
      },
      prepare: (key) => {
        if (key !== COMPLETED || this.showsDone) return;
        this.showDone(true);
        this.render();
      },
    });
  }

  /** Open the field of the list being read, or the general one. */
  openAdd(): void {
    const key = this.page.activeKey;
    (this.visit?.order.includes(key!) ? this.adds.get(key!)! : this.add).open();
  }

  /** Open the general field, wherever it is. */
  openGeneralAdd(): void {
    this.add.open();
  }

  toggleDone(): void {
    this.showDone(!this.showsDone);
    this.render();
  }

  /** Focus the checkbox `by` places further, starting from the list being read. */
  stepTask(by: 1 | -1): void {
    const boxes = [...this.page.el.querySelectorAll<HTMLElement>("input[data-task]")];
    const at = boxes.indexOf(document.activeElement as HTMLElement);
    const list = this.page.el.querySelector(`[data-list=${CSS.escape(this.page.activeKey ?? "")}] input[data-task]`);
    const next = at < 0 ? (list ?? boxes[0]) : boxes[at + by];
    (next as HTMLElement | undefined)?.focus();
  }

  /** The button that opens the note of the task with the focus. */
  get focusedSource(): HTMLElement | null {
    return document.activeElement?.closest(".todos .list-entry")?.querySelector(".to-source") ?? null;
  }

  private changed(task: TaskReference, done: boolean): void {
    if (done) this.onCompleted(() => void setTaskDone(task, false));
  }

  private get showsDone(): boolean {
    try {
      return sessionStorage.getItem(DONE_KEY) === "open";
    } catch {
      return false;
    }
  }

  private showDone(on: boolean): void {
    try {
      sessionStorage.setItem(DONE_KEY, on ? "open" : "");
    } catch {
      /* unavailable */
    }
  }

  private quickAdd(key: string, label: string): QuickAdd {
    let add = this.adds.get(key);
    if (!add) this.adds.set(key, (add = new QuickAdd(key, `Add to ${label}`, "+", `Add to ${label}…`)));
    return add;
  }

  render(): void {
    if (!isIndexed()) return this.page.render([], false, [h("p", { className: "hint" }, "Reading your notes…")]);
    if (!this.page.el.isConnected) {
      this.visit = null;
      for (const add of [this.add, ...this.adds.values()]) add.closeIfEmpty();
    }

    // As in Topics, but the lists on screen keep their places when their sizes change.
    const tags = topics().map(([tag]) => tag);
    const tagOrder = this.visit ? mergeOrder(this.visit.order.filter((k) => k !== UNTAGGED), tags) : tags;
    const { open, done } = groupTasks(allTasks(), blocksOf, tagOrder);
    const now = open.map((l) => l.key);
    this.visit ??= { order: now, navigable: now.filter((k) => k !== UNTAGGED).length > 1 };
    this.visit.order = mergeOrder(this.visit.order, now);

    // A tag can read like the list that isn't one.
    const labels = tagLabels([...new Set([...this.visit.order, ...done.map((l) => l.key)])].filter((k) => k !== UNTAGGED));
    const label = (key: string) => {
      const text = labels.get(key)!;
      return text === "Completed" ? `${text} (${key})` : text;
    };
    const tasks = new Map(open.map((l) => [l.key, l.tasks]));
    const sections: PageSection[] = this.visit.order.map((key) => {
      const entries = tasks.get(key) ?? [];
      if (key === UNTAGGED) {
        // Just below "Add task", which adds to it.
        const after = entries.length ? [] : [h("p", { className: "hint" }, open.length ? "No open tasks without a tag." : "No open tasks.")];
        return { key, label: "Tasks", isPlain: true, parts: [{ key, entries }], after };
      }
      const add = this.quickAdd(key, label(key));
      return {
        key,
        label: label(key),
        action: add.button,
        before: [add.form],
        parts: [{ key, entries }],
        after: entries.length ? [] : [h("p", { className: "hint" }, "No open tasks.")],
      };
    });
    if (done.length) {
      this.doneToggle.setAttribute("aria-expanded", String(this.showsDone));
      sections.push({
        key: COMPLETED,
        label: "Completed",
        heading: this.doneToggle,
        parts: this.showsDone ? done.map((l) => ({ key: DONE_PART + l.key, heading: l.key === UNTAGGED ? undefined : label(l.key), entries: l.tasks })) : [],
      });
    }
    const nothing = done.length ? "No open tasks." : "No tasks yet. Add one here, or write “- [ ] something” in a daily note.";
    this.page.render(sections, this.visit.navigable,
      [this.add.button, this.add.form, ...(this.visit.order.length ? [] : [h("p", { className: "hint" }, nothing)])]);
  }
}
