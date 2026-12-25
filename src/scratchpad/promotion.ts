// Moving scratchpad text into a daily note. localStorage can't change two entries at once, so
// the whole plan is written down first. Whatever interrupts it, the plan and the exact
// versions in it show which steps happened, and finishing it never appends twice.
import { getEntry, readKey, removeKey, SCRATCHPAD, setEntry, writeKey, type Entry } from "../storage";
import { appendMarkdown } from "./append";

const KEY = "notes-scratchpad-transfer";

interface Transfer {
  id: string;
  date: string;
  status: "pending" | "appended";
  /** Version of the note this was planned against, null if there was none. */
  noteBefore: number | null;
  noteAfter: Entry;
  /** Only when moving. */
  source?: { before: number; after: Entry };
}

export type Outcome =
  | "done"
  /** Appended, but the scratchpad had changed, so nothing was removed from it. */
  | "kept"
  /** Appended, but the scratchpad couldn't be saved. finishTransfer() removes the original later. */
  | "unfinished"
  /** Nothing was changed. */
  | "failed"
  /** Interrupted, and the note has changed since: it may or may not have the text. Nothing was removed. */
  | "unclear";

const same = (a: Entry | null, b: Entry) => a?.updatedAt === b.updatedAt && a.text === b.text;
const newer = (than: number | null) => Math.max(Date.now(), (than ?? 0) + 1);

function run(t: Transfer): Outcome {
  if (t.status === "pending") {
    const note = getEntry(t.date);
    if (!same(note, t.noteAfter)) {
      const unchanged = (note?.updatedAt ?? null) === t.noteBefore;
      if (!unchanged || !setEntry(t.date, t.noteAfter)) {
        removeKey(KEY);
        return unchanged ? "failed" : "unclear";
      }
    }
    t.status = "appended";
    writeKey(KEY, t); // if this fails, the version check above gives the same answer
  }
  let outcome: Outcome = "done";
  if (t.source) {
    const pad = getEntry(SCRATCHPAD);
    if (!same(pad, t.source.after)) {
      if (pad?.updatedAt !== t.source.before) outcome = "kept";
      else if (!setEntry(SCRATCHPAD, t.source.after)) return "unfinished";
    }
  }
  removeKey(KEY);
  return outcome;
}

/** Complete a transfer that was cut short. Null when there is none. */
export function finishTransfer(): { date: string; outcome: Outcome } | null {
  const t = readKey<Transfer>(KEY);
  return t ? { date: t.date, outcome: run(t) } : null;
}

/**
 * Append `markdown` to the note of `date`. With `remaining`, the scratchpad becomes that
 * text afterwards, provided it is still at version `basedOn`.
 */
export function transfer(date: string, markdown: string, remaining?: { text: string; basedOn: number }): Outcome {
  if (finishTransfer()?.outcome === "unfinished") return "failed"; // storage is still refusing
  const note = getEntry(date);
  const noteBefore = note?.updatedAt ?? null;
  const t: Transfer = {
    id: crypto.randomUUID(),
    date,
    status: "pending",
    noteBefore,
    noteAfter: { text: appendMarkdown(note?.text ?? "", markdown), updatedAt: newer(noteBefore) },
    source: remaining && {
      before: remaining.basedOn,
      after: { text: remaining.text, updatedAt: newer(remaining.basedOn) },
    },
  };
  return writeKey(KEY, t) ? run(t) : "failed";
}
