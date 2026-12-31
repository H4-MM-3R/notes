// On touch screens without a keyboard there are no shortcuts, so while writing a few buttons
// float above the on-screen keyboard. They run the same commands.
import { h } from "./dom";
import { lastEditor, runEditorCommand, type EditorCommand } from "./editorCommands";

const BUTTONS: [EditorCommand, string, string][] = [
  ["bold", "B", "Bold"],
  ["italic", "I", "Italic"],
  ["heading2", "H", "Heading"],
  ["bulletList", "•", "Bullet list"],
  ["taskList", "☑", "Task list"],
  ["code", "<>", "Code"],
  ["link", "🔗", "Link"],
];

export function showFormatBar(dictate: () => void): void {
  if (!matchMedia("(hover: none)").matches) return;
  const bar = h("div", { className: "format-bar", hidden: true, attrs: { role: "toolbar", "aria-label": "Formatting" } },
    ...BUTTONS.map(([command, text, label]) =>
      h("button", { type: "button", onclick: () => runEditorCommand(command), attrs: { "aria-label": label } }, text)),
    h("button", { type: "button", onclick: dictate, attrs: { "aria-label": "Dictate" } }, "🎤"));
  bar.addEventListener("pointerdown", (e) => e.preventDefault()); // the text keeps the focus and its selection
  document.body.append(bar);

  const place = () => {
    const editor = lastEditor();
    bar.hidden = !editor?.view.hasFocus();
    if (bar.hidden) return;
    const view = visualViewport!;
    const covered = innerHeight - view.height - view.offsetTop;
    // In the scratchpad, its own buttons are at the bottom.
    bar.style.bottom = `${Math.max(0, covered) + (editor!.view.dom.closest(".scratchpad") ? 58 : 10)}px`;
  };
  for (const type of ["focusin", "focusout"]) document.addEventListener(type, () => setTimeout(place));
  visualViewport?.addEventListener("resize", place);
  visualViewport?.addEventListener("scroll", place);
}
