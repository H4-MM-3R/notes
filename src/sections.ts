// How Topics and Todos arrange entries under their tags. Presentation only: tags, notes and
// tasks stay what they are, and tags are always identified by their stored form.
import { enclosing, type NoteBlock, type Range, type TagRange } from "./blocks";

/** "blogs-read" -> "Blogs read" */
export function tagLabel(tag: string): string {
  const [first = "", ...rest] = tag.replace(/^#/, "").replace(/[-_]+/g, " ").trim();
  return first ? first.toLocaleUpperCase() + rest.join("") : tag;
}

/** Labels for tags shown together. Where two tags read the same, both also name their tag. */
export function tagLabels(tags: string[]): Map<string, string> {
  const uses = new Map<string, number>();
  for (const tag of tags) uses.set(tagLabel(tag), (uses.get(tagLabel(tag)) ?? 0) + 1);
  return new Map(tags.map((tag) => [tag, uses.get(tagLabel(tag))! > 1 ? `${tagLabel(tag)} (${tag})` : tagLabel(tag)]));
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

/** An entry, or the text of a heading or parent that isn't listed there itself but gives context. */
export interface EntryNode {
  block?: NoteBlock;
  context?: string;
  /** Set if the context is a heading. */
  level?: number;
  children: EntryNode[];
}

/**
 * Nest entries of one note as they are nested there, below their headings. `all` are the note's
 * blocks. Headings and the direct parent of an entry that aren't listed are named once above
 * their children, never repeated for each.
 */
export function nestEntries(entries: NoteBlock[], all: NoteBlock[]): EntryNode[] {
  const byIndex = new Map(all.map((b) => [b.index, b]));
  const around = (b: NoteBlock) => enclosing(b, (i) => byIndex.get(i));
  const nodes = new Map<number, EntryNode>(entries.map((b) => [b.index, { block: b, children: [] }]));
  const contexts = new Map<number, EntryNode>();
  const top: EntryNode[] = [];
  for (const b of entries) {
    const unlisted: NoteBlock[] = [];
    let ancestor = around(b);
    for (; ancestor && !nodes.has(ancestor.index); ancestor = around(ancestor)) {
      if (ancestor.level !== null || ancestor.index === b.parent) unlisted.unshift(ancestor);
    }
    let siblings = ancestor ? nodes.get(ancestor.index)!.children : top;
    for (const { index, text, level } of unlisted) {
      let context = contexts.get(index);
      if (!context) {
        // Its tags don't help to recognise it.
        const label = text.split("\n")[0].replace(/(?:\s+#[\p{L}\p{N}_-]+)+\s*$/u, "").trim();
        if (!label) continue;
        contexts.set(index, (context = { context: label, level: level ?? undefined, children: [] }));
        siblings.push(context);
      }
      siblings = context.children;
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

/** Section keys that aren't tags; "~" can't be part of one. */
export const UNTAGGED = "~untagged";
export const COMPLETED = "~completed";

/**
 * The tags a task is listed under. Without any of its own, it goes where the item it is nested
 * in goes, so that steps stay with their task. This is about where to show it, not a tag.
 */
export function listTags(task: NoteBlock, all: NoteBlock[]): string[] {
  let b: NoteBlock | undefined = task;
  while (b && !b.tags.length && b.parent !== null) {
    const { parent }: NoteBlock = b;
    b = all.find((p) => p.index === parent);
  }
  return b?.tags ?? [];
}

export interface TaskList {
  /** A tag or UNTAGGED. */
  key: string;
  tasks: NoteBlock[];
}

/**
 * Open tasks under each of their tags, and completed ones once, under the first of theirs. The
 * untagged come first, then the lists in `tagOrder`. Tasks keep the order they come in.
 */
export function groupTasks(tasks: NoteBlock[], blocksOf: (date: string) => NoteBlock[], tagOrder: string[]): { open: TaskList[]; done: TaskList[] } {
  const place = new Map([UNTAGGED, ...tagOrder].map((key, i) => [key, i]));
  const inOrder = (a: string, b: string) => place.get(a)! - place.get(b)!;
  const open = new Map<string, NoteBlock[]>();
  const done = new Map<string, NoteBlock[]>();
  for (const task of tasks) {
    const tags = listTags(task, blocksOf(task.date));
    const keys = tags.length ? [...tags].sort(inOrder) : [UNTAGGED];
    for (const key of task.checked ? keys.slice(0, 1) : keys) {
      const into = task.checked ? done : open;
      const list = into.get(key);
      if (list) list.push(task);
      else into.set(key, [task]);
    }
  }
  const lists = (map: Map<string, NoteBlock[]>) => [...map].map(([key, list]) => ({ key, tasks: list })).sort((a, b) => inOrder(a.key, b.key));
  return { open: lists(open), done: lists(done) };
}

/** `shown` with the lists of `now` that are new, each below all that come before it there. */
export function mergeOrder(shown: string[], now: string[]): string[] {
  const merged = [...shown];
  now.forEach((key, i) => {
    if (merged.includes(key)) return;
    merged.splice(Math.max(-1, ...now.slice(0, i).map((k) => merged.indexOf(k))) + 1, 0, key);
  });
  return merged;
}
