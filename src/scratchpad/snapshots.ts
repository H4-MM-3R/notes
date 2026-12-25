// Cleared scratchpad text, newest last. Stays on this device.
import { readKey, removeKey, writeKey } from "../storage";

const KEY = "notes-scratchpad-cleared";
const KEEP = 5;

export const clearedTexts = (): string[] => {
  const v = readKey<unknown>(KEY);
  return Array.isArray(v) ? v.filter((t) => typeof t === "string") : [];
};

/** False if it couldn't be stored; then the text must not be cleared. */
export const keepCleared = (text: string): boolean => writeKey(KEY, [...clearedTexts(), text].slice(-KEEP));

export function forgetCleared(all = false): void {
  const rest = all ? [] : clearedTexts().slice(0, -1);
  if (!rest.length || !writeKey(KEY, rest)) removeKey(KEY);
}
