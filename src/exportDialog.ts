import type { NoteBlock } from "./blocks";
import { addDays, shortDate } from "./dates";
import { button, h } from "./dom";
import { buildExport, excerpt, formatSize, type ExportNote } from "./export";
import { findBlocks, getNote, noteDates, topics } from "./notes";
import { copyWithFeedback } from "./noteView";
import { inRange, NO_FILTER } from "./search";

const RANGES: [string, string][] = [
  ["1", "Today"],
  ["7", "Last 7 days"],
  ["30", "Last 30 days"],
  ["90", "Last 90 days"],
  ["all", "All time"],
  ["custom", "Custom range"],
];
const LIST_PAGE = 100;

export const lastDays = (today: string, n: number) => ({ from: addDays(today, 1 - n), to: today });

export const wholeNotes = (dates: string[]): ExportNote[] =>
  dates.map((date) => ({ date, markdown: getNote(date)?.text ?? "" }));

/** Only the given blocks (with their parents), grouped back into days. */
function pickedBlocks(blocks: NoteBlock[]): ExportNote[] {
  const byDate = new Map<string, Set<number>>();
  for (const b of blocks) byDate.set(b.date, (byDate.get(b.date) ?? new Set()).add(b.index));
  return [...byDate].map(([date, picked]) => ({ date, markdown: excerpt(getNote(date)?.text ?? "", date, picked) }));
}

export class ExportDialog {
  readonly el: HTMLDialogElement;
  private range = h("select", {}, ...RANGES.map(([value, label]) => h("option", { value }, label)));
  private from = h("input", { type: "date" });
  private to = h("input", { type: "date" });
  private custom: HTMLElement;
  private filter = h("select", {},
    h("option", { value: "all" }, "All notes"),
    h("option", { value: "tags" }, "Selected tags"),
    h("option", { value: "days" }, "Selected days"),
    h("option", { value: "results" }, "Current search results"));
  private order = h("select", {}, h("option", { value: "new" }, "Newest first"), h("option", { value: "old" }, "Oldest first"));
  private choices = h("div", { className: "choices" });
  private summary = h("p", { className: "summary", attrs: { role: "status" } });
  private copyBtn: HTMLButtonElement;
  private downloadBtn: HTMLButtonElement;
  private tags = new Set<string>();
  private days = new Set<string>();
  private listed = LIST_PAGE;

  constructor(private today: () => string, private searchResults: () => NoteBlock[]) {
    const label = (text: string, control: HTMLElement) => h("label", {}, text, control);
    this.range.value = "30";
    this.custom = h("div", { className: "row" }, label("From", this.from), label("To", this.to));
    this.copyBtn = button("Copy as Markdown", () => void copyWithFeedback(this.copyBtn, this.build().markdown), "primary");
    this.downloadBtn = button("Download .md", () => this.download());
    this.el = h("dialog", { className: "export", attrs: { "aria-label": "Export notes" } },
      h("div", { className: "row" }, h("h2", {}, "Export notes"), h("span", { className: "spacer" }), button("Close", () => this.el.close())),
      h("div", { className: "row fields" }, label("Period", this.range), label("Include", this.filter), label("Order", this.order)),
      this.custom,
      this.choices,
      this.summary,
      h("div", { className: "row" }, this.copyBtn, this.downloadBtn),
    );
    this.el.addEventListener("click", (e) => {
      if (e.target === this.el) this.el.close();
    });
    for (const c of [this.range, this.from, this.to, this.filter]) {
      c.addEventListener("change", () => {
        this.listed = LIST_PAGE;
        this.renderChoices();
        this.update();
      });
    }
    this.order.addEventListener("change", () => this.update());
  }

  show(filter?: "results"): void {
    if (filter) {
      this.filter.value = filter;
      this.range.value = "all"; // the search has its own date filter
    }
    this.renderChoices();
    this.update();
    this.el.showModal();
  }

  private period(): { from: string; to: string } {
    const r = this.range.value;
    if (r === "all") return { from: "", to: "" };
    if (r === "custom") return { from: this.from.value, to: this.to.value };
    return lastDays(this.today(), Number(r));
  }

  private datesInPeriod(): string[] {
    const { from, to } = this.period();
    return noteDates().filter((d) => inRange(d, from, to));
  }

  private build() {
    const { from, to } = this.period();
    const f = this.filter.value;
    const notes =
      f === "tags" ? (this.tags.size ? pickedBlocks(findBlocks({ ...NO_FILTER, tags: [...this.tags], from, to })) : [])
      : f === "results" ? pickedBlocks(this.searchResults().filter((b) => inRange(b.date, from, to)))
      : wholeNotes(this.datesInPeriod().filter((d) => f !== "days" || this.days.has(d)));
    return buildExport(notes, { from, to, newestFirst: this.order.value === "new" });
  }

  private update(): void {
    const { markdown, count } = this.build();
    this.summary.textContent = count
      ? `${count} ${count === 1 ? "note" : "notes"}, about ${formatSize(markdown)}`
      : "Nothing selected";
    this.copyBtn.disabled = this.downloadBtn.disabled = count === 0;
  }

  private renderChoices(): void {
    this.custom.hidden = this.range.value !== "custom";
    const check = (set: Set<string>, value: string, ...label: (string | Node)[]) =>
      h("label", {}, h("input", {
        type: "checkbox",
        checked: set.has(value),
        onchange: (e) => {
          if ((e.target as HTMLInputElement).checked) set.add(value);
          else set.delete(value);
          this.update();
        },
      }), ...label);

    if (this.filter.value === "tags") {
      this.choices.replaceChildren(...topics().map(([tag, blocks]) => check(this.tags, tag, `#${tag} `, h("small", {}, String(blocks.length)))));
      if (!this.choices.childElementCount) this.choices.append("No tags yet.");
    } else if (this.filter.value === "days") {
      const dates = this.datesInPeriod();
      this.choices.replaceChildren(
        h("div", { className: "row" },
          button("Select all", () => { dates.forEach((d) => this.days.add(d)); this.renderChoices(); this.update(); }, "link"),
          button("Select none", () => { this.days.clear(); this.renderChoices(); this.update(); }, "link")),
        ...dates.slice(0, this.listed).map((d) =>
          check(this.days, d, h("span", { className: "day" }, shortDate(d, this.today())), h("span", { className: "snippet" }, (getNote(d)?.text ?? "").trim().slice(0, 80)))),
        dates.length > this.listed
          ? button(`Show more (${dates.length - this.listed} left)`, () => { this.listed += LIST_PAGE; this.renderChoices(); }, "link")
          : "",
      );
    } else {
      this.choices.replaceChildren();
    }
    this.choices.hidden = !this.choices.hasChildNodes();
  }

  private download(): void {
    const url = URL.createObjectURL(new Blob([this.build().markdown], { type: "text/markdown" }));
    h("a", { href: url, download: `notes-${this.today()}.md` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
