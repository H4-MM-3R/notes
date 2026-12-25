import { isAuxiliary, type NoteBlock, type Range } from "./blocks";

interface Query {
  /** Lowercase; every term has to occur in the block. */
  terms: string[];
  /** Lowercase tag prefixes typed as "#foo". */
  tagPrefixes: string[];
}

/** `dns "exact phrase" #project` */
export function parseQuery(input: string): Query {
  const terms: string[] = [];
  const tagPrefixes: string[] = [];
  for (const [, phrase, word] of input.toLowerCase().matchAll(/"([^"]+)"|(\S+)/g)) {
    if (phrase?.trim()) terms.push(phrase.trim());
    else if (word && /^#[\p{L}\p{N}_-]+$/u.test(word)) tagPrefixes.push(word.slice(1));
    else if (word) {
      const bare = word.replace(/"/g, "");
      if (bare) terms.push(bare);
    }
  }
  return { terms, tagPrefixes };
}

export interface Filter extends Query {
  tags: string[];
  /** Whether a block needs one or all of `tags`. */
  tagMode: "any" | "all";
  from: string; // inclusive date keys, "" for open
  to: string;
}

export const NO_FILTER: Filter = { terms: [], tagPrefixes: [], tags: [], tagMode: "any", from: "", to: "" };

export const inRange = (date: string, from: string, to: string): boolean =>
  (!from || date >= from) && (!to || date <= to);

export function matches(block: NoteBlock, f: Filter): boolean {
  if (!inRange(block.date, f.from, f.to)) return false;
  // Asking for a tag means asking for what it labels, not for the label.
  if (isAuxiliary(block) && (f.tags.length || f.tagPrefixes.length)) return false;
  if (f.tags.length) {
    const has = (t: string) => block.tags.includes(t);
    if (!(f.tagMode === "all" ? f.tags.every(has) : f.tags.some(has))) return false;
  }
  return (
    f.tagPrefixes.every((p) => block.tags.some((t) => t.startsWith(p))) &&
    f.terms.every((t) => block.haystack.includes(t))
  );
}

/** Where the terms occur in `text`, sorted and without overlaps. */
export function findHits(text: string, terms: string[]): Range[] {
  if (!terms.length) return [];
  const longestFirst = [...terms].sort((a, b) => b.length - a.length);
  const re = new RegExp(longestFirst.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "giu");
  return [...text.matchAll(re)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
}
