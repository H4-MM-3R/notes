// How an entry looks in Topics and Todos.
import type { NoteBlock, ParsedNote } from "./blocks";
import { fullDate } from "./dates";
import { button, h } from "./dom";
import { renderBlock, tagLink } from "./render";
import type { EntryNode } from "./sections";
import { taskBox, type TaskReference } from "./tasks";

interface EntryOptions {
  /** The tag it is listed under, which isn't repeated. */
  tag: string;
  open: (block: NoteBlock) => void;
  onTask?: (task: TaskReference, done: boolean) => void;
  /** More tags to name after the text. */
  moreTags?: (block: NoteBlock) => string[];
}

/** The page uses h1 to h3 itself, so headings of a note come below them, as in the timeline. */
const asHeading = (el: HTMLElement, level: number): HTMLElement => {
  el.setAttribute("role", "heading");
  el.setAttribute("aria-level", String(Math.min(6, level + 3)));
  return el;
};

/** An entry with its children, as a list item. */
export function entryItem({ block, context, level, children }: EntryNode, note: ParsedNote, o: EntryOptions): HTMLElement {
  const nested = children.length ? h("ul", {}, ...children.map((c) => entryItem(c, note, o))) : null;
  if (!block) return h("li", {}, level ? asHeading(h("div", { className: "context-heading" }, context!), level) : h("div", { className: "context" }, context!), nested);
  const source = button("↗", () => o.open(block), "to-source");
  source.title = `Open in its note, ${fullDate(block.date)}`;
  source.setAttribute("aria-label", `Open in its note, ${fullDate(block.date)}: ${block.text.trim().slice(0, 60)}`);
  const text = renderBlock(note, block, [], o.tag);
  if (block.level !== null) asHeading(text, block.level);
  for (const tag of o.moreTags?.(block) ?? []) text.append(" ", tagLink(tag, `#${tag}`));
  return h("li", {},
    h("div", { className: `list-entry is-${block.type}${block.checked ? " done" : ""}` },
      block.checked !== null && taskBox(block, note.blocks, o.onTask), text, source),
    nested);
}
