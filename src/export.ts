import { headingsOf, parseNote, type NoteBlock } from "./blocks.js"; // the extension lets the server use this file too

export interface ExportNote {
  date: string;
  markdown: string;
}

interface ExportOptions {
  from: string;
  to: string;
  newestFirst: boolean;
  /** Optional sentence under the title. */
  intro?: string;
}

export const stripBlankEdges = (md: string): string => md.replace(/^(?:[ \t]*\r?\n)+/, "").trimEnd();

/**
 * The original source of the chosen blocks, with the enclosing list items and quotes needed
 * to understand them, the headings they are below, the tag line of their section, and everything nested below them.
 * Siblings are left out. Text that a rule keeps out of the headings or tags above it stays so.
 */
export function excerpt(markdown: string, date: string, picked: Set<number>): string {
  const { blocks } = parseNote(markdown, date);
  const keep = new Set<number>();
  const root = (b: NoteBlock): number => (b.parent === null ? b.index : root(blocks[b.parent]));
  const underPicked = (b: NoteBlock): boolean =>
    picked.has(b.index) || (b.parent !== null && underPicked(blocks[b.parent]));

  for (const b of blocks) {
    if (!underPicked(b)) continue;
    if (b.section !== null) keep.add(b.section);
    for (const heading of headingsOf(b, blocks)) keep.add(heading.index);
    for (let i: number | null = b.index; i !== null; i = blocks[i].parent) keep.add(i);
  }

  let out = "";
  let prev: NoteBlock | null = null;
  let above: NoteBlock[] = []; // headings and tag lines written since the last rule
  for (const b of blocks) {
    if (!keep.has(b.index)) continue;
    const source = markdown.slice(b.startOffset, b.endOffset).trimEnd();
    if (!source) continue; // an item or quote without text of its own
    const strays = b.parent === null && above.some((a) =>
      a.tagOnly ? b.section === null && !b.tagOnly : b.heading === null && a.level! < (b.level ?? 7));
    if (strays) {
      out += "\n\n---\n\n";
      above = [];
    } else if (prev) {
      const together = root(prev) === root(b) || (prev.type === "item" && b.type === "item");
      out += together ? "\n" : "\n\n";
    }
    out += source;
    prev = b;
    if (b.parent === null && (b.level !== null || b.tagOnly)) above.push(b);
  }
  return out;
}

export function buildExport(notes: ExportNote[], o: ExportOptions): { markdown: string; count: number } {
  const rows = notes
    .map((n) => ({ date: n.date, body: stripBlankEdges(n.markdown) }))
    .filter((n) => n.body)
    .sort((a, b) => (a.date < b.date ? -1 : 1) * (o.newestFirst ? -1 : 1));
  const dates = rows.map((r) => r.date).sort();
  const from = o.from || dates[0];
  const to = o.to || dates.at(-1);
  const parts = ["# Personal Notes"];
  if (o.intro) parts.push(o.intro);
  if (from && to) parts.push(`Period: ${from} to ${to}`);
  parts.push(...rows.map((r) => `## ${r.date}\n\n${r.body}`));
  if (!rows.length) parts.push("(no notes in this period)");
  return { markdown: parts.join("\n\n") + "\n", count: rows.length };
}

export function formatSize(text: string): string {
  const bytes = new TextEncoder().encode(text).length;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
