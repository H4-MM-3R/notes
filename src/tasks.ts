// Tasks are list items like "- [ ] text" in the daily notes. Every view shows them with the
// checkbox below, and every checkbox goes through setTaskDone(), which edits the note itself.
import type { NoteBlock } from "./blocks";
import { h } from "./dom";
import { blocksOf, getNote, isIndexed, noteDates, reload, save } from "./notes";
import { getEntry } from "./storage";
import { addTask, setTaskMarker } from "./taskMarkdown";

interface TaskHost {
  /** Store pending edits of open notes. False if one could not be saved. */
  flushNotes(): boolean;
  onSaved(date: string): void;
  /** Tell the user that a change didn't happen, with a way to try again if that can help. */
  onProblem(text: string, retry?: () => void): void;
}

let host: TaskHost;
export const connectTasks = (h: TaskHost): void => void (host = h);

/** A task as it was when it was shown. */
export interface TaskReference {
  block: NoteBlock;
  /** All blocks of the note at that time. */
  blocks: NoteBlock[];
  /** updatedAt of the note at that time. */
  version: number | null;
}

const parentText = (blocks: NoteBlock[], b: NoteBlock) => blocks.find((p) => p.index === b.parent)?.text ?? null;

/** Position of the task in the note as it is now, null if that isn't certain. */
export function resolveTask(ref: TaskReference, blocks: NoteBlock[], version: number | null): number | null {
  if (version === ref.version) return ref.block.index;
  // Tasks that look the same: same text under the same parent.
  const parent = parentText(ref.blocks, ref.block);
  const alike = (all: NoteBlock[]) => all.filter((b) => b.checked !== null && b.text === ref.block.text && parentText(all, b) === parent);
  const before = alike(ref.blocks);
  const now = alike(blocks);
  // With as many as before, ours still has the same place among them.
  return now.length === before.length ? (now[before.findIndex((b) => b.index === ref.block.index)]?.index ?? null) : null;
}

/** Read the note as it is in storage; another tab may have changed it a moment ago. */
function current(date: string) {
  if ((getEntry(date)?.updatedAt ?? null) !== (getNote(date)?.updatedAt ?? null)) reload([date]);
  return getNote(date);
}

function store(date: string, text: string, version: number | null): boolean {
  if (!save(date, text, version).ok) return false;
  host.onSaved(date);
  return true;
}

export function setTaskDone(ref: TaskReference, done: boolean): boolean {
  const { date } = ref.block;
  const retry = () => void setTaskDone(ref, done);
  if (!host.flushNotes()) {
    host.onProblem("Could not update the task.", retry);
    return false;
  }
  const note = current(date);
  const index = note && resolveTask(ref, blocksOf(date), note.updatedAt);
  const text = index === null ? null : setTaskMarker(note!.text, index, done);
  if (text === null) {
    host.onProblem("This task was changed in the meantime, so nothing was updated. Have a look at its note.");
    return false;
  }
  if (text !== note!.text && !store(date, text, note!.updatedAt)) {
    host.onProblem("Could not update the task.", retry);
    return false;
  }
  return true;
}

/** Add an open task to a day's note, with `tag` if it doesn't have it. False if the text can't be a task or wasn't saved. */
export function createTask(date: string, text: string, tag: string | null): boolean {
  if (!host.flushNotes()) return false;
  const note = current(date);
  const result = addTask(note?.text ?? "", text, tag);
  return result !== null && store(date, result, note?.updatedAt ?? null);
}

/** All tasks, newest note first and in the order they were written. */
export function allTasks(): NoteBlock[] {
  return noteDates().flatMap((date) => (isIndexed() ? blocksOf(date).filter((b) => b.checked !== null) : []));
}

// ---------- checkbox ----------

/** `blocks` are all blocks of the note the task is in. Without a date it can't be changed. */
export function taskBox(block: NoteBlock, blocks: NoteBlock[], onChanged?: (task: TaskReference, done: boolean) => void): HTMLElement {
  const input = h("input", {
    type: "checkbox",
    checked: block.checked === true,
    disabled: !block.date,
    data: { task: block.id },
    attrs: { "aria-label": block.text.trim() || "Task" },
  });
  if (block.date) {
    const ref: TaskReference = { block, blocks, version: getNote(block.date)?.updatedAt ?? null };
    input.addEventListener("change", () => {
      const refocus = document.activeElement === input ? keepFocus(input) : null;
      if (setTaskDone(ref, input.checked)) onChanged?.(ref, input.checked);
      else input.checked = !input.checked;
      refocus?.();
    });
  }
  return h("label", { className: "task-box" }, input);
}

/**
 * Changing a task renders its view again. Afterwards, focus the same task in the same list, or
 * the one that took its place.
 */
function keepFocus(input: HTMLInputElement): () => void {
  const view = input.closest("[data-tasks]");
  const list = input.closest<HTMLElement>("[data-list]");
  const name = list?.dataset.list;
  const inList = () => [...(view?.querySelectorAll<HTMLInputElement>("input[data-task]") ?? [])]
    .filter((i) => i.closest<HTMLElement>("[data-list]")?.dataset.list === name);
  const place = inList().indexOf(input);
  return () => {
    if (input.isConnected) return;
    const boxes = inList();
    const target = boxes.find((i) => i.dataset.task === input.dataset.task) ?? boxes[Math.min(place, boxes.length - 1)] ?? (list?.isConnected ? list : view)?.querySelector<HTMLElement>("button");
    target?.focus({ preventScroll: true });
  };
}
