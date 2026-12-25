// Adding markdown to the end of a note without changing what either side means.
import { parseNote } from "../blocks";
import { stripBlankEdges } from "../export";

const contentTokens = (md: string) => parseNote(md).tokens.filter((t) => t.type !== "space");

/** An unclosed code fence would swallow everything after it. */
function closeFence(md: string): string {
  const last = contentTokens(md).at(-1);
  const fence = last?.type === "code" ? /^ {0,3}(`{3,}|~{3,})/.exec(last.raw)?.[1] : undefined;
  if (!fence) return md;
  const closed = new RegExp(`\\n {0,3}${fence[0]}{${fence.length},}[ \\t]*$`).test(last!.raw.trimEnd());
  return closed ? md : `${md}\n${fence}`;
}

export function appendMarkdown(existing: string, addition: string): string {
  const added = stripBlankEdges(addition);
  if (!existing.trim()) return added;
  const kept = closeFence(existing.trimEnd());
  const before = parseNote(kept);
  const after = parseNote(added);
  const last = contentTokens(kept).at(-1);
  const first = contentTokens(added)[0];

  // Text under a tag line has that tag. A heading or another tag line ends it, else "---" does.
  const startsSection = first?.type === "heading" || first?.type === "hr" || after.blocks[0]?.tagOnly;
  const wouldInherit = before.endSection !== null && !startsSection;
  // Two lists in a row are one list, and indented text after a list belongs to its last item.
  const wouldJoin = last?.type === "list" && (first?.type === "list" || /^[ \t]/.test(added));
  return `${kept}\n\n${wouldInherit || wouldJoin ? "---\n\n" : ""}${added}`;
}

/** "#Read later, web-dev" -> ["read", "later", "web-dev"], or null if something can't be a tag. */
export function parseTags(input: string): string[] | null {
  const tags = input.split(/[\s,]+/).map((t) => t.replace(/^#/, "").toLowerCase()).filter(Boolean);
  return tags.every((t) => /^[\p{L}\p{N}_-]*[\p{L}\p{N}][\p{L}\p{N}_-]*$/u.test(t)) ? [...new Set(tags)] : null;
}

/** One paragraph or heading takes tags at its end; anything longer needs lines of their own. */
export function tagsGoInline(markdown: string): boolean {
  const tokens = contentTokens(markdown);
  return tokens.length === 1 && (tokens[0].type === "paragraph" || tokens[0].type === "heading") && !parseNote(markdown).blocks[0].tagOnly;
}

/**
 * Tag all of `markdown`: at the end of a single paragraph, otherwise with a tag line at the
 * start and after each heading, because headings end a tag's section. Text that already has
 * its own tag line keeps just that. Code is never touched.
 */
export function withTags(markdown: string, tags: string[]): string {
  const { blocks } = parseNote(markdown);
  const content = blocks.filter((b) => !b.tagOnly && b.type !== "heading");
  const missing = tags.filter((t) => !(content.length ? content : blocks).every((b) => b.tags.includes(t)));
  if (!missing.length) return markdown;
  const line = missing.map((t) => `#${t}`).join(" ");
  if (tagsGoInline(markdown)) return `${markdown.trimEnd()} ${line}`;

  const top = blocks.filter((b) => b.parent === null);
  let out = markdown;
  for (let i = top.length - 1; i >= 0; i--) {
    const next = top[i + 1];
    if (top[i].type !== "heading" || !next || next.type === "heading" || next.tagOnly) continue;
    const rest = out.slice(top[i].endOffset).replace(/^[\r\n]+/, "");
    out = `${out.slice(0, top[i].endOffset)}\n\n${line}\n\n${rest}`;
  }
  return top[0]?.type === "heading" || top[0]?.tagOnly ? out : `${line}\n\n${out}`;
}
