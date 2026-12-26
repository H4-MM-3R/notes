// The search dialog and its list of results.
import { parseNote, type NoteBlock, type ParsedNote } from "./blocks";
import { shortDate } from "./dates";
import { button, h } from "./dom";
import { findBlocks, getNote, isIndexed, topics } from "./notes";
import { renderBlock } from "./render";
import { parseQuery, type Filter } from "./search";
import { taskBox } from "./tasks";

const PAGE = 50;
/** Longer blocks start folded. */
const LONG = { chars: 600, lines: 8 };

interface ListOptions {
  terms?: string[];
  formatDate: (date: string) => string;
  open: (block: NoteBlock) => void;
  /** How many rows to start with, and where to note how many are shown. */
  shown: number;
  onShown: (n: number) => void;
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** Matching blocks with their source date, rendered a page at a time. */
function blockList(blocks: NoteBlock[], o: ListOptions): HTMLElement {
  const list = h("ul", { className: "entries" });
  const more = button("", () => page(PAGE), "link");
  const parsed = new Map<string, ParsedNote>();
  let shown = 0;

  const content = (note: ParsedNote, b: NoteBlock): HTMLElement[] => {
    const text = renderBlock(note, b, o.terms ?? []);
    if (o.terms?.length || (b.text.length <= LONG.chars && b.text.split("\n").length <= LONG.lines)) return [text];
    text.classList.add("folded");
    const toggle = button("Show all", () => {
      const folded = text.classList.toggle("folded");
      toggle.textContent = folded ? "Show all" : "Show less";
      toggle.setAttribute("aria-expanded", String(!folded));
    }, "link");
    toggle.setAttribute("aria-expanded", "false");
    return [text, toggle];
  };
  const entry = (b: NoteBlock): HTMLElement => {
    let note = parsed.get(b.date);
    if (!note) parsed.set(b.date, (note = parseNote(getNote(b.date)?.text ?? "", b.date)));
    const parent = b.parent === null ? "" : note.blocks[b.parent].text.split("\n")[0];
    const row = h("li", { className: "entry" },
      button(o.formatDate(b.date), () => o.open(b), "source"),
      h("div", {},
        parent && h("div", { className: "context" }, `${parent} ›`),
        ...(b.checked === null
          ? content(note, b)
          : [h("div", { className: b.checked ? "entry-task done" : "entry-task" }, taskBox(b, note.blocks), h("div", {}, ...content(note, b)))]),
      ),
    );
    row.addEventListener("click", (e) => {
      if ((e.target as Element).closest("a, button, label") || getSelection()?.isCollapsed === false) return;
      o.open(b);
    });
    return row;
  };
  const page = (size: number) => {
    const focusNew = document.activeElement === more;
    const rows = blocks.slice(shown, shown + size).map(entry);
    list.append(...rows);
    shown += rows.length;
    o.onShown(shown);
    more.hidden = shown >= blocks.length;
    more.textContent = `Show more (${(blocks.length - shown).toLocaleString()} left)`;
    if (focusNew) rows[0]?.querySelector("button")?.focus();
  };
  page(Math.max(PAGE, o.shown));
  return h("div", {}, list, more);
}

// ---------- search ----------

const labelled = (label: string, control: HTMLElement) => h("label", {}, label, control);

export class SearchDialog {
  readonly el: HTMLDialogElement;
  private input = h("input", { type: "search", placeholder: "Search notes, or #tag", attrs: { "aria-label": "Search notes" } });
  private tag = h("select");
  private from = h("input", { type: "date" });
  private to = h("input", { type: "date" });
  private count = h("span", { attrs: { role: "status" } });
  private results = h("div", { className: "results" });
  private exportBtn: HTMLButtonElement;
  private found: NoteBlock[] = [];
  private scrollPosition = 0;
  private shown = 0;
  private timer: number | undefined;

  constructor(private today: () => string, private open: (block: NoteBlock) => void, onExport: () => void) {
    this.exportBtn = button("Export these results", () => {
      this.el.close();
      onExport();
    }, "link");
    this.el = h("dialog", { className: "search", data: { tasks: "" }, attrs: { "aria-label": "Search" } },
      h("div", { className: "row" }, this.input, button("Close", () => this.el.close())),
      h("div", { className: "row filters" },
        labelled("Tag", this.tag), labelled("From", this.from), labelled("To", this.to),
        button("Clear", () => {
          this.input.value = this.from.value = this.to.value = this.tag.value = "";
          this.run();
          this.input.focus();
        }, "link"),
      ),
      h("p", { className: "summary" }, this.count, this.exportBtn),
      this.results,
    );
    this.input.addEventListener("input", () => {
      clearTimeout(this.timer);
      this.timer = window.setTimeout(() => this.run(), 80);
    });
    for (const c of [this.tag, this.from, this.to]) c.addEventListener("change", () => this.run());
    this.input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault(); // the browser would only clear the field
        this.el.close();
      }
      if (e.key !== "Enter") return;
      e.preventDefault();
      this.run();
      if (this.found.length) this.pick(this.found[0]);
    });
    // Up and Down go through the results and back to the search field.
    this.el.addEventListener("keydown", (e) => {
      const by = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
      const stops = [this.input, ...this.results.querySelectorAll<HTMLElement>(".source")];
      const at = stops.indexOf(e.target as HTMLInputElement);
      if (!by || at < 0 || !stops[at + by]) return;
      e.preventDefault();
      stops[at + by].focus();
    });
    this.el.addEventListener("click", (e) => {
      // The backdrop, or a tag that leads to the topics view.
      if (e.target === this.el || (e.target as Element).closest("a.tag")) this.el.close();
    });
  }

  private pick(block: NoteBlock): void {
    this.scrollPosition = this.results.scrollTop;
    this.el.close();
    this.open(block);
  }

  show(): void {
    if (this.el.open) return;
    const tag = this.tag.value;
    this.tag.replaceChildren(h("option", { value: "" }, "Any"), ...topics().map(([t]) => t).sort().map((t) => h("option", { value: t }, `#${t}`)));
    this.tag.value = tag;
    if (this.tag.selectedIndex < 0) this.tag.value = "";
    this.el.showModal();
    this.input.select();
    const { scrollPosition } = this;
    this.run(true);
    this.results.scrollTop = scrollPosition; // back to the result that was opened last
  }

  /** Blocks matching the current search; empty when nothing was searched for. */
  current(): NoteBlock[] {
    const filter = this.filter();
    return filter ? findBlocks(filter) : [];
  }

  private filter(): Filter | null {
    const f: Filter = {
      ...parseQuery(this.input.value),
      tags: this.tag.value ? [this.tag.value] : [],
      tagMode: "any",
      from: this.from.value,
      to: this.to.value,
    };
    return f.terms.length || f.tagPrefixes.length || f.tags.length || f.from || f.to ? f : null;
  }

  run(again = false): void {
    clearTimeout(this.timer);
    if (!again) this.shown = 0;
    const filter = this.filter();
    this.found = this.current();
    this.exportBtn.hidden = !this.found.length;
    if (!filter) {
      this.count.textContent = "";
      this.results.replaceChildren(h("p", { className: "hint" }, "Every word has to appear in the same block. Use quotes for an exact phrase."));
      return;
    }
    this.count.textContent = plural(this.found.length, "result", "results") + (isIndexed() ? "" : " so far, still reading notes…");
    this.results.replaceChildren(this.found.length
      ? blockList(this.found, { shown: this.shown, onShown: (n) => (this.shown = n), terms: filter.terms, formatDate: (d) => shortDate(d, this.today()), open: (b) => this.pick(b) })
      : h("p", { className: "hint" }, "Nothing matches. Try fewer words, part of a word, or a wider date range."));
    this.results.scrollTop = this.scrollPosition = 0;
  }

  /** Notes changed while the dialog is open. */
  refresh(): void {
    if (!this.el.open) return;
    const { scrollTop } = this.results;
    this.run(true);
    this.results.scrollTop = scrollTop;
  }
}
