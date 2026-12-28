// What of a note may leave through /context. Uses the app's own markdown parser, so "#private"
// means what any other tag means: a tagged block with everything nested in it, or everything
// below a line of its own up to the next such line or rule, headings included. Whenever that is in doubt, the text stays private.
import { isAuxiliary, isEmptyMarkdown, parseNote, type NoteBlock } from "../../src/blocks.js";

export const PRIVATE_TAG = "private";

export interface Shareable {
  /** Original source without the private parts, "" if nothing is left. */
  markdown: string;
  /** Tags of the remaining content, sorted. */
  tags: string[];
  /** Number of content blocks. */
  blocks: number;
}

const NOTHING: Shareable = { markdown: "", tags: [], blocks: 0 };
const LITERAL = /#private(?![\p{L}\p{N}_-])/iu;

const isPrivate = (b: NoteBlock): boolean => b.tags.includes(PRIVATE_TAG);
export const isContent = (b: NoteBlock): boolean => !isAuxiliary(b) && b.haystack.trim() !== "";

/** A fence that is opened and closed says "this is code" beyond doubt. */
function isClosedFence(source: string): boolean {
  const lines = source.trimEnd().split("\n");
  const open = /^[\s>]*(?:(?:[-*+]|\d+[.)])\s+)*(`{3,}|~{3,})/.exec(lines[0])?.[1];
  const close = lines.length > 1 ? /^[\s>]*(`{3,}|~{3,})\s*$/.exec(lines.at(-1)!)?.[1] : undefined;
  return !!open && !!close && close[0] === open[0] && close.length >= open.length;
}

/**
 * "#private" where the parser sees no tag but the writer may have meant one: in HTML, in text
 * that is only code because it is indented, or behind a code fence that was never closed.
 */
const isDoubtful = (md: string, b: NoteBlock): boolean => {
  if (b.type !== "other" && b.type !== "code") return false;
  const source = md.slice(b.startOffset, b.endOffset);
  return LITERAL.test(source) && !(b.type === "code" && isClosedFence(source));
};

/** A heading that says so itself. One below a "#private" line is private only as far as that line reaches. */
const isPrivateHeading = (b: NoteBlock): boolean => b.level !== null && b.inlineTags.includes(PRIVATE_TAG);

function hiddenBlocks(blocks: NoteBlock[]): Set<number> {
  const hidden = new Set<number>();
  for (const b of blocks) {
    if (!isPrivate(b)) continue;
    hidden.add(b.index);
    // A private heading inside a list item or quote: hide all of that.
    if (isPrivateHeading(b) && b.parent !== null) hidden.add(b.parent);
  }
  let level = 0; // of the private heading we are below, 0 if none
  for (const b of blocks) {
    if (b.parent !== null) {
      if (hidden.has(b.parent)) hidden.add(b.index);
      continue;
    }
    if (b.level !== null) {
      if (level && b.level <= level) level = 0;
      if (!level && isPrivateHeading(b)) level = b.level;
    }
    if (level) hidden.add(b.index);
  }
  return hidden;
}

/**
 * The source without the lines of the hidden blocks, each replaced by `filler`. Where a hidden
 * tag line labels text that stays, "---" takes its place: the text must not end up with the tags
 * of the line before instead.
 */
function cut(md: string, blocks: NoteBlock[], hidden: Set<number>, filler: string): string {
  let out = "";
  let at = 0;
  for (const b of blocks) {
    if (!hidden.has(b.index) || b.startOffset < at) continue;
    let end = b.endOffset;
    for (let i = b.index + 1; i < blocks.length && isInside(blocks, i, b.index); i++) end = Math.max(end, blocks[i].endOffset);
    out += md.slice(at, b.startOffset);
    if (b.tagOnly && out.trim() && blocks.some((v) => v.section === b.index && !hidden.has(v.index))) out += `${out.endsWith("\n\n") ? "" : "\n"}---\n\n`;
    else out += filler;
    at = Math.min(end + 1, md.length); // and its line break
    // The blank lines around the text are one separation now.
    if (!out || out.endsWith("\n\n")) while (/^[ \t]*\n/.test(md.slice(at, at + 200))) at = md.indexOf("\n", at) + 1;
  }
  return out + md.slice(at);
}

function isInside(blocks: NoteBlock[], i: number, ancestor: number): boolean {
  for (let p = blocks[i].parent; p !== null; p = blocks[p].parent) if (p === ancestor) return true;
  return false;
}

/** Read the result again: every block has to be one that was visible before, unchanged. */
function isSafe(result: string, visible: NoteBlock[]): boolean {
  const left = new Map<string, number>();
  for (const b of visible) left.set(b.haystack, (left.get(b.haystack) ?? 0) + 1);
  return parseNote(result).blocks.every((b) => {
    if (isPrivate(b) || isDoubtful(result, b)) return false;
    if (b.haystack.trim() === "") return true;
    const n = left.get(b.haystack) ?? 0;
    left.set(b.haystack, n - 1);
    return n > 0;
  });
}

export function shareable(source: string): Shareable {
  const md = source.replace(/\r\n?/g, "\n");
  const { blocks } = parseNote(md);
  if (blocks.some((b) => isDoubtful(md, b))) return NOTHING;

  const hidden = hiddenBlocks(blocks);
  let result: string | undefined = md;
  if (hidden.size) {
    const visible = blocks.filter((b) => !hidden.has(b.index));
    // A blank line in place of the text keeps its neighbours from running together.
    result = ["", "\n"].map((filler) => cut(md, blocks, hidden, filler)).find((r) => isSafe(r, visible));
  }
  if (result === undefined || isEmptyMarkdown(result)) return NOTHING;

  const markdown = result.replace(/^(?:[ \t]*\n)+/, "").trimEnd();
  const content = parseNote(markdown).blocks.filter(isContent);
  return { markdown, tags: [...new Set(content.flatMap((b) => b.tags))].sort(), blocks: content.length };
}
