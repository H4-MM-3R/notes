// The Topics view: everything with a tag, topic after topic on one page, and a table of
// contents that scrolls to a topic. Nothing is ever filtered away. The page itself scrolls.
import { parseNote, type NoteBlock, type ParsedNote } from "./blocks";
import { fullDate, monthOf, shortDate, yearOf } from "./dates";
import { button, h, reconcile } from "./dom";
import { blocksOf, getNote, isIndexed, topics } from "./notes";
import { renderBlock } from "./render";
import { taskBox } from "./tasks";
import { groupByDate, nestEntries, topicLabels, type DateGroup, type TopicNode } from "./topicSections";

/** With more entries than this, months are only drawn when they come near the screen. */
const DRAW_ALL = 1500;
const NEAR = 1200; // px
/** Rough heights of what isn't drawn yet. */
const ENTRY_HEIGHT = 32;
const GROUP_GAP = 22;

/** The entries of one topic from one month: the unit that is drawn or not. */
interface Month {
  el: HTMLElement;
  groups: DateGroup[];
  drawn: boolean;
  /** Drawn days, by a key that changes when their content does. */
  days: Map<string, HTMLElement>;
}

interface Section {
  el: HTMLElement;
  heading: HTMLElement;
  link: HTMLAnchorElement;
  sheetLink: HTMLAnchorElement;
  months: Map<string, Month>;
}

export class TopicsView {
  readonly el = h("div", { className: "topics", data: { tasks: "" } });
  private sections = new Map<string, Section>();
  private order: string[] = [];
  private active: string | null = null;
  private lazy = false;
  private parsed = new Map<string, ParsedNote>();

  private navList = h("ul");
  private nav = h("nav", { className: "topic-nav", attrs: { "aria-label": "Topics" } }, h("p", {}, "Topics"), this.navList);
  private content = h("div", { className: "topic-content" });
  private jumpLabel = h("span");
  private jump = h("button", { type: "button", className: "topic-jump", onclick: () => this.openSheet() },
    h("span", { attrs: { "aria-hidden": "true" } }, "≡"), this.jumpLabel, h("span", { attrs: { "aria-hidden": "true" } }, "⌃"));
  private sheetList = h("ul");
  private sheet = h("dialog", { className: "topic-sheet", attrs: { "aria-label": "Jump to topic" } },
    h("div", { className: "row" }, h("h2", {}, "Jump to topic"), h("span", { className: "spacer" }), button("×", () => this.sheet.close(), "icon")),
    this.sheetList);

  /** What is at the top of the screen, to keep it there when something above changes. */
  private anchor: { el: HTMLElement; key: string; top: number } | null = null;
  /** While a jump scrolls, the target stays the active topic. */
  private jumping: number | undefined;
  private frame = 0;
  /** A topic to go to once the notes have been read. */
  private wanted: string | null = null;
  private near = new IntersectionObserver((entries) => {
    const months = entries.filter((e) => e.isIntersecting).map((e) => this.monthOf(e.target as HTMLElement));
    if (months.length) this.keepPlace(() => months.forEach((m) => m && this.draw(m)));
  }, { rootMargin: `${NEAR}px 0px` });

  constructor(private today: () => string, private openDate: (date: string) => void, private openBlock: (block: NoteBlock) => void) {
    this.sheet.querySelector("button")!.setAttribute("aria-label", "Close");
    this.sheet.addEventListener("click", (e) => {
      if (e.target === this.sheet) this.sheet.close();
    });
    this.el.addEventListener("click", (e) => {
      const link = (e.target as Element).closest<HTMLAnchorElement>("a[data-topic], a.tag");
      if (!link || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault(); // moving around on this page leaves no trail for the Back button
      if (this.sheet.open) this.sheet.close();
      this.goTo(link.dataset.topic ?? decodeURIComponent(link.hash.split("/")[1]));
    });
    window.addEventListener("scroll", () => this.onScroll(), { passive: true });
    window.addEventListener("resize", () => this.onResize());
  }

  // ---------- drawing ----------

  /** Bring the page in line with the notes, redrawing only the days that changed. */
  render(): void {
    this.keepPlace(() => this.update());
    if (this.wanted !== null && isIndexed()) this.goTo(this.wanted);
    else if (this.jumping === undefined) this.follow();
  }

  /** The page was shown again at its old position: the topic that was active then still is. */
  resume(): void {
    if (this.active === null) this.follow();
    else this.settleLater();
  }

  private update(): void {
    const all = topics();
    const labels = topicLabels(all.map(([tag]) => tag));
    this.lazy = all.reduce((n, [, blocks]) => n + blocks.length, 0) > DRAW_ALL;
    const previous = this.order;
    this.order = all.map(([tag]) => tag);

    for (const [tag, s] of this.sections) {
      if (labels.has(tag)) continue;
      for (const m of s.months.values()) this.near.unobserve(m.el);
      this.sections.delete(tag);
    }
    for (const [tag, blocks] of all) this.updateSection(tag, labels.get(tag)!, blocks);
    this.parsed.clear();

    // The active topic is gone: take the one that is now in its place.
    if (this.active !== null && !this.sections.has(this.active)) this.setActive(this.order[Math.min(Math.max(0, previous.indexOf(this.active)), this.order.length - 1)] ?? null);
    else if (this.active === null && this.order.length) this.setActive(this.order[0]);

    const sections = this.order.map((tag) => this.sections.get(tag)!);
    reconcile(this.navList, sections.map((s) => s.link.parentElement!));
    reconcile(this.sheetList, sections.map((s) => s.sheetLink.parentElement!));
    if (!sections.length) {
      this.content.replaceChildren(...(isIndexed()
        ? [h("p", {}, "No topics yet."), h("p", { className: "hint" }, "Add a hashtag to a daily note to organize it by topic.")]
        : [h("p", { className: "hint" }, "Reading your notes…")]));
    } else reconcile(this.content, sections.map((s) => s.el));
    // One topic needs no way to get around.
    this.el.classList.toggle("single", sections.length < 2);
    reconcile(this.el, sections.length > 1 ? [this.nav, this.content, this.jump, this.sheet] : [this.content]);
  }

  private updateSection(tag: string, label: string, blocks: NoteBlock[]): void {
    let s = this.sections.get(tag);
    if (!s) {
      const id = `topic-${encodeURIComponent(tag)}`;
      const link = () => h("a", { href: `#topics/${encodeURIComponent(tag)}`, data: { topic: tag } });
      const heading = h("h2", { id });
      const el = h("section", { className: "topic", data: { key: tag, list: tag }, attrs: { "aria-labelledby": id } }, heading);
      s = { el, heading, link: link(), sheetLink: link(), months: new Map() };
      h("li", {}, s.link);
      h("li", {}, s.sheetLink);
      this.sections.set(tag, s);
    }
    for (const el of [s.heading, s.link, s.sheetLink]) if (el.textContent !== label) el.textContent = label;

    const byMonth = new Map<string, DateGroup[]>();
    for (const g of groupByDate(blocks)) byMonth.set(monthOf(g.date), [...(byMonth.get(monthOf(g.date)) ?? []), g]);
    for (const [key, m] of s.months) {
      if (byMonth.has(key)) continue;
      this.near.unobserve(m.el);
      s.months.delete(key);
    }
    for (const [key, groups] of byMonth) {
      let m = s.months.get(key);
      if (!m) s.months.set(key, (m = { el: h("div", { data: { topic: tag, month: key } }), groups, drawn: false, days: new Map() }));
      m.groups = groups;
      if (m.drawn || !this.lazy) this.draw(m);
      else {
        m.el.style.height = `${groups.reduce((n, g) => n + GROUP_GAP + g.entries.length * ENTRY_HEIGHT, 0)}px`;
        this.near.observe(m.el);
      }
    }
    reconcile(s.el, [s.heading, ...[...byMonth.keys()].map((key) => s.months.get(key)!.el)]);
  }

  private monthOf(el: HTMLElement): Month | undefined {
    return this.sections.get(el.dataset.topic!)?.months.get(el.dataset.month!);
  }

  private draw(m: Month): void {
    const { topic } = m.el.dataset;
    const days = new Map<string, HTMLElement>();
    for (const g of m.groups) {
      const key = JSON.stringify([g.date, getNote(g.date)?.updatedAt, g.entries.map((b) => b.index), yearOf(this.today())]);
      days.set(key, m.days.get(key) ?? this.day(topic!, g));
    }
    m.days = days;
    m.drawn = true;
    m.el.style.height = "";
    this.near.unobserve(m.el);
    reconcile(m.el, [...days.values()]);
  }

  private day(tag: string, { date, entries }: DateGroup): HTMLElement {
    let note = this.parsed.get(date);
    if (!note) this.parsed.set(date, (note = parseNote(getNote(date)?.text ?? "", date)));
    const go = button(shortDate(date, this.today()), () => this.openDate(date), "source");
    go.setAttribute("aria-label", `${fullDate(date)}, open this day`);
    return h("div", { className: "topic-day", data: { key: `${tag}|${date}` } },
      go, h("ul", {}, ...nestEntries(entries, blocksOf(date)).map((n) => this.node(tag, n, note))));
  }

  private node(tag: string, { block, context, children }: TopicNode, note: ParsedNote): HTMLElement {
    const nested = children.length ? h("ul", {}, ...children.map((c) => this.node(tag, c, note))) : null;
    if (!block) return h("li", {}, h("div", { className: "context" }, context!), nested);
    const source = button("↗", () => this.openBlock(block), "to-source");
    source.title = "Open in its note";
    source.setAttribute("aria-label", `Open in its note: ${block.text.trim().slice(0, 60)}`);
    const row = h("div", { className: `topic-entry is-${block.type}${block.checked ? " done" : ""}` },
      block.checked !== null && taskBox(block, note.blocks), renderBlock(note, block, [], tag), source);
    return h("li", {}, row, nested);
  }

  // ---------- moving around ----------

  private get top(): number {
    return document.querySelector(".toolbar")!.getBoundingClientRect().bottom;
  }

  /** Scroll to a topic. All others stay where they are. */
  goTo(tag: string): void {
    this.wanted = isIndexed() ? null : tag;
    const s = this.sections.get(tag);
    if (!s || !this.el.isConnected) return;
    // Draw what will be on screen first, so nothing moves on arrival.
    let ahead = 0;
    for (const t of this.order.slice(this.order.indexOf(tag))) {
      for (const m of this.sections.get(t)!.months.values()) {
        if (ahead > innerHeight * 2) break;
        if (!m.drawn) this.draw(m);
        ahead += m.el.offsetHeight;
      }
    }
    this.parsed.clear();
    this.setActive(tag);
    this.settleLater();
    const smooth = !this.lazy && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    s.el.scrollIntoView({ block: "start", behavior: smooth ? "smooth" : "instant" });
  }

  /** A jump is over when nothing has scrolled for a moment. */
  private settleLater(): void {
    clearTimeout(this.jumping);
    this.jumping = window.setTimeout(() => {
      this.jumping = undefined;
      this.remember();
    }, 150);
  }

  private onScroll(): void {
    if (!this.el.isConnected || this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      if (this.jumping !== undefined) this.settleLater();
      else this.follow();
    });
  }

  private onResize(): void {
    if (!this.el.isConnected) return;
    if (this.sheet.open && getComputedStyle(this.jump).display === "none") this.sheet.close();
    this.restorePlace();
    this.follow();
  }

  /** Make the topic being read the active one: the last that starts above the reading line. */
  follow(): void {
    if (!this.order.length || !this.el.isConnected) return;
    // The line is just below the toolbar, and moves down over the last screenful, so that
    // short topics at the end, which can't reach the top, get their turn too.
    const max = document.documentElement.scrollHeight - innerHeight;
    const span = Math.min(innerHeight, max);
    const progress = span > 0 ? Math.max(0, 1 - (max - scrollY) / span) : 0;
    const { top } = this;
    const line = top + 40 + progress * (innerHeight - top - 40);
    let current = this.order[0];
    for (const tag of this.order) {
      if (this.sections.get(tag)!.el.getBoundingClientRect().top > line) break;
      current = tag;
    }
    this.setActive(current);
    this.remember();
  }

  private setActive(tag: string | null): void {
    if (tag === this.active) return;
    const mark = (t: string | null, on: boolean) => {
      const s = t === null ? undefined : this.sections.get(t);
      for (const link of s ? [s.link, s.sheetLink] : []) {
        if (on) link.setAttribute("aria-current", "location");
        else link.removeAttribute("aria-current");
      }
      return s;
    };
    mark(this.active, false);
    this.active = tag;
    const s = mark(tag, true);
    if (!s) return;
    this.jumpLabel.textContent = s.heading.textContent;
    this.jump.setAttribute("aria-label", `Jump to topic, now at ${s.heading.textContent}`);
    // Bring the item into the list's view, without touching the page.
    const nav = this.nav.getBoundingClientRect();
    const item = s.link.getBoundingClientRect();
    if (item.top < nav.top) this.nav.scrollTop -= nav.top - item.top + 8;
    else if (item.bottom > nav.bottom) this.nav.scrollTop += item.bottom - nav.bottom + 8;
  }

  private openSheet(): void {
    this.sheet.showModal();
    const current = this.active === null ? null : this.sections.get(this.active)?.sheetLink;
    current?.focus();
    current?.scrollIntoView({ block: "nearest" });
  }

  // ---------- keeping the place ----------

  private remember(): void {
    const box = this.content.getBoundingClientRect();
    const at = document.elementFromPoint(box.left + box.width / 2, this.top + 12)?.closest<HTMLElement>("[data-key]");
    const el = at && this.content.contains(at) ? at : this.active !== null ? this.sections.get(this.active)?.el : null;
    this.anchor = el ? { el, key: el.dataset.key!, top: el.getBoundingClientRect().top } : null;
  }

  /** Scroll so that what was at the top of the screen is there again. */
  private restorePlace(): void {
    if (!this.anchor || scrollY <= 0) return;
    const { key, top } = this.anchor;
    const el = this.anchor.el.isConnected ? this.anchor.el : this.content.querySelector<HTMLElement>(`[data-key=${CSS.escape(key)}]`);
    const moved = el ? el.getBoundingClientRect().top - top : 0;
    if (Math.abs(moved) >= 1) window.scrollBy({ top: moved, behavior: "instant" });
  }

  private keepPlace(change: () => void): void {
    if (!this.el.isConnected) return change();
    this.remember();
    change();
    this.restorePlace();
  }
}
