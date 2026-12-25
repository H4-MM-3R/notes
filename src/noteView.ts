import { blocksOf, getNote, hasNote, save } from "./notes";
import type { NoteBlock } from "./blocks";
import { dateLabel, dayNumber, shortWeekday } from "./dates";
import { button, h } from "./dom";
import { createEditor, survivesRichEditor, type NoteEditor } from "./editor";
import { renderNote } from "./render";
import { dropConflict, type Conflict } from "./storage";

const SAVE_DELAY = 400;
const RETRY_DELAY = 5000;

export type SaveStatus = "" | "saving" | "saved" | "error";

export interface NoteViewHost {
  onStatus(status: SaveStatus): void;
  /** A new version was stored on this device. */
  onSaved(date: string): void;
  onEditing(view: NoteView): void;
  onClosed(view: NoteView): void;
  onConflictHandled(): void;
}

export async function copyWithFeedback(btn: HTMLButtonElement, text: string, done = "Copied"): Promise<void> {
  const label = btn.dataset.label ?? (btn.dataset.label = btn.textContent ?? "");
  try {
    await navigator.clipboard.writeText(text);
    btn.textContent = done;
  } catch {
    btn.textContent = "Failed";
  }
  setTimeout(() => (btn.textContent = label), 1500);
}

/**
 * One day: the date in the gutter, and a cheap preview that turns into an editor in place.
 * Today is the same, except that while it is empty its editor stays open to write in.
 */
export class NoteView {
  readonly el: HTMLElement;
  private title = h("h3");
  private notices = h("div", { className: "notices" });
  private body = h("div", { className: "note-body preview" });
  private toggle: HTMLButtonElement;
  private more: HTMLButtonElement;
  private editor: NoteEditor | null = null;
  private dirty = false;
  private saving = false;
  private timer: number | undefined;
  /** updatedAt of the version on screen, null when there was no note. */
  private version: number | null = null;

  constructor(readonly date: string, private today: string, private host: NoteViewHost) {
    this.toggle = button("Edit", () => {
      if (this.editor) this.close();
      else this.edit("end");
    });
    this.more = button("+ Continue writing…", () => this.write(), "continue");
    const copy = button("Copy", () => {
      this.flush();
      void copyWithFeedback(copy, getNote(this.date)?.text ?? "");
    }, "copy");
    this.title.append(
      h("span", { className: "day" }, dayNumber(date)),
      h("span", { className: "weekday" }, shortWeekday(date)),
    );
    this.el = h("article", { className: "note", data: { date } },
      this.title,
      h("div", { className: "note-content" },
        h("div", { className: "note-actions" }, copy, this.toggle),
        this.notices,
        this.body,
        this.more,
      ),
    );
    this.body.addEventListener("click", (e) => this.onBodyClick(e));
    this.el.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || !this.editor) return;
      e.stopPropagation();
      if (!this.close()) return;
      if (this.editor) (document.activeElement as HTMLElement | null)?.blur(); // today, still empty
      else this.toggle.focus({ preventScroll: true });
    });
    this.setToday(today);
    this.showPreview();
  }

  get isToday(): boolean {
    return this.date === this.today;
  }
  get editing(): boolean {
    return this.editor !== null;
  }

  setToday(today: string): void {
    this.today = today;
    this.title.setAttribute("aria-label", dateLabel(this.date, today));
    this.title.title = dateLabel(this.date, today);
    this.el.classList.toggle("today", this.isToday);
    this.updateActions();
  }

  private updateActions(): void {
    const empty = !hasNote(this.date);
    this.el.classList.toggle("editing", this.editing);
    this.el.classList.toggle("empty", empty);
    this.toggle.textContent = this.editing ? "Done" : "Edit";
    this.toggle.setAttribute("aria-label", `${this.toggle.textContent}, ${dateLabel(this.date, this.today)}`);
    this.more.hidden = !this.isToday || this.editing || empty;
  }

  private onBodyClick(e: MouseEvent): void {
    if (this.editor) {
      if (e.target === this.body) this.editor.focus("end");
      return;
    }
    if ((e.target as Element).closest("a, input, button")) return;
    if (getSelection()?.isCollapsed === false) return; // selecting text to copy it
    this.edit({ x: e.clientX, y: e.clientY });
  }

  private showPreview(): void {
    const note = getNote(this.date);
    this.version = note?.updatedAt ?? null;
    this.body.replaceChildren(renderNote(note?.text ?? ""));
    this.updateActions();
  }

  /** Start editing; `focus` puts the cursor somewhere, omit it to leave focus alone. */
  edit(focus?: "end" | { x: number; y: number }): void {
    if (!this.editor) {
      const note = getNote(this.date);
      this.version = note?.updatedAt ?? null;
      this.body.replaceChildren();
      this.editor = createEditor({
        parent: this.body,
        text: note && hasNote(this.date) ? note.text : "",
        label: `Note for ${dateLabel(this.date, this.today)}`,
        placeholder: "Write something…",
        onUpdate: () => this.onEdit(),
      });
      this.updateActions();
    }
    if (!focus) return; // just open, like today's empty line; nobody is writing here yet
    this.editor.focus(focus);
    this.host.onEditing(this);
  }

  /** Put the cursor after the last character, scrolling only if it isn't visible. */
  write(): void {
    this.edit("end");
    this.body.scrollIntoView({ block: this.body.offsetHeight < innerHeight / 2 ? "nearest" : "end" });
  }
  /** Give focus back after the page moved this element around. */
  refocus(): void {
    this.editor?.focus();
  }

  private onEdit(): void {
    this.dirty = true;
    this.host.onStatus("saving");
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.flush(), SAVE_DELAY);
  }

  /** Save pending edits now. False if the browser refused; the editor then keeps them. */
  flush(): boolean {
    if (!this.dirty || !this.editor) return true;
    clearTimeout(this.timer);
    // Saving notifies every view, including this one, before it returns.
    this.dirty = false;
    this.saving = true;
    const result = save(this.date, this.editor.getText(), this.version);
    this.saving = false;
    if (!result.ok) {
      this.dirty = true;
      this.host.onStatus("error");
      this.timer = window.setTimeout(() => this.flush(), RETRY_DELAY);
      return false;
    }
    this.version = result.entry?.updatedAt ?? null;
    this.host.onStatus(hasNote(this.date) || result.changed ? "saved" : "");
    this.updateActions();
    if (result.changed) this.host.onSaved(this.date);
    return true;
  }

  /** Back to the preview. False if there are edits that could not be saved. */
  release(): boolean {
    if (!this.editor) return true;
    if (!this.flush()) return false;
    if (!this.editor) return true; // already released by the layout the save triggered
    this.editor.destroy();
    this.editor = null;
    this.showPreview();
    return true;
  }

  close(): boolean {
    if (!this.release()) return false;
    this.host.onClosed(this);
    return true;
  }

  /** The stored note changed. Unsaved typing always stays; saving it then detects the conflict. */
  refresh(): void {
    if (this.dirty || this.saving) return;
    const note = getNote(this.date);
    if ((note?.updatedAt ?? null) === this.version) return;
    if (!this.editor) return this.showPreview();
    const text = note?.text ?? "";
    const focused = this.el.contains(document.activeElement);
    if (this.isToday && !focused) return void this.release(); // today's empty editor got a note
    if (survivesRichEditor(text) === this.editor.rich) {
      this.version = note?.updatedAt ?? null;
      if (text === this.editor.getText()) return;
      const wasEmpty = !this.editor.getText().trim();
      this.editor.setText(text);
      if (focused && wasEmpty) this.editor.focus("end"); // continue the note that arrived
      return;
    }
    // The new version needs the other kind of editor.
    this.editor.destroy();
    this.editor = null;
    this.edit(focused ? "end" : undefined);
  }

  /** The element showing a block, or the whole note if it can't be located. */
  locate(block: NoteBlock): HTMLElement {
    const blocks = blocksOf(this.date);
    const now = blocks.find((b) => b.index === block.index && b.text === block.text) ?? blocks.find((b) => b.text === block.text);
    if (!now) return this.el;
    if (!this.editor) return this.body.querySelector<HTMLElement>(`[data-block="${now.index}"]`) ?? this.el;
    const firstLine = now.text.split("\n")[0].trim();
    const candidates = this.body.querySelectorAll<HTMLElement>(".tiptap :is(p, h1, h2, h3, h4, h5, h6, pre)");
    return [...candidates].find((c) => firstLine && c.textContent!.trim().startsWith(firstLine)) ?? this.el;
  }

  setConflicts(conflicts: Conflict[]): void {
    const shown = conflicts.map((c) => c.key).join();
    if (this.notices.dataset.shown === shown) return;
    this.notices.dataset.shown = shown;
    this.notices.replaceChildren(
      ...conflicts.map((c) =>
        h("details", { className: "conflict", open: true },
          h("summary", {}, `Another version of this day was kept (edited ${new Date(c.updatedAt).toLocaleString()})`),
          h("div", { className: "preview" }, renderNote(c.text)),
          h("div", { className: "row" },
            button("Add to note", () => this.mergeConflict(c)),
            button("Delete this version", () => {
              if (!confirm("Delete the kept version? This can't be undone.")) return;
              dropConflict(c.key);
              this.host.onConflictHandled();
            }),
          ),
        ),
      ),
    );
  }

  private mergeConflict(c: Conflict): void {
    if (!this.flush()) return;
    const note = getNote(this.date);
    const current = hasNote(this.date) ? note!.text.trimEnd() + "\n\n" : "";
    if (!save(this.date, current + c.text, note?.updatedAt ?? null).ok) return this.host.onStatus("error");
    dropConflict(c.key);
    this.host.onSaved(this.date);
    this.host.onConflictHandled();
  }
}
