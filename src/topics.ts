// The Topics view: everything with a tag, topic after topic, grouped by day.
import type { NoteBlock } from "./blocks";
import { fullDate, shortDate } from "./dates";
import { button, h } from "./dom";
import { entryItem } from "./entries";
import { blocksOf, isIndexed, topics } from "./notes";
import { SectionPage } from "./sectionPage";
import { nestEntries, tagLabels } from "./sections";

export class TopicsView {
  readonly page: SectionPage;

  constructor(today: () => string, openDate: (date: string) => void, open: (block: NoteBlock) => void) {
    this.page = new SectionPage({
      name: "topics",
      listTitle: "Topics",
      jumpTitle: "Jump to topic",
      holder: "div",
      drawDay(tag, { date, entries }, note) {
        const go = button(shortDate(date, today()), () => openDate(date), "source");
        go.setAttribute("aria-label", `${fullDate(date)}, open this day`);
        return [h("div", { className: "topic-day" }, go,
          h("ul", {}, ...nestEntries(entries, blocksOf(date)).map((n) => entryItem(n, note, { tag, open }))))];
      },
    });
    this.page.el.addEventListener("click", (e) => {
      const tag = (e.target as Element).closest<HTMLAnchorElement>("a.tag");
      if (!tag || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault(); // already on the page it leads to
      this.page.goTo(decodeURIComponent(tag.hash.split("/")[1]));
    });
  }

  render(): void {
    const all = topics();
    const labels = tagLabels(all.map(([tag]) => tag));
    const nothing = isIndexed()
      ? h("p", {}, "No topics yet.", h("br"), h("span", { className: "hint" }, "Add a hashtag to a daily note to organize it by topic."))
      : h("p", { className: "hint" }, "Reading your notes…");
    // One topic needs no way to get around.
    this.page.render(all.map(([tag, entries]) => ({ key: tag, label: labels.get(tag)!, parts: [{ key: tag, entries }] })), all.length > 1, all.length ? [] : [nothing]);
  }
}
