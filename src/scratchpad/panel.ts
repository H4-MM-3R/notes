// The scratchpad drawer: one undated piece of markdown to put things in before deciding what
// to do with them. It lies over the current view and never touches it.
import { Selection } from "@tiptap/extensions";
import { extractBlocks, isEmptyMarkdown } from "../blocks";
import { conflictNotices } from "../conflicts";
import { addDays, dateLabel, isDateKey, todayKey } from "../dates";
import { button, downloadMarkdown, h } from "../dom";
import { createEditor, survivesRichEditor, type NoteEditor, type Taken } from "../editor";
import { copyWithFeedback, type SaveStatus } from "../noteView";
import { dropConflict, getBases, getConflicts, getEntry, readKey, saveNote, SCRATCHPAD, SCRATCHPAD_KEY, writeKey, type Conflict } from "../storage";
import { getToken, type SyncState } from "../sync";
import { appendMarkdown, parseTags, tagsGoInline, withTags } from "./append";
import { CapturePaste } from "./paste";
import { finishTransfer, transfer, type Outcome } from "./promotion";
import { clearedTexts, forgetCleared, keepCleared } from "./snapshots";
import "./scratchpad.css";

const SAVE_DELAY = 300;
const RETRY_DELAY = 5000;
const WIDTH_KEY = "notes-scratchpad-width";
const MIN_WIDTH = 320;
const DEFAULT_WIDTH = 440;
const RESIZE_STEP = 24;
/** Limit of api/notes.ts. Longer text stays on this device. */
const MAX_SYNCED = 500_000;
const RECENT_NOTES = 10;

const maxWidth = () => Math.max(MIN_WIDTH, Math.min(800, Math.round(innerWidth * 0.8)));

export interface ScratchpadHost {
  /** Stored a new version; it still has to be synced. */
  onSaved(): void;
  /** Store pending edits of open daily notes. False if one could not be saved. */
  flushNotes(): boolean;
  /** Text was added to this day's note, in storage. */
  onNoteChanged(date: string): void;
  /** Days that have a note, newest first. */
  noteDates(): string[];
}

export class Scratchpad {
  readonly el: HTMLElement;
  private editor: NoteEditor | null = null;
  private version: number | null = null;
  private dirty = false;
  private saveState: SaveStatus = "";
  private syncState: SyncState | "syncing" = "syncing";
  private timer: number | undefined;
  private scrollTop = 0;
  private returnTo: HTMLElement | null = null;
  private phone = matchMedia("(max-width: 600px)");

  private status = h("span", { className: "status", attrs: { role: "status" } });
  private expandBtn = button("", () => this.toggleExpanded(), "icon");
  private conflicts = h("div");
  private body = h("div", { className: "pad-body preview" });
  private message = h("div", { className: "pad-message", hidden: true, attrs: { role: "status" } });
  private moveBtn = button("Move to daily note ▾", () => this.openMove(false), "pad-move");
  private copyBtn = button("Copy all", () => this.copyAll());
  private menuBtn = button("⋯", () => this.updateMenu(), "icon");
  private menu = h("div", { className: "menu pad-popover", attrs: { popover: "auto" } });
  private movePopover = h("div", { className: "pad-popover move", attrs: { popover: "auto", role: "dialog", "aria-label": "Move to daily note" } });
  private grip = h("div", { className: "pad-grip", tabIndex: 0, attrs: { role: "separator", "aria-orientation": "vertical", "aria-label": "Resize scratchpad" } });

  constructor(private trigger: HTMLButtonElement, private host: ScratchpadHost) {
    const closeBtn = button("×", () => this.close(), "icon");
    closeBtn.setAttribute("aria-label", "Close scratchpad");
    this.menuBtn.setAttribute("aria-label", "More scratchpad actions");
    this.menuBtn.popoverTargetElement = this.menu;
    this.el = h("aside", { className: "scratchpad", hidden: true, attrs: { role: "dialog", "aria-labelledby": "pad-title" } },
      this.grip,
      h("header", {}, h("h2", { id: "pad-title" }, "Scratchpad"), this.status, this.expandBtn, closeBtn),
      h("div", { className: "pad-scroll" }, this.conflicts, this.body),
      this.message,
      h("footer", {}, this.moveBtn, h("span", { className: "spacer" }), this.copyBtn, this.menuBtn),
      this.menu,
      this.movePopover,
    );
    this.expand(false);
    this.enableResizing();

    this.el.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || this.el.querySelector(":popover-open")) return; // the browser closes the popover
      e.preventDefault();
      if (this.expanded) this.expand(false);
      else this.close();
    });
    // The space below the text belongs to the editor too.
    this.scroller.addEventListener("click", (e) => {
      if (e.target === this.scroller || e.target === this.body) this.editor?.focus("end");
    });
    window.addEventListener("storage", (e) => {
      if (e.key === null || e.key === SCRATCHPAD_KEY) this.refresh();
    });
    this.phone.addEventListener("change", () => this.updateModality());
    // An on-screen keyboard covers the page instead of resizing it.
    const fit = () => this.el.style.setProperty("--visible-height", `${visualViewport!.height}px`);
    visualViewport?.addEventListener("resize", fit);
  }

  /** At startup: complete a move that a crash or a closed tab cut short. */
  recover(): void {
    this.report(finishTransfer());
  }

  private get scroller(): HTMLElement {
    return this.el.querySelector<HTMLElement>(".pad-scroll")!;
  }
  get isOpen(): boolean {
    return !this.el.hidden;
  }

  // ---------- open and close ----------

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  open(): void {
    if (this.isOpen) return;
    const active = document.activeElement;
    this.returnTo = active instanceof HTMLElement && active !== document.body ? active : null;
    this.el.hidden = false;
    this.trigger.setAttribute("aria-expanded", "true");
    this.setWidth(readKey<number>(WIDTH_KEY) ?? DEFAULT_WIDTH);
    this.updateModality();
    const first = !this.editor;
    if (first) this.mount();
    this.update();
    this.editor!.focus(first ? "end" : undefined); // later on the cursor is where it was
    if (first) this.scroller.scrollTop = this.scroller.scrollHeight;
    else this.scroller.scrollTop = this.scrollTop;
  }

  close(): void {
    if (!this.isOpen) return;
    this.flush(); // if that fails the text stays in the editor, which outlives the drawer
    this.scrollTop = this.scroller.scrollTop;
    this.el.hidden = true;
    this.trigger.setAttribute("aria-expanded", "false");
    this.updateModality();
    const target = this.returnTo?.isConnected ? this.returnTo : this.trigger;
    target.focus({ preventScroll: true });
  }

  /** On a phone the drawer covers everything, so the page behind it must not take focus. */
  private updateModality(): void {
    const modal = this.isOpen && this.phone.matches;
    for (const el of document.querySelectorAll<HTMLElement>("body > .toolbar, body > main")) el.inert = modal;
    this.el.setAttribute("aria-modal", String(modal));
  }

  get hasText(): boolean {
    return !!this.editor && !isEmptyMarkdown(this.text);
  }
  get hasCleared(): boolean {
    return clearedTexts().length > 0;
  }

  private get expanded(): boolean {
    return this.el.classList.contains("expanded");
  }

  toggleExpanded(): void {
    this.expand(!this.expanded);
  }

  private expand(on: boolean): void {
    this.el.classList.toggle("expanded", on);
    this.expandBtn.textContent = on ? "⤡" : "⤢";
    const label = on ? "Restore scratchpad size" : "Expand scratchpad";
    this.expandBtn.setAttribute("aria-label", label);
    this.expandBtn.title = label;
  }

  // ---------- width ----------

  private setWidth(width: number): number {
    const w = Math.min(maxWidth(), Math.max(MIN_WIDTH, Math.round(width) || DEFAULT_WIDTH));
    this.el.style.setProperty("--pad-width", `${w}px`);
    this.grip.setAttribute("aria-valuenow", String(w));
    this.grip.setAttribute("aria-valuemin", String(MIN_WIDTH));
    this.grip.setAttribute("aria-valuemax", String(maxWidth()));
    return w;
  }

  private enableResizing(): void {
    let width = DEFAULT_WIDTH;
    this.grip.addEventListener("pointerdown", (e) => {
      e.preventDefault(); // keeps the selection in the editor
      this.grip.setPointerCapture(e.pointerId);
    });
    this.grip.addEventListener("pointermove", (e) => {
      if (this.grip.hasPointerCapture(e.pointerId)) width = this.setWidth(innerWidth - e.clientX);
    });
    this.grip.addEventListener("lostpointercapture", () => writeKey(WIDTH_KEY, width));
    this.grip.addEventListener("keydown", (e) => {
      const by = e.key === "ArrowLeft" ? RESIZE_STEP : e.key === "ArrowRight" ? -RESIZE_STEP : 0;
      if (!by) return;
      e.preventDefault();
      writeKey(WIDTH_KEY, this.setWidth(this.el.offsetWidth + by));
    });
  }

  // ---------- editing and saving ----------

  private mount(): void {
    this.editor?.destroy();
    this.body.replaceChildren();
    const entry = getEntry(SCRATCHPAD);
    this.version = entry?.updatedAt ?? null;
    this.editor = createEditor({
      parent: this.body,
      text: entry?.text ?? "",
      label: "Scratchpad",
      note: SCRATCHPAD,
      placeholder: "Type or paste anything...",
      onUpdate: () => this.onEdit(),
      extensions: [
        Selection.configure({ className: "kept-selection" }),
        CapturePaste(() => this.say("Images and files can't be kept here. Text was pasted if there was any.")),
      ],
    });
  }

  private onEdit(): void {
    this.dirty = true;
    this.setSaveState("saving");
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.flush(), SAVE_DELAY);
  }

  /** Save pending edits now. False if the browser refused; the editor then keeps them. */
  flush(): boolean {
    if (!this.dirty || !this.editor) return true;
    clearTimeout(this.timer);
    const result = saveNote(SCRATCHPAD, this.editor.getText(), this.version);
    if (!result.ok) {
      this.setSaveState("error");
      this.timer = window.setTimeout(() => this.flush(), RETRY_DELAY);
      return false;
    }
    this.dirty = false;
    this.version = result.entry?.updatedAt ?? null;
    this.setSaveState("saved");
    this.update();
    if (result.changed) this.host.onSaved();
    return true;
  }

  /** Replace all of the text, for merging something in. */
  private replace(text: string): boolean {
    if (!this.flush()) return false;
    const result = saveNote(SCRATCHPAD, text, this.version);
    if (!result.ok) return false;
    this.refresh();
    this.host.onSaved();
    return true;
  }

  /** Sync or another tab may have stored a new version. Unsaved typing stays. */
  refresh(): void {
    if (this.editor && !this.dirty) {
      const entry = getEntry(SCRATCHPAD);
      const text = entry?.text ?? "";
      if ((entry?.updatedAt ?? null) !== this.version) {
        if (survivesRichEditor(text) !== this.editor.rich) this.mount(); // needs the other kind of editor
        else {
          this.version = entry?.updatedAt ?? null;
          if (text !== this.editor.getText()) this.editor.setText(text);
        }
      }
    }
    this.update();
  }

  private get text(): string {
    return this.editor?.getText() ?? "";
  }

  private update(): void {
    this.updateStatus();
    const empty = isEmptyMarkdown(this.text);
    this.moveBtn.disabled = this.copyBtn.disabled = empty;
    const conflicts = getConflicts(SCRATCHPAD);
    const shown = conflicts.map((c) => c.key).join();
    if (this.conflicts.dataset.shown === shown) return;
    this.conflicts.dataset.shown = shown;
    this.conflicts.replaceChildren(
      ...conflictNotices(conflicts, "the scratchpad", "Add to scratchpad", (c) => this.mergeConflict(c), () => this.update()));
  }

  private mergeConflict(c: Conflict): void {
    if (!this.replace(appendMarkdown(this.text, c.text))) return this.say("Could not save. Nothing was changed.");
    dropConflict(c.key);
    this.update();
  }

  // ---------- status ----------

  private setSaveState(s: SaveStatus): void {
    this.saveState = s;
    this.updateStatus();
  }

  setSync(state: SyncState | "syncing"): void {
    this.syncState = state;
    this.updateStatus();
  }

  /** "Saved" alone means the server has it; otherwise it says this device has it. */
  private statusText(): string {
    if (this.saveState === "error") return "Could not save locally. Your text is still here.";
    if (this.saveState === "saving") return "Saving…";
    if (this.version === null) return "";
    if (this.version === getBases()[SCRATCHPAD]) return "Saved";
    if (!getToken()) return "Saved locally";
    if (this.text.length > MAX_SYNCED) return "Saved locally · too long to sync";
    switch (this.syncState) {
      case "syncing": return "Syncing…";
      case "offline": return "Saved locally · offline";
      case "failed": return "Saved locally · sync failed";
      case "locked": return "Saved locally · sync locked";
      default: return "Saved locally";
    }
  }

  private updateStatus(): void {
    if (!this.isOpen) return;
    const text = this.statusText();
    if (this.status.textContent !== text) this.status.textContent = text; // announce changes only
    this.status.classList.toggle("error", this.saveState === "error");
  }

  /** A line above the footer that stays until the next one. */
  private say(text: string, action?: [label: string, run: () => void]): void {
    this.message.hidden = false;
    this.message.replaceChildren(
      h("span", {}, text),
      ...(action ? [button(action[0], action[1], "link")] : []),
      h("span", { className: "spacer" }),
      this.dismiss(),
    );
  }

  private dismiss(): HTMLButtonElement {
    const b = button("×", () => {
      this.message.hidden = true;
      this.editor?.focus();
    }, "icon");
    b.setAttribute("aria-label", "Dismiss");
    return b;
  }

  // ---------- menu ----------

  private updateMenu(): void {
    const empty = isEmptyMarkdown(this.text);
    const cleared = clearedTexts().length;
    const item = (label: string, run: () => void, disabled = false) => {
      const b = button(label, () => {
        this.menu.hidePopover();
        run();
      });
      b.disabled = disabled;
      return b;
    };
    this.menu.replaceChildren(
      item("Copy to daily note…", () => this.openMove(false, true), empty),
      item("Move all to daily note…", () => this.openMove(true), empty),
      item("Download Markdown", () => this.download(), empty),
      item("Clear scratchpad", () => this.clear(), empty),
      ...(cleared ? [
        item("Restore cleared text", () => this.restore()),
        item("Delete cleared text…", () => {
          if (confirm("Delete the cleared text for good? This can't be undone.")) forgetCleared(true);
        }),
      ] : []),
    );
  }

  copyAll(): void {
    this.flush();
    void copyWithFeedback(this.copyBtn, this.editor!.getText());
  }

  download(): void {
    downloadMarkdown("scratchpad.md", this.text);
  }

  clear(): void {
    const all = this.flush() ? this.editor!.take(true)! : null;
    if (!all || !keepCleared(all.markdown)) return this.say("Could not keep a copy to restore, so nothing was cleared.");
    const result = saveNote(SCRATCHPAD, "", this.version);
    if (!result.ok) {
      forgetCleared();
      return this.say("Could not save. Nothing was cleared.");
    }
    all.remove();
    this.version = result.entry!.updatedAt;
    this.host.onSaved();
    this.update();
    this.say("Scratchpad cleared.", ["Undo", () => this.restore()]);
    this.editor!.focus();
  }

  /** Bring back what was cleared last, below anything written since. */
  restore(): void {
    const text = clearedTexts().at(-1);
    if (text === undefined) return;
    const added = !isEmptyMarkdown(this.text);
    if (!this.replace(added ? appendMarkdown(this.text, text) : text)) return this.say("Could not save. The cleared text is still kept.");
    forgetCleared();
    this.say(added ? "Cleared text added below." : "Cleared text restored.");
    this.editor!.focus("end");
  }

  // ---------- into a daily note ----------

  openMove(all: boolean, copying = false): void {
    const selected = all ? null : this.editor!.take(false);
    const useSelection = !!selected && !isEmptyMarkdown(selected.markdown);
    const taken = useSelection ? selected : this.editor!.take(true)!;
    const today = todayKey();
    const yesterday = addDays(today, -1);

    const option = (date: string) => h("option", { value: date }, dateLabel(date, today));
    const recent = this.host.noteDates().filter((d) => d !== today && d !== yesterday).slice(0, RECENT_NOTES);
    const destination = h("select", {}, option(today), option(yesterday),
      h("option", { value: "" }, "Another date…"),
      ...(recent.length ? [h("optgroup", { label: "Recent notes" }, ...recent.map(option))] : []));
    const date = h("input", { type: "date", attrs: { "aria-label": "Date" }, hidden: true });
    destination.addEventListener("change", () => {
      date.hidden = destination.value !== "";
      if (!date.hidden) date.focus();
    });
    const tags = h("input", { type: "text", autocapitalize: "none", placeholder: "learning, dns" });
    const tagHint = h("p", { className: "hint", hidden: true },
      tagsGoInline(taken.markdown) ? "Added at the end of the text." : "Added on their own line, at the start and after each heading, so they cover all of it.");
    tags.addEventListener("input", () => (tagHint.hidden = !tags.value.trim()));
    const error = h("p", { className: "hint error", hidden: true, attrs: { role: "alert" } });

    const submit = (move: boolean) => {
      const to = destination.value || date.value;
      const tagList = parseTags(tags.value);
      const problem = !isDateKey(to) ? "Choose a date." : !tagList ? "Tags can have letters, numbers, - and _." : "";
      error.textContent = problem;
      error.hidden = !problem;
      if (problem) return;
      this.movePopover.hidePopover();
      this.promote(taken, to, tagList!, move);
    };
    const copy = button("Copy, keep original", () => submit(false), copying ? "primary" : "");
    const move = button("Move", () => submit(true), copying ? "" : "primary");
    const count = extractBlocks(taken.markdown, "").length;
    this.movePopover.replaceChildren(
      h("h3", {}, copying ? "Copy to daily note" : "Move to daily note"),
      h("p", { className: "scope" }, `${useSelection ? "Selected text" : "Everything"} · ${count} ${count === 1 ? "block" : "blocks"}`),
      h("label", {}, "To", destination),
      date,
      h("label", {}, "Tags (optional)", tags),
      tagHint,
      error,
      h("div", { className: "row" }, copy, move),
    );
    this.movePopover.showPopover();
    destination.focus();
  }

  private promote(taken: Taken, date: string, tags: string[], move: boolean): void {
    if (!this.flush() || !this.host.flushNotes()) return this.say(`Could not ${move ? "move" : "copy"} content. Nothing was changed.`);
    const current = taken.isCurrent();
    const outcome = transfer(date, withTags(taken.markdown, tags),
      move && current && this.version !== null ? { text: taken.remaining, basedOn: this.version } : undefined);
    if (outcome === "done" && move && current) {
      taken.remove();
      this.version = getEntry(SCRATCHPAD)!.updatedAt;
      this.host.onSaved();
    }
    this.report({ date, outcome: move && !current && outcome === "done" ? "kept" : outcome }, move);
    this.update();
    this.editor!.focus();
  }

  private report(result: { date: string; outcome: Outcome } | null, move = true): void {
    if (!result) return;
    const { date, outcome } = result;
    const day = dateLabel(date, todayKey());
    if (outcome !== "failed" && outcome !== "unclear") this.host.onNoteChanged(date);
    switch (outcome) {
      case "done":
        return this.say(`${move ? "Moved" : "Copied"} to ${day}.`);
      case "kept":
        return this.say(`Added to ${day}. The original was kept because the scratchpad changed meanwhile.`);
      case "unfinished":
        return this.say(`Added to ${day}, but the original could not be removed yet.`, ["Try again", () => {
          this.report(finishTransfer());
          this.refresh();
          this.host.onSaved();
        }]);
      case "unclear":
        return this.say(`Moving text to ${day} was interrupted. The original is still here; check that note before moving it again.`);
      case "failed":
        return this.say(`Could not ${move ? "move" : "copy"} content. Nothing was removed.`);
    }
  }
}
