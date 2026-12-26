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

/** An entry with its children, as a list item. */
export function entryItem({ block, context, children }: EntryNode, note: ParsedNote, o: EntryOptions): HTMLElement {
  const nested = children.length ? h("ul", {}, ...children.map((c) => entryItem(c, note, o))) : null;
  if (!block) return h("li", {}, h("div", { className: "context" }, context!), nested);
  const source = button("↗", () => o.open(block), "to-source");
  source.title = `Open in its note, ${fullDate(block.date)}`;
  source.setAttribute("aria-label", `Open in its note, ${fullDate(block.date)}: ${block.text.trim().slice(0, 60)}`);
  const text = renderBlock(note, block, [], o.tag);
  for (const tag of o.moreTags?.(block) ?? []) text.append(" ", tagLink(tag, `#${tag}`));
  return h("li", {},
    h("div", { className: `list-entry is-${block.type}${block.checked ? " done" : ""}` },
      block.checked !== null && taskBox(block, note.blocks, o.onTask), text, source),
    nested);
}
