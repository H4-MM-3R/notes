import { addDays, dateKey, fullDate, monthOf, monthTitle, parseKey, weekStart } from "./dates";
import { button, h } from "./dom";
import { hasNote } from "./notes";

/** Month grid in a popover, for jumping to a day. */
export class Calendar {
  readonly el = h("div", { className: "calendar", attrs: { popover: "auto", role: "dialog", "aria-label": "Calendar" } });
  private month: string; // any date key within the visible month
  private selected = "";
  private label = h("span", { attrs: { "aria-live": "polite" } });
  private grid = h("div", { className: "cal-grid" });

  constructor(private today: () => string, private pick: (date: string) => void) {
    this.month = today();
    const step = (text: string, name: string, months: number) => {
      const b = button(text, () => this.step(months));
      b.setAttribute("aria-label", name);
      return b;
    };
    this.el.append(
      h("div", { className: "cal-header" },
        step("«", "Previous year", -12), step("‹", "Previous month", -1), this.label,
        step("›", "Next month", 1), step("»", "Next year", 12)),
      h("div", { className: "cal-weekdays", attrs: { "aria-hidden": "true" } },
        ...["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((d) => h("span", {}, d))),
      this.grid,
      button("Today", () => this.choose(this.today()), "today-btn"),
    );
    this.el.addEventListener("beforetoggle", (e) => {
      if ((e as ToggleEvent).newState === "open") this.render();
    });
  }

  open(): void {
    this.el.showPopover();
    this.grid.querySelector<HTMLElement>(".selected, .today")?.focus();
  }

  step(months: number): void {
    const d = parseKey(this.month);
    this.month = dateKey(new Date(d.getFullYear(), d.getMonth() + months, 1));
    this.render();
  }

  private choose(date: string): void {
    this.selected = date;
    this.month = date;
    this.el.hidePopover();
    this.pick(date);
  }

  refresh(): void {
    if (this.el.matches(":popover-open")) this.render();
  }

  private render(): void {
    const first = `${monthOf(this.month)}-01`;
    this.label.textContent = monthTitle(first);
    const cells: HTMLElement[] = [];
    for (let d = weekStart(first); d < first; d = addDays(d, 1)) cells.push(h("span"));
    for (let d = first; monthOf(d) === monthOf(first); d = addDays(d, 1)) {
      const date = d;
      const b = button(String(Number(d.slice(8))), () => this.choose(date), "cal-day");
      b.dataset.date = d;
      b.classList.toggle("today", d === this.today());
      b.classList.toggle("selected", d === this.selected);
      b.classList.toggle("has-note", hasNote(d));
      b.setAttribute("aria-label", fullDate(d) + (hasNote(d) ? ", has a note" : ""));
      cells.push(b);
    }
    this.grid.replaceChildren(...cells);
  }
}
