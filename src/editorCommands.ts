// What can be done to the text in the rich editor. Everything goes through the editor's own
// transactions, so undo, the cursor and the saved markdown stay right.
import type { Editor } from "@tiptap/core";
import { toggleFoldAtCursor } from "./foldPlugin";
import { closeHistory } from "@tiptap/pm/history";
import type { Node, ResolvedPos } from "@tiptap/pm/model";
import { TextSelection, type EditorState } from "@tiptap/pm/state";

let focused: Editor | null = null;
export const setFocused = (e: Editor): void => void (focused = e);
export const unsetFocused = (e: Editor): void => void (focused === e && (focused = null));

/** The editor that has the focus, or had it last and is still on screen. */
export const lastEditor = (): Editor | null => (focused && !focused.isDestroyed && focused.view.dom.checkVisibility() ? focused : null);

/** "example.com" gets a scheme, anything unsafe or unclear gives null. */
export function linkTarget(address: string): string | null {
  if (/^(?:https?:\/\/|mailto:|tel:)/i.test(address)) return address;
  return /^[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+(?:[/?#:].*)?$/u.test(address) ? `https://${address}` : null;
}

const isItem = (n: Node): boolean => n.type.name === "listItem" || n.type.name === "taskItem";

/** Depth of what the cursor is in: its list item, else the outermost block. */
function unitDepth($pos: ResolvedPos): number {
  for (let d = $pos.depth; d > 0; d--) if (isItem($pos.node(d))) return d;
  return Math.min(1, $pos.depth);
}

/** That list item or block, or null if the selection reaches beyond it. */
function unit(state: EditorState) {
  const { $from, $to } = state.selection;
  const depth = unitDepth($from);
  if (!depth || $to.depth < depth || $to.before(depth) !== $from.before(depth)) return null;
  return { depth, $from, node: $from.node(depth), parent: $from.node(depth - 1), index: $from.index(depth - 1), start: $from.before(depth) };
}

function move(editor: Editor, by: -1 | 1): boolean {
  const { state } = editor;
  const u = unit(state);
  if (!u || u.index + by < 0 || u.index + by >= u.parent.childCount) return false;
  const other = u.parent.child(u.index + by);
  const from = by < 0 ? u.start - other.nodeSize : u.start;
  const start = by < 0 ? from : u.start + other.nodeSize;
  const tr = state.tr.replaceWith(from, from + u.node.nodeSize + other.nodeSize, by < 0 ? [u.node, other] : [other, u.node]);
  const { anchor, head } = state.selection;
  editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, anchor - u.start + start, head - u.start + start)).scrollIntoView());
  return true;
}

function duplicate(editor: Editor): boolean {
  const u = unit(editor.state);
  if (u) editor.view.dispatch(editor.state.tr.insert(u.start + u.node.nodeSize, u.node));
  return !!u;
}

function remove(editor: Editor): boolean {
  const u = unit(editor.state);
  if (!u) return false;
  // Not leaving behind a list without items.
  let { depth } = u;
  while (depth > 1 && u.$from.node(depth - 1).childCount === 1) depth--;
  editor.view.dispatch(editor.state.tr.delete(u.$from.before(depth), u.$from.after(depth)).scrollIntoView());
  return true;
}

function toggleTask(editor: Editor): boolean {
  const { $from } = editor.state.selection;
  for (let d = $from.depth; d > 0; d--) {
    const node = $from.node(d);
    if (node.type.name !== "taskItem") continue;
    editor.view.dispatch(editor.state.tr.setNodeMarkup($from.before(d), undefined, { ...node.attrs, checked: !node.attrs.checked }));
    return true;
  }
  return false;
}

function editLink(editor: Editor): boolean {
  const current = editor.getAttributes("link").href as string | undefined;
  const address = window.prompt(current ? "Link address (empty to remove the link)" : "Link address", current ?? "")?.trim();
  if (address === undefined) return true;
  if (!address) return editor.chain().focus().extendMarkRange("link").unsetLink().run();
  const href = linkTarget(address);
  if (!href) {
    window.alert("That isn't an address a link can have.");
    return true;
  }
  if (!current && editor.state.selection.empty) {
    return editor.chain().focus().insertContent({ type: "text", text: address, marks: [{ type: "link", attrs: { href } }] }).run();
  }
  return editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
}

const linkHref = (e: Editor) => e.getAttributes("link").href as string | undefined;

/** Each returns whether it did something. */
export const editorCommands = {
  bold: (e: Editor) => e.commands.toggleBold(),
  italic: (e: Editor) => e.commands.toggleItalic(),
  underline: (e: Editor) => e.commands.toggleUnderline(),
  strike: (e: Editor) => e.commands.toggleStrike(),
  code: (e: Editor) => e.commands.toggleCode(),
  link: editLink,
  removeLink: (e: Editor) => e.chain().extendMarkRange("link").unsetLink().run(),
  openLink: (e: Editor) => !!window.open(linkHref(e), "_blank", "noopener,noreferrer") || true,
  copyLink: (e: Editor) => !navigator.clipboard.writeText(linkHref(e)!).catch(() => {}) || true,
  clearFormatting: (e: Editor) => e.commands.unsetAllMarks(),
  paragraph: (e: Editor) => e.commands.setParagraph(),
  heading1: (e: Editor) => e.commands.toggleHeading({ level: 1 }),
  heading2: (e: Editor) => e.commands.toggleHeading({ level: 2 }),
  heading3: (e: Editor) => e.commands.toggleHeading({ level: 3 }),
  heading4: (e: Editor) => e.commands.toggleHeading({ level: 4 }),
  heading5: (e: Editor) => e.commands.toggleHeading({ level: 5 }),
  heading6: (e: Editor) => e.commands.toggleHeading({ level: 6 }),
  bulletList: (e: Editor) => e.commands.toggleBulletList(),
  orderedList: (e: Editor) => e.commands.toggleOrderedList(),
  taskList: (e: Editor) => e.commands.toggleTaskList(),
  blockquote: (e: Editor) => e.commands.toggleBlockquote(),
  codeBlock: (e: Editor) => e.commands.toggleCodeBlock(),
  horizontalRule: (e: Editor) => e.commands.setHorizontalRule(),
  hardBreak: (e: Editor) => e.commands.setHardBreak(),
  undo: (e: Editor) => e.commands.undo(),
  redo: (e: Editor) => e.commands.redo(),
  toggleTask,
  toggleFold: toggleFoldAtCursor,
  moveUp: (e: Editor) => move(e, -1),
  moveDown: (e: Editor) => move(e, 1),
  duplicate,
  remove,
};
export type EditorCommand = keyof typeof editorCommands;

const NEEDS: Partial<Record<EditorCommand, "link" | "taskItem">> = { removeLink: "link", openLink: "link", copyLink: "link", toggleTask: "taskItem" };

export function canEdit(name: EditorCommand): boolean {
  const editor = lastEditor();
  const needs = NEEDS[name];
  return !!editor && (!needs || editor.isActive(needs));
}

export function runEditorCommand(name: EditorCommand): void {
  const editor = lastEditor();
  if (!editor) return;
  if (!editor.view.hasFocus()) editor.view.focus();
  // Each command is a step of its own when undoing.
  if (name !== "undo" && name !== "redo") editor.view.dispatch(closeHistory(editor.state.tr));
  editorCommands[name](editor);
}
