// A page of sections, one after the other, with a table of contents that scrolls to them and
// follows the reader. Topics and Todos are both this; they decide what the sections are and how
// an entry looks. Nothing is ever filtered away. The browser window itself scrolls.
import { parseNote, type NoteBlock, type ParsedNote } from "./blocks";
import { monthOf } from "./dates";
import { button, h, reconcile } from "./dom";
import { getNote, isIndexed } from "./notes";
import { groupByDate, type DateGroup } from "./sections";

export interface PageSection {
  /** A tag, or a name starting with "~", which no tag can. */
  key: string;
  label: string;
  /** Without a heading, and not in the table of contents. */
  isPlain?: boolean;
  /** In place of the label as the heading's content. */
  heading?: HTMLElement;
  /** Beside the heading. */
  action?: HTMLElement;
  before?: HTMLElement[];
  /** Entries come newest note first. */
  parts: { key: string; heading?: string; entries: NoteBlock[] }[];
  after?: HTMLElement[];
}

interface PageOptions {
  /** The view's name in addresses, ids and class names. */
  name: string;
  listTitle: string;
  jumpTitle: string;
  /** What holds the entries of a month: a list if days are drawn as list items. */
  holder: "div" | "ul";
  drawDay(part: string, day: DateGroup, note: ParsedNote): HTMLElement[];
  /** Called before going to a section. */
  prepare?(key: string): void;
}

/** With more entries than this, months are only drawn when they come near the screen. */
const DRAW_ALL = 1500;
const NEAR = 1200; // px
/** Rough heights of what isn't drawn yet. */
const ENTRY_HEIGHT = 32;
const GROUP_GAP = 22;

/** The entries of one part of a section from one month: the unit that is drawn or not. */
interface Month {
  el: HTMLElement;
  part: string;
  groups: DateGroup[];
  drawn: boolean;
  /** Drawn days, by a key that changes when their content does. */
  days: Map<string, HTMLElement[]>;
}

interface Section {
  isPlain: boolean;
  el: HTMLElement;
  label: string;
  heading: HTMLElement;
  head: HTMLElement;
  link: HTMLAnchorElement;
  sheetLink: HTMLAnchorElement;
  months: Map<string, Month>;
}

export class SectionPage {
  readonly el: HTMLElement;
  private sections = new Map<string, Section>();
  private order: string[] = [];
  private active: string | null = null;
  private lazy = false;
  private parsed = new Map<string, ParsedNote>();

  private navList = h("ul");
  private nav: HTMLElement;
  private content = h("div", { className: "section-content" });
  private jumpLabel = h("span");
  private jump = h("button", { type: "button", className: "section-jump", onclick: () => this.openSheet() },
    h("span", { attrs: { "aria-hidden": "true" } }, "≡"), this.jumpLabel, h("span", { attrs: { "aria-hidden": "true" } }, "⌃"));
  private sheetList = h("ul");
  private sheet: HTMLDialogElement;

  /** What is at the top of the screen, to keep it there when something above changes. */
  private anchor: { el: HTMLElement; key: string; top: number } | null = null;
  /** While a jump scrolls, the target stays the active section. */
  private jumping: number | undefined;
  /** The reader chose the active section and hasn't scrolled since: updates don't change it. */
  private chosen = false;
  private frame = 0;
  /** A section to go to once the notes have been read. */
  private wanted: string | null = null;
  private monthsByElement = new WeakMap<Element, Month>();
  private near = new IntersectionObserver((entries) => {
    const months = entries.filter((e) => e.isIntersecting).map((e) => this.monthsByElement.get(e.target)!);
    if (months.length) this.keepPlace(() => months.forEach((m) => this.draw(m)));
  }, { rootMargin: `${NEAR}px 0px` });

  constructor(private options: PageOptions) {
    const { name, listTitle, jumpTitle } = options;
    this.el = h("div", { className: `sections ${name}`, data: { tasks: "" } });
    this.nav = h("nav", { className: "section-nav", attrs: { "aria-label": listTitle } }, h("p", {}, listTitle), this.navList);
    const close = button("×", () => this.sheet.close(), "icon");
    close.setAttribute("aria-label", "Close");
    this.sheet = h("dialog", { className: "section-sheet", attrs: { "aria-label": jumpTitle } },
      h("div", { className: "row" }, h("h2", {}, jumpTitle), h("span", { className: "spacer" }), close), this.sheetList);
    this.sheet.addEventListener("click", (e) => {
      if (e.target === this.sheet) this.sheet.close();
    });
    this.el.addEventListener("click", (e) => {
      const link = (e.target as Element).closest<HTMLAnchorElement>("a[data-section]");
      if (!link || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault(); // moving around on this page leaves no trail for the Back button
      if (this.sheet.open) this.sheet.close();
      this.goTo(link.dataset.section!);
    });
    window.addEventListener("scroll", () => this.onScroll(), { passive: true });
    window.addEventListener("resize", () => this.onResize());
  }

  // ---------- drawing ----------

  /**
   * Show these sections, redrawing only the days that changed. `lead` comes before them, and
   * `navigable` is whether to offer a way to get around.
   */
  render(sections: PageSection[], navigable: boolean, lead: HTMLElement[] = []): void {
    this.keepPlace(() => this.update(sections, navigable, lead));
    if (this.wanted !== null && isIndexed()) this.goTo(this.wanted);
    else if (this.jumping === undefined && !this.chosen) this.follow();
  }

  /** The page was shown again at its old position: the section that was active then still is. */
  resume(): void {
    if (this.active === null) return this.follow();
    this.chosen = true;
    this.settleLater();
  }

  private update(wanted: PageSection[], navigable: boolean, lead: HTMLElement[]): void {
    this.lazy = wanted.reduce((n, s) => n + s.parts.reduce((m, p) => m + p.entries.length, 0), 0) > DRAW_ALL;
    const previous = this.order;
    this.order = wanted.map((s) => s.key);
    for (const [key, s] of this.sections) {
      if (this.order.includes(key)) continue;
      for (const m of s.months.values()) this.near.unobserve(m.el);
      this.sections.delete(key);
    }
    for (const s of wanted) this.updateSection(s);
    this.parsed.clear();

    // The active section is gone: take the one that is now in its place.
    if (this.active !== null && !this.sections.has(this.active)) this.setActive(this.order[Math.min(Math.max(0, previous.indexOf(this.active)), this.order.length - 1)] ?? null);
    else if (this.active === null && this.order.length) this.setActive(this.order[0]);

    const sections = this.order.map((key) => this.sections.get(key)!);
    const listed = sections.filter((s) => !s.isPlain);
    reconcile(this.navList, listed.map((s) => s.link.parentElement!));
    reconcile(this.sheetList, listed.map((s) => s.sheetLink.parentElement!));
    reconcile(this.content, [...lead, ...sections.map((s) => s.el)]);
    this.el.classList.toggle("single", !navigable);
    reconcile(this.el, navigable ? [this.nav, this.content, this.jump, this.sheet] : [this.content]);
  }

  private updateSection({ key, label, isPlain = false, heading, action, before = [], parts, after = [] }: PageSection): void {
    let s = this.sections.get(key);
    if (!s) {
      const { name } = this.options;
      const id = `${name}-${encodeURIComponent(key)}`;
      const link = () => h("a", { href: `#${name}/${encodeURIComponent(key)}`, data: { section: key } });
      const h2 = h("h2", { id });
      const el = h("section", { className: "section", data: { key, list: key }, attrs: isPlain ? { "aria-label": label } : { "aria-labelledby": id } });
      s = { isPlain, el, label, heading: h2, head: h("div", { className: "section-head" }, h2), link: link(), sheetLink: link(), months: new Map() };
      h("li", {}, s.link);
      h("li", {}, s.sheetLink);
      this.sections.set(key, s);
    }
    s.label = label;
    for (const el of [s.link, s.sheetLink, ...(heading ? [] : [s.heading])]) if (el.textContent !== label) el.textContent = label;
    if (heading) reconcile(s.heading, [heading]);
    reconcile(s.head, [s.heading, ...(action ? [action] : [])]);

    const content: HTMLElement[] = [];
    const seen = new Set<string>();
    for (const part of parts) {
      if (part.heading !== undefined) content.push(h("h3", {}, part.heading));
      const byMonth = new Map<string, DateGroup[]>();
      for (const g of groupByDate(part.entries)) byMonth.set(monthOf(g.date), [...(byMonth.get(monthOf(g.date)) ?? []), g]);
      for (const [month, groups] of byMonth) {
        const id = `${part.key}|${month}`;
        seen.add(id);
        let m = s.months.get(id);
        if (!m) {
          s.months.set(id, (m = { el: h(this.options.holder, { className: "section-month" }), part: part.key, groups, drawn: false, days: new Map() }));
          this.monthsByElement.set(m.el, m);
        }
        m.groups = groups;
        if (m.drawn || !this.lazy) this.draw(m);
        else {
          m.el.style.height = `${groups.reduce((n, g) => n + GROUP_GAP + g.entries.length * ENTRY_HEIGHT, 0)}px`;
          this.near.observe(m.el);
        }
        content.push(m.el);
      }
    }
    for (const [id, m] of s.months) {
      if (seen.has(id)) continue;
      this.near.unobserve(m.el);
      s.months.delete(id);
    }
    reconcile(s.el, [...(isPlain ? [] : [s.head]), ...before, ...content, ...after]);
  }

  private draw(m: Month): void {
    const days = new Map<string, HTMLElement[]>();
    for (const g of m.groups) {
      const key = JSON.stringify([g.date, getNote(g.date)?.updatedAt, g.entries.map((b) => b.index)]);
      days.set(key, m.days.get(key) ?? this.drawDay(m.part, g));
    }
    m.days = days;
    m.drawn = true;
    m.el.style.height = "";
    this.near.unobserve(m.el);
    reconcile(m.el, [...days.values()].flat());
  }

  private drawDay(part: string, day: DateGroup): HTMLElement[] {
    let note = this.parsed.get(day.date);
    if (!note) this.parsed.set(day.date, (note = parseNote(getNote(day.date)?.text ?? "", day.date)));
    const els = this.options.drawDay(part, day, note);
    els.forEach((el, i) => (el.dataset.key = `${part}|${day.date}|${i}`));
    return els;
  }

  // ---------- moving around ----------

  private get top(): number {
    return document.querySelector(".toolbar")!.getBoundingClientRect().bottom;
  }

  /** Scroll to a section. All others stay where they are. */
  goTo(key: string): void {
    this.wanted = isIndexed() ? null : key;
    if (!this.el.isConnected) return;
    this.options.prepare?.(key);
    const s = this.sections.get(key);
    if (!s) return;
    // Draw what will be on screen first, so nothing moves on arrival.
    let ahead = 0;
    for (const t of this.order.slice(this.order.indexOf(key))) {
      for (const m of this.sections.get(t)!.months.values()) {
        if (ahead > innerHeight * 2) break;
        if (!m.drawn) this.draw(m);
        ahead += m.el.offsetHeight;
      }
    }
    this.parsed.clear();
    this.setActive(key);
    this.chosen = true;
    this.settleLater();
    const smooth = !this.lazy && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    s.el.scrollIntoView({ block: "start", behavior: smooth ? "smooth" : "instant" });
  }

  get activeKey(): string | null {
    return this.active;
  }

  /** Go to the section `by` places further, or to the first or last one. */
  step(by: number): void {
    const at = this.active === null ? 0 : this.order.indexOf(this.active);
    const key = this.order[Math.min(this.order.length - 1, Math.max(0, at + by))];
    if (key !== undefined) this.goTo(key);
  }

  get isNavigable(): boolean {
    return this.nav.isConnected;
  }

  focusNav(): void {
    if (this.active !== null) this.sections.get(this.active)?.link.focus();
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

  /** Make the section being read the active one: the last that starts above the reading line. */
  follow(): void {
    if (!this.order.length || !this.el.isConnected) return;
    this.chosen = false;
    // The line is just below the toolbar, and moves down over the last screenful, so that
    // short sections at the end, which can't reach the top, get their turn too.
    const max = document.documentElement.scrollHeight - innerHeight;
    const span = Math.min(innerHeight, max);
    const progress = span > 0 ? Math.max(0, 1 - (max - scrollY) / span) : 0;
    const { top } = this;
    const line = top + 40 + progress * (innerHeight - top - 40);
    let current = this.order[0];
    for (const key of this.order) {
      if (this.sections.get(key)!.el.getBoundingClientRect().top > line) break;
      current = key;
    }
    this.setActive(current);
    this.remember();
  }

  private setActive(key: string | null): void {
    if (key === this.active) return;
    const mark = (k: string | null, on: boolean) => {
      const s = k === null ? undefined : this.sections.get(k);
      for (const link of s ? [s.link, s.sheetLink] : []) {
        if (on) link.setAttribute("aria-current", "location");
        else link.removeAttribute("aria-current");
      }
      return s;
    };
    mark(this.active, false);
    this.active = key;
    const s = mark(key, true);
    if (!s) return;
    this.jumpLabel.textContent = s.label;
    this.jump.setAttribute("aria-label", `${this.options.jumpTitle}, now at ${s.label}`);
    // Bring the item into the list's view, without touching the page.
    const nav = this.nav.getBoundingClientRect();
    const item = s.link.getBoundingClientRect();
    if (item.top < nav.top) this.nav.scrollTop -= nav.top - item.top + 8;
    else if (item.bottom > nav.bottom) this.nav.scrollTop += item.bottom - nav.bottom + 8;
  }

  openSheet(): void {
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
    if (Math.abs(moved) < 1) return;
    if (this.chosen) this.settleLater(); // this scrolling isn't the reader's
    window.scrollBy({ top: moved, behavior: "instant" });
  }

  private keepPlace(change: () => void): void {
    if (!this.el.isConnected) return change();
    this.remember();
    change();
    this.restorePlace();
  }
}
