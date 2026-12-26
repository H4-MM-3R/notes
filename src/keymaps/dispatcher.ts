// The one place where key presses become commands. It runs before the editor and before any
// element sees the key, so a press never does two things.
import { chordOf } from "./chord";
import type { Keymap, Place } from "./keymap";

/**
 * Combinations the editor or the browser would act on by itself. They are commands here, so
 * without one for them (because it has another key now, or none) they have to do nothing.
 */
const EDITOR_OWN = new Set([
  "Mod+B", "Mod+I", "Mod+U", "Mod+E", "Mod+Shift+S", "Mod+Alt+C", "Mod+Shift+7", "Mod+Shift+8", "Mod+Shift+9", "Mod+Enter", "Shift+Enter", "Mod+Z", "Mod+Shift+Z", "Mod+Y",
  ...Array.from({ length: 7 }, (_, i) => `Mod+Alt+${i}`),
]);

/** Where the focus is, `page` being the view shown. */
export function placeOf(target: Element | null, page: Place): Place {
  if (document.querySelector("dialog:modal")) return target?.closest("dialog.search") ? "search" : "dialog";
  const editing = target?.closest(".tiptap, .plain-editor");
  const field = target?.closest("input:not([type=checkbox]), textarea, select, [contenteditable=true]");
  if (target?.closest(".scratchpad")) return editing ? "padEditor" : field ? "field" : "pad";
  if (editing) return "noteEditor";
  if (field) return "field";
  return target?.closest(".calendar") ? "calendar" : page;
}

export function listenForKeys(keymap: Keymap, page: () => Place): void {
  document.addEventListener(
    "keydown",
    (e) => {
      const target = e.target as Element;
      if (target.closest?.(".recorder")) return; // a combination is being chosen there
      const chord = chordOf(e);
      if (!chord) return;
      const command = keymap.resolve(chord, placeOf(target, page()));
      if (!command && !(target.closest?.(".tiptap") && EDITOR_OWN.has(chord))) return;
      e.preventDefault();
      e.stopPropagation();
      if (command && (!e.repeat || command.repeats)) command.run();
    },
    { capture: true },
  );
}
