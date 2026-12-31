// What the page and the speech worker say to each other.
export interface Word {
  text: string;
  /** Belongs to the word before it, without a space. */
  join?: boolean;
}

/** Audio is 16 kHz mono. Samples sent before "ready" are ignored. */
export type ToWorker = { type: "audio"; samples: Float32Array } | { type: "stop" };

export type FromWorker =
  | { type: "progress"; percent: number }
  | { type: "ready" }
  /** Words that will not change any more. */
  | { type: "final"; words: Word[] }
  /** The words after those, as heard so far. Replaces the previous ones. */
  | { type: "partial"; words: Word[] }
  | { type: "stopped" }
  | { type: "error"; text: string };

export const wordsToText = (words: Word[]): string =>
  words.map((w, i) => (i && !w.join ? " " : "") + w.text).join("").trim();

/** Spaces around dictated text, where it would otherwise stick to the text beside it. */
export function spaced(text: string, before: string, after: string): string {
  const lead = before && !/[\s([{"'“‘]$/u.test(before) ? " " : "";
  const trail = /^[\p{L}\p{N}]/u.test(after) ? " " : "";
  return lead + text + trail;
}
