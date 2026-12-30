// Folding the text below headings. Only a way of looking at a note: which headings are folded
// is remembered in this browser, and the markdown doesn't know about it.
import { button } from "./dom";
import { readKey, writeKey } from "./storage";

const KEY = "notes-folds";

/** Folded headings by note (a date, or the scratchpad), as ids from headingIds(). */
let folds: Record<string, string[]> | null = null;
globalThis.window?.addEventListener("storage", (e) => {
  if (e.key === KEY || e.key === null) folds = null; // another tab folded something
});

function all(): Record<string, string[]> {
  if (!folds) {
    const v = readKey<unknown>(KEY);
    folds = Object.fromEntries(Object.entries(typeof v === "object" && v !== null ? v : {}).filter(([, ids]) => Array.isArray(ids)));
  }
  return folds;
}

export const foldedIds = (note: string): Set<string> => new Set(all()[note]);

export function saveFolded(note: string, ids: string[]): void {
  const current = all();
  if (ids.join("\n") === (current[note] ?? []).join("\n")) return;
  if (ids.length) current[note] = ids;
  else delete current[note];
  writeKey(KEY, current); // if that fails, it still holds until the page is closed
}

/**
 * A block at the top level of a note. `level` is null for text, and 0 for a rule ("---"), which
 * ends what is below any heading, as a heading above all others would.
 */
export interface Outline {
  level: number | null;
  text: string;
}

/** Names headings by level and text, and by number where that isn't enough. */
export function headingIds(blocks: Outline[]): (string | null)[] {
  const seen = new Map<string, number>();
  return blocks.map(({ level, text }) => {
    if (!level) return null;
    const name = `${level} ${text.trim()}`;
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    return n === 1 ? name : `${name} (${n})`;
  });
}

/** Whether a block belongs to the heading at `at`: up to a rule or the next one of its level or above. */
export function covers(blocks: Outline[], at: number, i: number): boolean {
  const level = blocks[at].level!;
  return i > at && blocks.slice(at + 1, i + 1).every((b) => b.level === null || b.level > level);
}

/** Which blocks are out of sight. */
export function hiddenBlocks(blocks: Outline[], isFolded: (i: number) => boolean): boolean[] {
  let under = 0; // level of the folded heading we are below
  return blocks.map(({ level }, i) => {
    if (level !== null && under && level <= under) under = 0;
    const hidden = under > 0;
    if (level && !under && isFolded(i)) under = level;
    return hidden;
  });
}

export function foldButton(folded: boolean, heading: string, toggle: () => void): HTMLButtonElement {
  const b = button("", toggle, "fold");
  b.setAttribute("aria-expanded", String(!folded));
  b.setAttribute("aria-label", `Text below “${heading.trim()}”`);
  return b;
}

// ---------- previews ----------

const levelOf = (el: Element): number | null => (el.tagName === "HR" ? 0 : /^H[1-6]$/.test(el.tagName) ? Number(el.tagName[1]) : null);

/** Make the headings of a rendered note foldable. Returns how to bring an element into sight. */
export function foldPreview(container: HTMLElement, note: string): (el: Element) => void {
  const els = [...container.children] as HTMLElement[];
  const blocks: Outline[] = els.map((el) => ({ level: levelOf(el), text: el.textContent ?? "" }));
  const ids = headingIds(blocks);
  if (!ids.some((id) => id !== null)) return () => {};

  const buttons = new Map<number, HTMLButtonElement>();
  const draw = () => {
    const folded = foldedIds(note);
    hiddenBlocks(blocks, (i) => folded.has(ids[i]!)).forEach((hidden, i) => els[i].classList.toggle("fold-hidden", hidden));
    for (const [i, b] of buttons) {
      b.setAttribute("aria-expanded", String(!folded.has(ids[i]!)));
      els[i].classList.toggle("folded", folded.has(ids[i]!));
    }
  };
  const set = (change: (folded: Set<string>) => void) => {
    const folded = foldedIds(note);
    change(folded);
    saveFolded(note, ids.filter((id): id is string => id !== null && folded.has(id)));
    draw();
  };
  ids.forEach((id, i) => {
    if (id === null || i + 1 >= blocks.length || !covers(blocks, i, i + 1)) return; // nothing below it
    const b = foldButton(false, blocks[i].text, () => set((f) => (f.has(id) ? f.delete(id) : f.add(id))));
    buttons.set(i, b);
    els[i].prepend(b);
  });
  draw();
  return (el) => {
    const at = els.findIndex((e) => e.contains(el));
    if (at >= 0 && els[at].classList.contains("fold-hidden")) set((f) => ids.forEach((id, i) => id !== null && covers(blocks, i, at) && f.delete(id)));
  };
}
