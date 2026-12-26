// The timeline: which days are on screen, in which month, in which order.
import type { NoteBlock } from "./blocks";
import { dateLabel, monthOf, todayKey } from "./dates";
import { button, h, reconcile } from "./dom";
import { groupByMonth, type Month } from "./grouping";
import { getNote, hasNote, noteDates } from "./notes";
import { NoteView, type NoteViewHost } from "./noteView";
import { periodChoices, readPeriod, stepPeriod, type Period } from "./period";
import { inRange } from "./search";
import { getConflicts, type Conflict } from "./storage";

const OPEN_KEY = "notes-open-groups";
/** Filtered days shown opened at once; a longer range starts with only its first month open. */
const OPEN_AT_ONCE = 100;

interface MonthElement {
  el: HTMLElement;
  toggle: HTMLButtonElement;
  count: HTMLElement;
  body: HTMLElement;
}

interface TimelineHooks {
  onStatus: NoteViewHost["onStatus"];
  onSaved: NoteViewHost["onSaved"];
  /** The user picked another period, see period.ts. */
  onFilter(filter: string): void;
}

/** The date filter: a menu, and arrows or date fields when the period has them. */
class PeriodBar {
  readonly el: HTMLElement;
  private select = h("select", { className: "period-select", attrs: { "aria-label": "Period" } });
  private previous = button("‹", () => this.step(-1));
  private next = button("›", () => this.step(1));
  private title = h("h2", { attrs: { "aria-live": "polite" } });
  private steps = h("div", { className: "steps" }, this.previous, this.title, this.next);
  private from = h("input", { type: "date", attrs: { "aria-label": "From" } });
  private to = h("input", { type: "date", attrs: { "aria-label": "To" } });
  private custom = h("div", { className: "steps" }, this.from, "–", this.to);
  private error = h("p", { className: "hint", attrs: { role: "alert" } });
  private period: Period | null = null;
  private today = "";

  constructor(private pick: (filter: string) => void) {
    this.el = h("div", { className: "period" }, this.steps, this.custom, h("span", { className: "spacer" }), this.select, this.error);
    this.select.addEventListener("change", () => pick(this.select.value));
    for (const input of [this.from, this.to]) {
      input.addEventListener("change", () => pick(`custom:${this.from.value}:${this.to.value}`));
    }
  }

  private step(n: number): void {
    if (this.period?.unit) this.pick(stepPeriod(this.period, n, this.today));
  }

  update(filter: string, period: Period | null, today: string): void {
    this.period = period;
    this.today = today;
    const choices = periodChoices(today).map(([value, label]): [string, string] =>
      value.startsWith("custom:") && filter.startsWith("custom:") ? [filter, label] : [value, label]);
    // Stepped to a week or month that isn't in the menu.
    if (!choices.some(([value]) => value === filter)) choices.push([filter, period?.unit === "week" ? "Other week" : "Other month"]);
    this.select.replaceChildren(...choices.map(([value, label]) => h("option", { value }, label)));
    this.select.value = filter;

    this.el.classList.toggle("bare", !period || filter === "last-30"); // only the menu
    this.steps.hidden = !period?.unit;
    this.title.textContent = period?.title ?? "";
    this.previous.setAttribute("aria-label", `Previous ${period?.unit}`);
    this.next.setAttribute("aria-label", `Next ${period?.unit}`);
    this.custom.hidden = !filter.startsWith("custom:");
    if (!this.custom.hidden) {
      this.from.value = period!.from;
      this.to.value = period!.to;
    }
    const reversed = !!period?.from && !!period.to && period.from > period.to;
    this.error.textContent = reversed ? "The first date is after the last one." : "";
    this.error.hidden = !reversed;
  }
}

export class Timeline {
  today = todayKey();
  readonly el = h("div", { className: "timeline" });
  private filter = "";
  private views = new Map<string, NoteView>();
  private months = new Map<string, MonthElement>();
  private notice = h("p", { className: "notice", hidden: true });
  private hint = h("p", { className: "hint" }, "No notes in this period.");
  private bar: PeriodBar;
  private open: Record<string, boolean> = {};
  private host: NoteViewHost;

  constructor(hooks: TimelineHooks) {
    this.bar = new PeriodBar(hooks.onFilter);
    try {
      this.open = JSON.parse(sessionStorage.getItem(OPEN_KEY) ?? "{}");
    } catch {
      /* unavailable */
    }
    this.host = {
      onStatus: hooks.onStatus,
      onSaved: hooks.onSaved,
      onEditing: (view) => {
        // One note at a time. Today's empty line isn't in the way.
        for (const v of [...this.views.values()]) if (v !== view && v.editing && !(v.isToday && !hasNote(v.date))) v.close();
      },
      onClosed: () => this.layout(),
      onConflictHandled: () => this.layout(),
    };
  }

  private view(date: string): NoteView {
    let v = this.views.get(date);
    if (!v) this.views.set(date, (v = new NoteView(date, this.today, this.host)));
    return v;
  }

  private get period(): Period | null {
    return readPeriod(this.filter, this.today);
  }

  setFilter(filter: string): void {
    this.filter = this.valid(filter);
    this.layout();
  }
  private valid = (filter: string): string => (readPeriod(filter, this.today) ? filter : "");

  /** Whether the current filter lets this day through. */
  includes(date: string): boolean {
    const p = this.period;
    return !p || inRange(date, p.from, p.to);
  }

  // ---------- layout ----------

  /** Bring the page in line with the notes. Cheap when little changed; never moves an open editor needlessly. */
  layout(): void {
    const focused = [...this.views.values()].find((v) => v.editing && v.el.contains(document.activeElement));
    const conflicts = getConflicts();
    // Days with content and today, plus days that are open or have something to resolve.
    const dates = [...new Set([
      this.today,
      ...noteDates(),
      ...conflicts.map((c) => c.date),
      ...[...this.views.values()].filter((v) => v.editing).map((v) => v.date),
    ])].filter((d) => this.includes(d)).sort().reverse();

    const period = this.period;
    this.updateNotice(conflicts);
    this.bar.update(this.filter, period, this.today);

    const shown = new Set<string>();
    const show = (date: string) => {
      shown.add(date);
      const v = this.view(date);
      if (v.isToday && !v.editing && !hasNote(date)) v.edit();
      return v.el;
    };
    const months = groupByMonth(dates);
    // One month is already named by the filter.
    const content = period && months.length < 2 ? dates.map(show) : months.map((m) => this.renderMonth(m, show));
    reconcile(this.el, [this.notice, this.bar.el, ...content, ...(content.length ? [] : [this.hint])]);

    for (const [date, view] of [...this.views]) {
      if (shown.has(date)) view.setConflicts(conflicts.filter((c) => c.date === date));
      else if (view.release()) this.views.delete(date); // off screen; kept only if unsaved
    }
    if (focused && focused.el.isConnected && !focused.el.contains(document.activeElement)) focused.refocus();
  }

  /** Filtered months fold separately from the ones in the whole timeline. */
  private monthKey = (month: string): string => (this.filter ? `${this.filter}|${month}` : month);

  private isOpen(month: Month): boolean {
    const chosen = this.open[this.monthKey(month.key)];
    if (chosen !== undefined) return chosen;
    if (!this.filter) return month.key === monthOf(this.today);
    const inPeriod = noteDates().filter((d) => this.includes(d));
    return inPeriod.length <= OPEN_AT_ONCE || month.dates.includes(inPeriod[0]);
  }

  private setOpen(month: string, open: boolean): void {
    this.open[this.monthKey(month)] = open;
    try {
      sessionStorage.setItem(OPEN_KEY, JSON.stringify(this.open));
    } catch {
      /* unavailable */
    }
  }

  private renderMonth(month: Month, show: (date: string) => HTMLElement): HTMLElement {
    let m = this.months.get(month.key);
    if (!m) {
      const count = h("span", { className: "count" });
      const body = h("div", { className: "month-notes", id: `month-${month.key}` });
      const toggle = h("button", { type: "button", className: "month-toggle", attrs: { "aria-controls": body.id } },
        h("span", {}, month.title), count);
      const el = h("section", { className: "month", data: { month: month.key } }, h("h2", {}, toggle), body);
      toggle.addEventListener("click", () => {
        this.setOpen(month.key, toggle.getAttribute("aria-expanded") !== "true");
        this.layout();
      });
      this.months.set(month.key, (m = { el, toggle, count, body }));
    }
    const open = this.isOpen(month);
    const count = month.dates.filter(hasNote).length;
    m.count.textContent = open ? "" : `${count} ${count === 1 ? "note" : "notes"}`;
    m.toggle.setAttribute("aria-expanded", String(open));
    m.body.hidden = !open;
    reconcile(m.body, open ? month.dates.map(show) : []);
    return m.el;
  }

  private updateNotice(conflicts: Conflict[]): void {
    const dates = [...new Set(conflicts.map((c) => c.date))];
    this.notice.hidden = !dates.length;
    this.notice.replaceChildren(
      dates.length === 1 ? `${dateLabel(dates[0], this.today)} was edited in two places. ` : `${dates.length} days were edited in two places. `,
      button("Review", () => this.review(dates[0]), "link"),
    );
  }

  private review(date: string): void {
    if (!this.includes(date)) this.filter = "";
    this.goTo(date);
  }

  // ---------- navigation ----------

  private reveal(date: string): NoteView {
    const month = monthOf(date);
    if (!this.isOpen({ key: month, title: "", dates: [date] })) this.setOpen(month, true);
    this.layout();
    return this.view(date);
  }

  /**
   * Scroll to a day and highlight it, or one of its blocks. The filter has to include it.
   * A day without a note opens as an unsaved line to write on.
   */
  goTo(date: string, block?: NoteBlock): void {
    // Not a stored note: it lives only as long as its editor is open. A day with a kept
    // conflict is already in the timeline, so don't cover that with an editor.
    const empty = !hasNote(date) && !getConflicts().some((c) => c.date === date);
    if (empty) this.view(date).edit();
    const view = this.reveal(date);
    if (empty) view.edit("end");
    const target = block ? view.locate(block) : view.el;
    target.scrollIntoView({ block: target === view.el ? "start" : "center" });
    target.classList.remove("flash");
    void target.offsetWidth; // restart the animation
    target.classList.add("flash");
    // Counted from the next paint, which can take a while with years of notes open.
    requestAnimationFrame(() => setTimeout(() => target.classList.remove("flash"), 2000));
  }

  /** The day with the focus, else the one at the top of the screen. */
  private get currentNote(): NoteView | undefined {
    const { bottom } = document.querySelector(".toolbar")!.getBoundingClientRect();
    const el = document.activeElement?.closest<HTMLElement>(".note")
      ?? [...this.el.querySelectorAll<HTMLElement>(".note")].find((n) => n.getBoundingClientRect().bottom > bottom + 24);
    return el && this.views.get(el.dataset.date!);
  }

  /** Go to the day shown `by` places below the current one, and focus it. */
  step(by: 1 | -1): void {
    const current = this.currentNote;
    const all = [...this.el.querySelectorAll<HTMLElement>(".note")];
    const next = all[current ? all.indexOf(current.el) + by : 0];
    if (!next) return;
    this.goTo(next.dataset.date!);
    next.focus({ preventScroll: true });
  }

  editCurrent(): void {
    this.currentNote?.edit("end");
  }

  /** Fold or unfold the month being read. */
  toggleMonth(): void {
    const at = document.activeElement?.closest(".month") ?? this.currentNote?.el.closest(".month") ?? this.el.querySelector(".month");
    at?.querySelector<HTMLElement>(".month-toggle")?.click();
  }

  /** The current day as stored, pending edits included. */
  get currentMarkdown(): { date: string; text: string } | null {
    this.flush();
    const date = this.currentNote?.date;
    return date && hasNote(date) ? { date, text: getNote(date)!.text } : null;
  }

  /** Continue today's note. The filter has to include today. */
  writeToday(): void {
    this.reveal(this.today).write();
  }

  /** Put the cursor in today's empty line, if it is on screen. */
  focusEmptyToday(): void {
    const view = this.views.get(this.today);
    if (view?.editing && view.el.isConnected && !hasNote(this.today)) view.write();
  }

  /** Notes changed underneath us (sync, another tab, or our own save). */
  refresh(dates: string[]): void {
    for (const d of dates) this.views.get(d)?.refresh();
    if (this.el.isConnected) this.layout();
  }

  /** Save everything pending. False if something could not be saved. */
  flush(): boolean {
    return [...this.views.values()].map((v) => v.flush()).every(Boolean);
  }

  /** Close the editors when another view takes over. */
  leave(): void {
    for (const [date, v] of [...this.views]) if (v.release()) this.views.delete(date);
  }

  /** The local date moved on (midnight, travel, waking from sleep). */
  checkDay(): boolean {
    const now = todayKey();
    if (now === this.today) return false;
    this.flush();
    const previous = this.views.get(this.today);
    const focused = previous?.el.contains(document.activeElement) ?? false;
    const wasEmpty = !hasNote(this.today);
    this.today = now;
    this.filter = this.valid(this.filter);
    for (const v of this.views.values()) v.setToday(now);
    // Don't interrupt someone typing across midnight; that text stays with the day it began.
    // An empty line has no text to keep, so it moves on to the new day.
    if (previous && (!focused || wasEmpty)) previous.release();
    if (focused && wasEmpty && this.el.isConnected) this.writeToday();
    return true;
  }
}
