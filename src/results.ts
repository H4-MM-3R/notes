// Block lists: the topics view and the search dialog.
import { parseNote, type NoteBlock, type ParsedNote } from "./blocks";
import { shortDate } from "./dates";
import { button, h } from "./dom";
import { findBlocks, getNote, isIndexed, topics } from "./notes";
import { renderBlock, topicHash } from "./render";
import { NO_FILTER, parseQuery, type Filter } from "./search";

const PAGE = 50;
/** Longer blocks start folded. */
const LONG = { chars: 600, lines: 8 };

interface ListOptions {
  terms?: string[];
  formatDate: (date: string) => string;
  open: (block: NoteBlock) => void;
  pageSize?: number;
}

const plural = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? "" : "s"}`;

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
        ...content(note, b),
      ),
    );
    row.addEventListener("click", (e) => {
      if ((e.target as Element).closest("a, button") || getSelection()?.isCollapsed === false) return;
      o.open(b);
    });
    return row;
  };
  const page = (size: number) => {
    const focusNew = document.activeElement === more;
    const rows = blocks.slice(shown, shown + size).map(entry);
    list.append(...rows);
    shown += rows.length;
    more.hidden = shown >= blocks.length;
    more.textContent = `Show more (${(blocks.length - shown).toLocaleString()} left)`;
    if (focusNew) rows[0]?.querySelector("button")?.focus();
  };
  page(o.pageSize ?? PAGE);
  return h("div", {}, list, more);
}

// ---------- topics ----------

const TOPICS_PER_PAGE = 20;
/** Tags offered at once; with more than this there is a field to find the others. */
const MAX_CHIPS = 30;

export class TopicsView {
  readonly el = h("div", { className: "topics" });
  private selected: string[] = [];
  private mode: Filter["tagMode"] = "any";
  private counts = new Map<string, number>();
  private chips = h("div", { className: "chips", attrs: { role: "group", "aria-label": "Filter by tag" } });
  private find = h("input", { type: "search", placeholder: "Find a tag", className: "find-tag", attrs: { "aria-label": "Find a tag" } });
  private results = h("div");

  constructor(private today: () => string, private open: (block: NoteBlock) => void) {
    this.find.addEventListener("input", () => this.renderChips());
    this.el.append(this.find, this.chips, this.results);
  }

  show(tags: string[]): void {
    this.selected = tags;
    this.render();
  }

  render(): void {
    const all = topics();
    const list = (blocks: NoteBlock[], pageSize?: number) =>
      blockList(blocks, { formatDate: (d) => shortDate(d, this.today()), open: this.open, pageSize });

    this.counts = new Map(all.map(([tag, blocks]) => [tag, blocks.length]));
    for (const t of this.selected) if (!this.counts.has(t)) this.counts.set(t, 0);
    this.find.hidden = this.counts.size <= MAX_CHIPS;
    this.chips.hidden = !this.counts.size;
    this.renderChips();

    if (!all.length && !this.selected.length) {
      this.results.replaceChildren(h("p", { className: "hint" },
        isIndexed() ? "Add a #tag to a line and it will show up here. A tag on a line of its own covers everything below it." : "Reading your notes…"));
      return;
    }

    if (this.selected.length) {
      const found = findBlocks({ ...NO_FILTER, tags: this.selected, tagMode: this.mode });
      const summary = h("p", { className: "summary" }, h("span", { attrs: { role: "status" } }, plural(found.length, "matching block")));
      if (this.selected.length > 1) {
        summary.append(this.mode === "any" ? " with any of these tags" : " with all of these tags", button(this.mode === "any" ? "Require all" : "Allow any", () => {
          this.mode = this.mode === "any" ? "all" : "any";
          this.render();
        }, "link"));
      }
      summary.append(h("a", { href: "#topics" }, "Clear filter"));
      this.results.replaceChildren(
        h("section", { className: "topic" }, h("h2", {}, this.selected.map((t) => `#${t}`).join(" ")), summary, list(found)));
      return;
    }

    const sections = h("div");
    const more = button("Show more topics", () => page(), "link");
    let shown = 0;
    const page = () => {
      for (const [tag, blocks] of all.slice(shown, (shown += TOPICS_PER_PAGE))) {
        sections.append(h("section", { className: "topic" },
          h("h2", {}, h("a", { href: topicHash([tag]) }, `#${tag}`), h("small", {}, plural(blocks.length, "block"))),
          list(blocks, 5),
        ));
      }
      more.hidden = shown >= all.length;
    };
    page();
    this.results.replaceChildren(sections, more);
  }

  private renderChips(): void {
    const wanted = this.find.hidden ? "" : this.find.value.trim().toLowerCase().replace(/^#/, "");
    const tags = [...this.counts].filter(([t]) => t.includes(wanted) || this.selected.includes(t));
    // Selected tags always stay in reach.
    const shown = tags.filter(([t], i) => i < MAX_CHIPS || this.selected.includes(t));
    const chip = (href: string, on: boolean, ...label: (string | Node)[]) =>
      h("a", { className: "chip", href, attrs: on ? { "aria-current": "true" } : {} }, ...label);
    this.chips.replaceChildren(
      chip("#topics", !this.selected.length, "All"),
      ...shown.map(([tag, n]) => {
        const on = this.selected.includes(tag);
        const next = on ? this.selected.filter((t) => t !== tag) : [...this.selected, tag];
        return chip(next.length ? topicHash(next) : "#topics", on, `#${tag} `, h("small", {}, String(n)));
      }),
      ...(tags.length > shown.length ? [h("span", { className: "hint" }, `${tags.length - shown.length} more`)] : []),
    );
  }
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
  private timer: number | undefined;

  constructor(private today: () => string, private open: (block: NoteBlock) => void, onExport: () => void) {
    this.exportBtn = button("Export these results", () => {
      this.el.close();
      onExport();
    }, "link");
    this.el = h("dialog", { className: "search", attrs: { "aria-label": "Search" } },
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
    this.run();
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

  run(): void {
    clearTimeout(this.timer);
    const filter = this.filter();
    this.found = this.current();
    this.exportBtn.hidden = !this.found.length;
    if (!filter) {
      this.count.textContent = "";
      this.results.replaceChildren(h("p", { className: "hint" }, "Every word has to appear in the same block. Use quotes for an exact phrase."));
      return;
    }
    this.count.textContent = plural(this.found.length, "result") + (isIndexed() ? "" : " so far, still reading notes…");
    this.results.replaceChildren(this.found.length
      ? blockList(this.found, { terms: filter.terms, formatDate: (d) => shortDate(d, this.today()), open: (b) => this.pick(b) })
      : h("p", { className: "hint" }, "Nothing matches. Try fewer words, part of a word, or a wider date range."));
    this.results.scrollTop = this.scrollPosition = 0;
  }

  /** Notes changed while the dialog is open. */
  refresh(): void {
    if (this.el.open) this.run();
  }
}
