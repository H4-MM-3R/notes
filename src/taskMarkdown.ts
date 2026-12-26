// Changing tasks in a note's markdown: exactly one character for a checkbox, one line for a
// new task. Each result is parsed again and refused if anything else came out different.
import { isEmptyMarkdown, parseNote, type NoteBlock } from "./blocks";
import { appendMarkdown } from "./scratchpad/append";

/** Where the character between the brackets is, or null if it can't be located. */
function markerOffset(markdown: string, blocks: NoteBlock[], task: NoteBlock): number | null {
  const line = markdown.slice(task.startOffset).split("\n", 1)[0];
  // "- [ ] - [x] a" has two tasks on one line: ours is the nth.
  const before = blocks.filter((b) => b.index < task.index && b.checked !== null && b.startOffset === task.startOffset).length;
  const lead = /^(?:[\s>]|(?:[-*+]|\d+[.)])(?=\s)|\[[ xX]\](?=\s))*/.exec(line)![0];
  const marker = [...lead.matchAll(/\[[ xX]\]/g)][before];
  return marker ? task.startOffset + marker.index + 1 : null;
}

const shape = (b: NoteBlock) => JSON.stringify([b.type, b.parent, b.haystack, b.tags, b.checked]);

/** The note with one task set to `done`, or null if that can't be done safely. */
export function setTaskMarker(markdown: string, index: number, done: boolean): string | null {
  const { blocks } = parseNote(markdown);
  const task = blocks[index];
  if (!task || task.checked === null) return null;
  if (task.checked === done) return markdown;
  const at = markerOffset(markdown, blocks, task);
  if (at === null) return null;
  const result = markdown.slice(0, at) + (done ? "x" : " ") + markdown.slice(at + 1);
  const after = parseNote(result).blocks;
  const intact = after.length === blocks.length && after.every((b, i) => shape(b) === shape(i === index ? { ...blocks[i], checked: done } : blocks[i]));
  return intact ? result : null;
}

/**
 * The note with an open task added at the end, tagged with `tag`. It joins a list that ends the note, unless the
 * text there is in a tag's section, whose tags would then apply to the new task as well.
 */
export function addTask(markdown: string, text: string, tag: string | null = null): string | null {
  let line = `- [ ] ${text.replace(/^\s*(?:[-*+]\s+)?(?:\[[ xX]?\]\s+)?/, "").replace(/\s+/g, " ").trim()}`;
  if (isEmptyMarkdown(line)) return null;
  if (tag !== null && !parseNote(line).blocks[0].tags.includes(tag)) line += ` #${tag}`;
  const wanted = parseNote(line).blocks;
  if (tag !== null && !wanted[0].tags.includes(tag)) return null; // swallowed, by a code span for example
  if (wanted.length !== 1 || wanted[0].checked !== false || !wanted[0].haystack.trim()) return null;

  const { blocks, tokens, endSection } = parseNote(markdown);
  const inList = endSection === null && tokens.filter((t) => t.type !== "space").at(-1)?.type === "list";
  const candidates = [...(inList ? [`${markdown.trimEnd()}\n${line}`] : []), appendMarkdown(markdown, line)];
  return candidates.find((result) => {
    const after = parseNote(result).blocks;
    const added = after.at(-1)!;
    return after.length === blocks.length + 1 && added.parent === null && shape(added) === shape(wanted[0]) && blocks.every((b, i) => shape(b) === shape(after[i]));
  }) ?? null;
}
