// Block lists: the topics view, the search dialog, and the rows of the Todos view.
import { parseNote, UNTAGGED, type NoteBlock, type ParsedNote } from "./blocks";
import { shortDate } from "./dates";
import { button, h } from "./dom";
import { findBlocks, getNote, isIndexed, topics } from "./notes";
import { renderBlock, tagLink, topicHash } from "./render";
import { NO_FILTER, parseQuery, type Filter } from "./search";
import { taskBox } from "./tasks";

const PAGE = 50;
/** Longer blocks start folded. */
const LONG = { chars: 600, lines: 8 };

interface ListOptions {
  terms?: string[];
  formatDate: (date: string) => string;
  open: (block: NoteBlock) => void;
  pageSize?: number;
  /** Tells the lists of a view apart. */
  name: string;
  /** Remembers how many rows each list shows when the view renders again. */
  pages: Map<string, number>;
  /** Also name the tags a block has from its section. */
  showInherited?: boolean;
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** Matching blocks with their source date, rendered a page at a time. */
export function blockList(blocks: NoteBlock[], o: ListOptions): HTMLElement {
  const list = h("ul", { className: "entries" });
  const more = button("", () => page(PAGE), "link");
  const parsed = new Map<string, ParsedNote>();
  let shown = 0;

  const content = (note: ParsedNote, b: NoteBlock): HTMLElement[] => {
    const text = renderBlock(note, b, o.terms ?? []);
    if (o.showInherited) {
      for (const tag of b.inheritedTags) if (!b.inlineTags.includes(tag)) text.append(" ", tagLink(tag, `#${tag}`));
    }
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
    o.pages.set(o.name, shown);
    more.hidden = shown >= blocks.length;
    more.textContent = `Show more (${(blocks.length - shown).toLocaleString()} left)`;
    if (focusNew) rows[0]?.querySelector("button")?.focus();
  };
  page(Math.max(o.pageSize ?? PAGE, o.pages.get(o.name) ?? 0));
  return h("div", { data: { list: o.name } }, list, more);
}

/** Tags offered at once; with more than this there is a field to find the others. */
const MAX_CHIPS = 30;

/** Links that select tags in a view, whose address is #view/tag,tag. */
export class TagChips {
  private chips = h("div", { className: "chips", attrs: { role: "group", "aria-label": "Filter by tag" } });
  private find = h("input", { type: "search", placeholder: "Find a tag", className: "find-tag", attrs: { "aria-label": "Find a tag" } });
  readonly el = h("div", {}, this.find, this.chips);
  private counts: [string, number][] = [];
  private selected: string[] = [];

  constructor(private view: string) {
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
      h("a", { className: "chip", href: topicHash(next, this.view), attrs: on ? { "aria-current": "true" } : {} }, ...label);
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

// ---------- topics ----------

const TOPICS_PER_PAGE = 20;
type Kind = "all" | "notes" | "tasks";
const KINDS: [Kind, string][] = [["all", "Notes and tasks"], ["notes", "Notes only"], ["tasks", "Tasks only"]];
const isKind = (b: NoteBlock, kind: Kind): boolean => kind === "all" || (b.checked !== null) === (kind === "tasks");

export class TopicsView {
  readonly el = h("div", { className: "topics", data: { tasks: "" } });
  private selected: string[] = [];
  private mode: Filter["tagMode"] = "any";
  private kind: Kind = "all";
  private pages = new Map<string, number>();
  private chips = new TagChips("topics");
  private kinds = h("select", { className: "quiet-select", attrs: { "aria-label": "Show" } }, ...KINDS.map(([value, label]) => h("option", { value }, label)));
  private results = h("div");

  constructor(private today: () => string, private open: (block: NoteBlock) => void) {
    this.kinds.addEventListener("change", () => {
      this.kind = this.kinds.value as Kind;
      this.pages.clear();
      this.render();
    });
    this.el.append(h("div", { className: "topics-head" }, this.chips.el, this.kinds), this.results);
  }

  show(tags: string[]): void {
    if (tags.join() !== this.selected.join()) this.pages.clear();
    this.selected = tags;
    this.render();
  }

  render(): void {
    const everything = topics();
    const all = everything.map(([tag, blocks]): [string, NoteBlock[]] => [tag, blocks.filter((b) => isKind(b, this.kind))]).filter(([, blocks]) => blocks.length);
    const list = (blocks: NoteBlock[], name: string, pageSize?: number) =>
      blockList(blocks, { formatDate: (d) => shortDate(d, this.today()), open: this.open, pageSize, name, pages: this.pages });

    this.chips.update(all.map(([tag, blocks]) => [tag, blocks.length]), this.selected);
    // Only worth asking when there is something of both.
    this.kinds.hidden = this.kind === "all" && !everything.some(([, blocks]) => blocks.some((b) => b.checked !== null));

    if (!all.length && !this.selected.length && this.kind !== "all") {
      this.results.replaceChildren(h("p", { className: "hint" }, this.kind === "tasks" ? "No tagged tasks." : "No tagged notes."));
      return;
    }
    if (!all.length && !this.selected.length) {
      this.results.replaceChildren(h("p", { className: "hint" },
        isIndexed() ? "Add a #tag to a line and it will show up here. A tag on a line of its own covers everything below it." : "Reading your notes…"));
      return;
    }

    if (this.selected.length) {
      const found = findBlocks({ ...NO_FILTER, tags: this.selected, tagMode: this.mode }).filter((b) => isKind(b, this.kind));
      const summary = h("p", { className: "summary" }, h("span", { attrs: { role: "status" } }, plural(found.length, "matching entry", "matching entries")));
      if (this.selected.length > 1) {
        summary.append(this.mode === "any" ? " with any of these tags" : " with all of these tags", button(this.mode === "any" ? "Require all" : "Allow any", () => {
          this.mode = this.mode === "any" ? "all" : "any";
          this.render();
        }, "link"));
      }
      summary.append(h("a", { href: "#topics" }, "Clear filter"));
      this.results.replaceChildren(
        h("section", { className: "topic" }, h("h2", {}, this.selected.map((t) => `#${t}`).join(" ")), summary, list(found, "selected")));
      return;
    }

    const sections = h("div");
    const more = button("Show more topics", () => page(), "link");
    let shown = 0;
    const page = () => {
      for (const [tag, blocks] of all.slice(shown, (shown += TOPICS_PER_PAGE))) {
        sections.append(h("section", { className: "topic" },
          h("h2", {}, h("a", { href: topicHash([tag]) }, `#${tag}`), h("small", {}, plural(blocks.length, "entry", "entries"))),
          list(blocks, `#${tag}`, 5),
        ));
      }
      more.hidden = shown >= all.length;
    };
    page();
    this.results.replaceChildren(sections, more);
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
  private pages = new Map<string, number>();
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
    if (!again) this.pages.clear();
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
      ? blockList(this.found, { name: "results", pages: this.pages, terms: filter.terms, formatDate: (d) => shortDate(d, this.today()), open: (b) => this.pick(b) })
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
