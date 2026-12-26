// Lightweight read-only rendering of a note. Builds DOM nodes directly from the parsed
// tokens, so note text (which can arrive from sync) is never interpreted as HTML.
import type { Token, Tokens } from "marked";
import { inlineRun, parseNote, type NoteBlock, type ParsedNote, type Range } from "./blocks";
import { h } from "./dom";
import { findHits } from "./search";
import { taskBox } from "./tasks";
import { hiddenRanges } from "./topicSections";

const SAFE_URL = /^(?:https?:|mailto:|tel:)/i;

export const tagLink = (tag: string, label: Node | string): HTMLElement =>
  h("a", { className: "tag", href: `#topics/${encodeURIComponent(tag)}` }, label);

const safeLink = (href: string): HTMLElement =>
  SAFE_URL.test(href) ? h("a", { href, target: "_blank", rel: "noopener noreferrer" }) : h("span");

/** Appends inline content while tracking the position in block.text, to place tags and hits. */
class InlineRenderer {
  constructor(
    private pos: number,
    private tags: (Range & { tag: string })[],
    private hits: Range[],
    private hidden: Range[] = [],
  ) {}

  private marked(text: string, from: number): Node {
    const out = document.createDocumentFragment();
    let at = from;
    const end = from + text.length;
    for (const hit of this.hits) {
      if (hit.end <= at || hit.start >= end) continue;
      const start = Math.max(hit.start, at);
      const stop = Math.min(hit.end, end);
      out.append(text.slice(at - from, start - from), h("mark", {}, text.slice(start - from, stop - from)));
      at = stop;
    }
    out.append(text.slice(at - from));
    return out;
  }

  text(parent: Node, text: string): void {
    const from = this.pos;
    const to = (this.pos += text.length);
    let at = from;
    for (const r of this.hidden) {
      if (r.end <= at || r.start >= to) continue;
      if (r.start > at) this.visible(parent, text.slice(at - from, r.start - from), at);
      at = Math.min(r.end, to);
    }
    if (at < to) this.visible(parent, text.slice(at - from), at);
  }

  private visible(parent: Node, text: string, start: number): void {
    const end = start + text.length;
    let at = start;
    const upTo = (stop: number) => this.marked(text.slice(at - start, stop - start), at);
    for (const t of this.tags) {
      if (t.end <= at || t.start >= end) continue;
      if (t.start > at) parent.appendChild(upTo(t.start));
      at = Math.max(at, t.start);
      const stop = Math.min(t.end, end);
      parent.appendChild(tagLink(t.tag, upTo(stop)));
      at = stop;
    }
    if (at < end) parent.appendChild(upTo(end));
  }

  tokens(parent: Node, tokens: Token[]): void {
    let plain = ""; // adjacent text and escapes, joined so "#a\_b" becomes one link
    const flush = () => {
      if (plain) this.text(parent, plain);
      plain = "";
    };
    for (const t of tokens) {
      const run = inlineRun(t);
      if (run && (t.type === "text" || t.type === "escape")) {
        plain += run.text;
        continue;
      }
      flush();
      if (t.type === "br") {
        if (!this.hidden.some((r) => r.start <= this.pos && r.end > this.pos)) parent.appendChild(h("br"));
        this.pos++;
      } else if (run) {
        const el = t.type === "codespan" ? h("code") : t.type === "image" ? safeLink((t as Tokens.Image).href) : h("span");
        this.text(el, run.text);
        parent.appendChild(el);
      } else {
        const g = t as Tokens.Generic;
        const el =
          t.type === "link" ? safeLink(g.href)
          : t.type === "strong" ? h("strong")
          : t.type === "em" ? h("em")
          : t.type === "del" ? h("s")
          : t.type === "underline" ? h("u")
          : h("span");
        this.tokens(el, g.tokens!);
        parent.appendChild(el);
      }
    }
    flush();
  }
}

function fillLeaf(el: HTMLElement, token: object, note: ParsedNote, terms: string[], hidden: Range[] = []): HTMLElement {
  const leaf = note.leaves.get(token)!;
  const text = note.blocks[leaf.block].text;
  const inline = new InlineRenderer(leaf.start, note.tagRanges[leaf.block], findHits(text, terms), hidden);
  const t = token as Tokens.Generic;
  if (t.type === "code" || (!t.tokens && t.type !== "text")) inline.text(el, t.type === "code" ? t.text : t.raw.trimEnd());
  else inline.tokens(el, t.tokens ?? [t as Token]);
  return el;
}

function renderBlocks(parent: Node, tokens: Token[], note: ParsedNote): void {
  for (const t of tokens) {
    const leaf = (el: HTMLElement) => fillLeaf(el, t, note, []);
    let el: HTMLElement;
    switch (t.type) {
      case "space":
      case "checkbox": // drawn with its list item
        continue;
      case "hr":
        el = h("hr");
        break;
      case "heading":
        // The page already uses h1–h3, so expose note headings one step below them.
        el = leaf(h(`h${(t as Tokens.Heading).depth as 1}`, { attrs: { "aria-level": String(Math.min(6, (t as Tokens.Heading).depth + 3)) } }));
        break;
      case "code":
        el = h("pre", {}, leaf(h("code")));
        break;
      case "blockquote":
        el = h("blockquote");
        renderBlocks(el, (t as Tokens.Blockquote).tokens, note);
        break;
      case "list": {
        const list = t as Tokens.List;
        el = list.ordered ? h("ol", { start: Number(list.start) || 1 }) : h("ul");
        for (const item of list.items) {
          const block = note.blocks[note.owner.get(item)!];
          const li = h("li", { data: { block: String(block.index) } });
          if (block.checked !== null) {
            li.className = block.checked ? "task done" : "task";
            li.append(taskBox(block, note.blocks));
          }
          renderBlocks(li, item.tokens, note);
          el.append(li);
        }
        break;
      }
      case "table": {
        const table = t as Tokens.Table;
        const row = (cells: Tokens.TableCell[], tag: "th" | "td") =>
          h("tr", {}, ...cells.map((c) => fillLeaf(h(tag), c, note, [])));
        el = h("div", { className: "table" },
          h("table", {}, h("thead", {}, row(table.header, "th")), h("tbody", {}, ...table.rows.map((r) => row(r, "td")))));
        break;
      }
      default:
        el = leaf(h("p"));
    }
    const owner = note.owner.get(t);
    if (owner !== undefined) el.dataset.block = String(owner);
    parent.appendChild(el);
  }
}

/** With the date of the note it is from, its tasks can be checked. */
export function renderNote(markdown: string, date = ""): DocumentFragment {
  const note = parseNote(markdown, date);
  const out = document.createDocumentFragment();
  let before: Token | null = null;
  let gap = "";
  for (const t of note.tokens) {
    if (t.type === "space") {
      gap = t.raw;
      continue;
    }
    if (before) {
      // Extra blank lines between blocks are empty paragraphs in the editor.
      const newlines = (gap || /\n*$/.exec(before.raw)![0]).replace(/[^\n]/g, "").length;
      for (let n = Math.floor(newlines / 2) - 1; n > 0; n--) out.append(h("p", {}, h("br")));
    }
    renderBlocks(out, [t], note);
    before = t;
    gap = "";
  }
  return out;
}

const SNIPPET = 320;

/**
 * One block's own content for lists. With search terms: highlighted, and cut to the hit.
 * Listed under a topic, its tag isn't repeated.
 */
export function renderBlock(note: ParsedNote, block: NoteBlock, terms: string[], topic?: string): HTMLElement {
  const el = h("div", { className: "entry-text" });
  if (topic !== undefined && block.type === "table") {
    const token = [...note.owner].find(([, index]) => index === block.index)![0] as Token;
    renderBlocks(el, [token], note);
    return el;
  }
  const hidden = topic === undefined ? [] : hiddenRanges(block.text, note.tagRanges[block.index], topic);
  if (terms.length && block.text.length > SNIPPET) {
    // Long blocks: show the part around the first hit instead.
    const first = findHits(block.text, terms)[0]?.start ?? 0;
    const from = Math.max(0, Math.min(first - 80, block.text.length - SNIPPET));
    const text = block.text.slice(from, from + SNIPPET);
    const tags = note.tagRanges[block.index]
      .filter((t) => t.start >= from && t.end <= from + SNIPPET)
      .map((t) => ({ ...t, start: t.start - from, end: t.end - from }));
    if (from > 0) el.append("…");
    new InlineRenderer(0, tags, findHits(text, terms)).text(el, text);
    if (from + SNIPPET < block.text.length) el.append("…");
    return el;
  }
  const leaves = [...note.leaves].filter(([, leaf]) => leaf.block === block.index);
  for (const [i, [token, { start }]] of leaves.entries()) {
    const end = leaves[i + 1]?.[1].start ?? block.text.length;
    if (hidden.some((r) => r.start <= start && r.end >= end - 1 && end > start)) continue; // only its tag
    if (el.hasChildNodes()) el.append(block.type === "table" ? " · " : h("br"));
    if (block.type === "code") el.append(h("pre", {}, fillLeaf(h("code"), token, note, terms, hidden)));
    else fillLeaf(el, token, note, terms, hidden);
  }
  return el;
}

