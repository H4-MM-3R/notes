// Derives blocks and tags from a note's markdown. The markdown is the source of truth:
// everything here can be thrown away and rebuilt from it. Search, topics, export and the
// preview renderer all go through parseNote(), so they agree on what a block is.
import { decodeHtmlEntities } from "@tiptap/core";
import { Marked, type Token, type Tokens } from "marked";

export interface NoteBlock {
  /** "<date>:<index>". Positional, so not stable across edits. */
  id: string;
  date: string;
  index: number;
  /** Index of the enclosing list item or quote. */
  parent: number | null;
  /** Index of the closest heading it is below, also from outside the item or quote it is in. */
  heading: number | null;
  /** 1 to 6 for a heading, null for everything else. */
  level: number | null;
  type: "paragraph" | "heading" | "item" | "quote" | "code" | "table" | "definition" | "other";
  /** Rendered plain text of the block itself, without nested blocks. */
  text: string;
  /** For a task ("- [ ] text"): whether it is done. Null for everything else. */
  checked: boolean | null;
  /** Tags written in the block itself. */
  inlineTags: string[];
  /** Tags of the section the block is in, see `section`. */
  inheritedTags: string[];
  /** Both, without duplicates. */
  tags: string[];
  /** Index of the block that declared the inherited tags: a paragraph of only hashtags. */
  section: number | null;
  /** Nothing but hashtags: labels other blocks, but isn't content to retrieve. */
  tagOnly: boolean;
  /** Lowercased text and link targets, for matching. */
  haystack: string;
  /** Whole source lines of the block itself (nested blocks have their own range). */
  startOffset: number;
  endOffset: number;
}

export interface Range {
  start: number;
  end: number;
}
export interface TagRange extends Range {
  tag: string;
}

export interface ParsedNote {
  tokens: Token[];
  blocks: NoteBlock[];
  /** Tag positions in each block's text. */
  tagRanges: TagRange[][];
  /** Block-level token -> index of the block it starts. */
  owner: Map<object, number>;
  /** Token holding inline content -> its block and where its text starts in block.text. */
  leaves: Map<object, { block: number; start: number }>;
  /** The section still open at the end: text added there would get its tags. */
  endSection: number | null;
}

// A private instance: @tiptap/markdown registers its own tokenizers on the global one.
const marked = new Marked();
marked.use({
  extensions: [
    {
      name: "underline", // the editor stores underline as <u>…</u>
      level: "inline",
      start: (src) => src.indexOf("<u>"),
      tokenizer(src) {
        const m = /^<u>([\s\S]+?)<\/u>/.exec(src);
        if (m) return { type: "underline", raw: m[0], text: m[1], tokens: this.lexer.inlineTokens(m[1]) };
      },
    },
  ],
});

const decode = (s: string): string => decodeHtmlEntities(s.replace(/&nbsp;/g, "\u00a0"));

// ---------- inline text ----------

/** Text that sits in the document as-is; adjacent runs are joined so tags can span escapes. */
interface InlineRun {
  text: string;
  /** Per character: "t" can be part of a tag, "e" was backslash-escaped, "x" never in a tag. */
  mask: string;
}

/** Text of a childless inline token, or null when the token has inline children. */
export function inlineRun(t: Token): InlineRun | null {
  const run = (text: string, kind: string) => ({ text, mask: kind.repeat(text.length) });
  switch (t.type) {
    case "text":
      return (t as Tokens.Text).tokens ? null : run(decode((t as Tokens.Text).text), "t");
    case "escape":
      return run((t as Tokens.Escape).text, "e");
    case "codespan":
      return run((t as Tokens.Codespan).text, "x");
    case "br":
      return run("\n", "t");
    case "image":
      return run((t as Tokens.Image).text || (t as Tokens.Image).href, "x");
    case "checkbox":
      return run("", "x");
    default:
      return (t as Tokens.Generic).tokens ? null : run(t.raw, "x");
  }
}

function collectInline(tokens: Token[], out: InlineRun, urls: string[], inLink = false): void {
  for (const t of tokens) {
    if (t.type === "link" || t.type === "image") urls.push((t as Tokens.Link).href);
    const run = inlineRun(t);
    if (run) {
      out.text += run.text;
      out.mask += inLink ? "x".repeat(run.text.length) : run.mask;
    } else {
      collectInline((t as Tokens.Generic).tokens!, out, urls, inLink || t.type === "link");
    }
  }
}

// ---------- tags ----------

const TAG_RE = /#([\p{L}\p{N}_-]*[\p{L}\p{N}][\p{L}\p{N}_-]*)/gu;
const NO_TAG_AFTER = /[\p{L}\p{N}_#&/\\-]/u;

export function findTags({ text, mask }: InlineRun): TagRange[] {
  if (!text.includes("#")) return [];
  const found: TagRange[] = [];
  for (const m of text.matchAll(TAG_RE)) {
    const start = m.index;
    if (mask[start] !== "t") continue;
    if (start > 0 && (NO_TAG_AFTER.test(text[start - 1]) || (mask[start - 1] === "x" && /\S/.test(text[start - 1])))) continue;
    const blocked = mask.slice(start, start + m[0].length).indexOf("x");
    const name = blocked < 0 ? m[1] : m[1].slice(0, blocked - 1);
    if (name) found.push({ start, end: start + 1 + name.length, tag: name.toLowerCase() });
  }
  return found;
}

// ---------- blocks ----------

const newlines = (s: string): number => {
  let n = 0;
  for (let i = s.indexOf("\n"); i >= 0; i = s.indexOf("\n", i + 1)) n++;
  return n;
};
const isText = (t: Token): boolean => t.type === "text" || t.type === "paragraph" || t.type === "checkbox";

export function parseNote(markdown: string, date = ""): ParsedNote {
  const parsed: ParsedNote = {
    tokens: marked.lexer(markdown),
    blocks: [],
    tagRanges: [],
    owner: new Map(),
    leaves: new Map(),
    endSection: null,
  };

  // marked dedents nested content, so its raw text can't give character offsets, but it keeps
  // the line structure. Positions are therefore tracked in whole source lines.
  const lineStarts = [0];
  for (let i = markdown.indexOf("\n"); i >= 0; i = markdown.indexOf("\n", i + 1)) lineStarts.push(i + 1);
  const offset = (line: number) => lineStarts[line] ?? markdown.length;
  const lineEnd = (line: number) => (line + 1 < lineStarts.length ? lineStarts[line + 1] - 1 : markdown.length);

  function addBlock(
    token: object,
    type: NoteBlock["type"],
    parent: number | null,
    line: number,
    lineCount: number,
    section: number | null,
    heading: number | null,
    leaves: { token: object; inline?: Token[]; text?: string }[],
    { checked = null, level = null }: Partial<Pick<NoteBlock, "checked" | "level">> = {},
  ): number {
    const index = parsed.blocks.length;
    const run: InlineRun = { text: "", mask: "" };
    const urls: string[] = [];
    for (const leaf of leaves) {
      if (run.text) {
        run.text += "\n";
        run.mask += "t";
      }
      parsed.leaves.set(leaf.token, { block: index, start: run.text.length });
      if (leaf.inline) collectInline(leaf.inline, run, urls);
      else {
        run.text += leaf.text ?? "";
        run.mask += "x".repeat(leaf.text?.length ?? 0);
      }
    }
    const tags = findTags(run);
    const inlineTags = [...new Set(tags.map((t) => t.tag))];
    let rest = run.text;
    for (const t of [...tags].reverse()) rest = rest.slice(0, t.start) + rest.slice(t.end);
    // A task is something to do even if it only says "#groceries".
    const tagOnly = tags.length > 0 && checked === null && rest.trim() === "";
    if (tagOnly) section = null; // a declaration replaces the section, it isn't part of it
    const inheritedTags = section === null ? [] : parsed.blocks[section].inlineTags;
    parsed.owner.set(token, index);
    parsed.tagRanges.push(tags);
    parsed.blocks.push({
      id: `${date}:${index}`,
      date,
      index,
      parent,
      heading,
      level,
      type,
      text: run.text,
      checked,
      inlineTags,
      inheritedTags,
      tags: [...new Set([...inlineTags, ...inheritedTags])],
      section,
      tagOnly,
      haystack: [run.text, ...urls].join("\n").toLowerCase(),
      startOffset: offset(line),
      endOffset: lineCount === 0 ? offset(line) : lineEnd(line + lineCount - 1),
    });
    return index;
  }

  /** A list item or quote: leading text is its own block, everything after is nested. */
  function container(token: Token | Tokens.ListItem, type: "item" | "quote", parent: number | null, line: number, section: number | null, heading: number | null) {
    const children = (token as Tokens.Generic).tokens ?? [];
    let split = 0;
    while (split < children.length && (isText(children[split]) || children[split].type === "space")) split++;
    const own = children.slice(0, split);
    const raw = own.map((t) => t.raw).join("");
    const texts = own.filter((t) => t.type === "text" || t.type === "paragraph");
    // Blank lines after the text aren't part of the block. Without text it has no lines at
    // all: "- - a" opens the inner item on the outer item's line.
    const textLines = texts.length ? newlines(raw.trimEnd()) + 1 : 0;
    const item = token as Partial<Tokens.ListItem>;
    const index = addBlock(token, type, parent, line, textLines, section, heading,
      texts.map((t) => ({ token: t, inline: (t as Tokens.Generic).tokens ?? [t] })),
      { checked: type === "item" && item.task ? item.checked === true : null });
    // "- #learning" with a list below it labels that list.
    walk(children.slice(split), index, line + newlines(raw), parsed.blocks[index].tagOnly ? index : section, heading);
  }

  /**
   * `section` is the block whose tags apply here. A paragraph of only hashtags starts a new
   * section among its siblings, a rule ends it. Headings don't: they are the structure of the
   * text, which is kept separately, in `heading`, and which a rule ends as well.
   */
  function walk(tokens: Token[], parent: number | null, line: number, section: number | null, heading: number | null): number | null {
    const outside = heading;
    for (const t of tokens) {
      const lineCount = newlines(t.raw.replace(/\n+$/, "")) + 1;
      const add = (type: NoteBlock["type"], leaves: Parameters<typeof addBlock>[7], level: number | null = null) =>
        addBlock(t, type, parent, line, lineCount, section, heading, leaves, { level });
      switch (t.type) {
        case "hr":
          section = null;
          heading = outside;
          break;
        case "space":
        case "checkbox":
          break;
        case "paragraph":
        case "text": {
          const index = add("paragraph", [{ token: t, inline: (t as Tokens.Generic).tokens ?? [t] }]);
          if (parsed.blocks[index].tagOnly) section = index;
          break;
        }
        case "heading": {
          const { depth, tokens: inline } = t as Tokens.Heading;
          while (heading !== outside && parsed.blocks[heading!].level! >= depth) heading = parsed.blocks[heading!].heading;
          const index = add("heading", [{ token: t, inline }], depth);
          if (!isBlank(parsed.blocks[index])) heading = index;
          break;
        }
        case "code":
          add("code", [{ token: t, text: (t as Tokens.Code).text }]);
          break;
        case "blockquote":
          container(t, "quote", parent, line, section, heading);
          break;
        case "list": {
          let itemLine = line;
          for (const item of (t as Tokens.List).items) {
            container(item, "item", parent, itemLine, section, heading);
            itemLine += newlines(item.raw);
          }
          break;
        }
        case "table": {
          const table = t as Tokens.Table;
          add("table", [table.header, ...table.rows].flat().map((c) => ({ token: c, inline: c.tokens })));
          break;
        }
        default:
          add(t.type === "def" ? "definition" : "other", [{ token: t, text: t.raw.trimEnd() }]);
      }
      line += newlines(t.raw);
    }
    return section;
  }

  parsed.endSection = walk(parsed.tokens, null, 0, null, null);
  return parsed;
}

const isBlank = (b: NoteBlock): boolean => b.haystack.trim() === "";

/**
 * What a block belongs to in the outline of its note: the heading it is below, else the item or
 * quote it is in. `at` finds a block by index; blank ones may be missing.
 */
export function enclosing(b: NoteBlock, at: (index: number) => NoteBlock | undefined): NoteBlock | undefined {
  const heading = b.heading === null ? undefined : at(b.heading);
  if (heading?.parent === b.parent) return heading;
  return (b.parent === null ? undefined : at(b.parent)) ?? heading;
}

/** The headings a block is below, outermost first. `blocks` are all of parseNote(). */
export function headingsOf(b: NoteBlock, blocks: NoteBlock[]): NoteBlock[] {
  const found: NoteBlock[] = [];
  for (let i = b.heading; i !== null; i = blocks[i].heading) found.unshift(blocks[i]);
  return found;
}

/** A tag line or link definition serves other blocks; a tag's results don't include it. */
export const isAuxiliary = (b: NoteBlock): boolean => b.tagOnly || b.type === "definition";

/** Blocks worth indexing; indexes still refer to positions in parseNote().blocks. */
export const extractBlocks = (markdown: string, date: string): NoteBlock[] =>
  parseNote(markdown, date).blocks.filter((b) => !isBlank(b));

/** Nothing but list, task, quote and heading markers. marked reads a trailing "- " as text. */
const BARE_LINE = /^(?:\s|>|[-*+](?=\s|$)|\d+[.)](?=\s|$)|#+(?=\s|$)|\[[ xX]\](?=\s|$))*$/;

/** True for blank text and for markdown with structure but no content ("- ", "#", "> "). */
export function isEmptyMarkdown(markdown: string): boolean {
  if (markdown.trim() === "") return true;
  // Fast path: some line starts with a letter once list, quote and heading markers are gone.
  if (/^\s*(?:(?:[-*+>]|#+|\d+[.)])\s+)*\p{L}/mu.test(markdown)) return false;
  return markdown.split("\n").every((l) => BARE_LINE.test(l)) || parseNote(markdown).blocks.every(isBlank);
}
