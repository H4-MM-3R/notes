// How the Topics view arranges a topic's entries. Presentation only: tags, notes and tasks
// stay what they are, and tags are always identified by their stored form.
import type { NoteBlock, Range, TagRange } from "./blocks";

/** "blogs-read" -> "Blogs read" */
export function topicLabel(tag: string): string {
  const [first = "", ...rest] = tag.replace(/^#/, "").replace(/[-_]+/g, " ").trim();
  return first ? first.toLocaleUpperCase() + rest.join("") : tag;
}

/** Labels for all topics. Where two tags read the same, both also name their tag. */
export function topicLabels(tags: string[]): Map<string, string> {
  const uses = new Map<string, number>();
  for (const tag of tags) uses.set(topicLabel(tag), (uses.get(topicLabel(tag)) ?? 0) + 1);
  return new Map(tags.map((tag) => [tag, uses.get(topicLabel(tag))! > 1 ? `${topicLabel(tag)} (${tag})` : topicLabel(tag)]));
}

export interface DateGroup {
  date: string;
  entries: NoteBlock[];
}

/** Entries come newest note first and in the order they were written; both are kept. */
export function groupByDate(entries: NoteBlock[]): DateGroup[] {
  const groups = new Map<string, DateGroup>();
  for (const b of entries) {
    const group = groups.get(b.date);
    if (group) group.entries.push(b);
    else groups.set(b.date, { date: b.date, entries: [b] });
  }
  return [...groups.values()];
}

/** An entry, or the text of a parent that isn't in the topic itself but gives context. */
export interface TopicNode {
  block?: NoteBlock;
  context?: string;
  children: TopicNode[];
}

/**
 * Nest entries of one note as they are nested there. `all` are the note's blocks. A parent
 * outside the topic is named once above its children, never repeated for each.
 */
export function nestEntries(entries: NoteBlock[], all: NoteBlock[]): TopicNode[] {
  const byIndex = new Map(all.map((b) => [b.index, b]));
  const nodes = new Map<number, TopicNode>(entries.map((b) => [b.index, { block: b, children: [] }]));
  const contexts = new Map<number, TopicNode>();
  const top: TopicNode[] = [];
  for (const b of entries) {
    let ancestor = b.parent;
    while (ancestor !== null && !nodes.has(ancestor)) ancestor = byIndex.get(ancestor)?.parent ?? null;
    let siblings = ancestor === null ? top : nodes.get(ancestor)!.children;
    if (b.parent !== null && b.parent !== ancestor) {
      const text = byIndex.get(b.parent)?.text.split("\n")[0].trim();
      if (text) {
        let context = contexts.get(b.parent);
        if (!context) {
          contexts.set(b.parent, (context = { context: text, children: [] }));
          siblings.push(context);
        }
        siblings = context.children;
      }
    }
    siblings.push(nodes.get(b.index)!);
  }
  return top;
}

/**
 * What to leave out of a block's text so it doesn't repeat the tag it is listed under: the
 * recognised tags, the space before them, and lines that have nothing else.
 */
export function hiddenRanges(text: string, tags: TagRange[], tag: string): Range[] {
  const hidden: Range[] = [];
  let lineStart = 0;
  for (const line of text.split("\n")) {
    const lineEnd = lineStart + line.length;
    const own = tags.filter((t) => t.tag === tag && t.start >= lineStart && t.end <= lineEnd);
    if (own.length) {
      const inLine: Range[] = [];
      let rest = "";
      let at = lineStart;
      for (const t of own) {
        let { start, end } = t;
        while (start > at && /[ \t]/.test(text[start - 1])) start--;
        rest += text.slice(at, start);
        // At the start of a line the space after it goes instead.
        if (!rest.trim()) while (end < lineEnd && /[ \t]/.test(text[end])) end++;
        inLine.push({ start, end });
        at = end;
      }
      rest += text.slice(at, lineEnd);
      if (rest.trim()) hidden.push(...inLine);
      else hidden.push(lineEnd < text.length ? { start: lineStart, end: lineEnd + 1 } : { start: Math.max(0, lineStart - 1), end: lineEnd });
    }
    lineStart = lineEnd + 1;
  }
  let visible = "";
  let at = 0;
  for (const r of hidden) {
    visible += text.slice(at, r.start);
    at = Math.max(at, r.end);
  }
  // An entry that is only its tag would vanish.
  return (visible + text.slice(at)).trim() ? hidden : [];
}
