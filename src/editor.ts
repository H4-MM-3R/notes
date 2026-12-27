import { Editor, Extension, InputRule, PasteRule, type AnyExtension } from "@tiptap/core";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import Placeholder from "@tiptap/extension-placeholder";
import { Markdown, MarkdownManager } from "@tiptap/markdown";
import { Marked, type marked } from "marked";
import { Fragment, NodeRange, type Node } from "@tiptap/pm/model";
import { Plugin, Selection, TextSelection, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import StarterKit from "@tiptap/starter-kit";
import { findTags, parseNote } from "./blocks";
import { h } from "./dom";
import { Folding, revealInEditor } from "./foldPlugin";
import { linkTarget, setFocused, unsetFocused } from "./editorCommands";

// TaskList looks through all of the remaining text at every block. Only let it when there is a task.
const taskTokenizer = TaskList.config.markdownTokenizer!;
const QuickTaskList = TaskList.extend({
  markdownTokenizer: {
    ...taskTokenizer,
    tokenize: (src, tokens, lexer) => (/^\s*[-+*]\s+\[[ xX]\]\s/.test(src) ? taskTokenizer.tokenize(src, tokens, lexer) : undefined),
  },
});

const base: AnyExtension[] = [
  StarterKit.configure({
    link: { openOnClick: true, autolink: true, linkOnPaste: true },
    // Adds an empty paragraph after a final list, heading or code block: a blank line on
    // screen that the preview doesn't have, and blank lines in the saved note.
    trailingNode: false,
  }),
  QuickTaskList,
  TaskItem.configure({ nested: true, a11y: { checkboxLabel: (item) => item.firstChild?.textContent || "Task" } }),
];

function tagDecorations(doc: Node): DecorationSet {
  const found: Decoration[] = [];
  doc.descendants((block, pos) => {
    if (!block.isTextblock) return true;
    if (block.type.spec.code) return false;
    let text = "";
    let mask = "";
    block.forEach((child) => {
      const plain = child.isText && !child.marks.some((m) => m.type.name === "code" || m.type.name === "link");
      const chars = child.text ?? " ".repeat(child.nodeSize);
      text += chars;
      mask += (plain ? "t" : "x").repeat(chars.length);
    });
    for (const t of findTags({ text, mask })) {
      found.push(Decoration.inline(pos + 1 + t.start, pos + 1 + t.end, { class: "tag" }));
    }
    return false;
  });
  return DecorationSet.create(doc, found);
}

/** Colours tags as in the preview. They stay plain text, so clicking places the cursor. */
const TagColours = Extension.create({
  name: "tagColours",
  addProseMirrorPlugins: () => [
    new Plugin<DecorationSet>({
      state: {
        init: (_, state) => tagDecorations(state.doc),
        apply: (tr, old) => (tr.docChanged ? tagDecorations(tr.doc) : old),
      },
      props: {
        decorations(state) {
          return this.getState(state);
        },
      },
    }),
  ],
});

/** What a note says, ignoring markdown spelling differences such as "*" vs "-" bullets. */
const signature = (md: string): string =>
  JSON.stringify(parseNote(md).blocks.map((b) => [b.type, b.parent, b.haystack.trim(), b.tags, b.checked]));

/** Every editor adds its syntax to its parser. On the shared one that piles up and slows parsing. */
const ownParser = () => new Marked() as unknown as typeof marked;

let manager: MarkdownManager | undefined;

/**
 * Whether the rich editor can load and save this markdown without losing anything. It has
 * no tables, numbered tasks, images or footnotes, and would drop them on the first keystroke.
 */
export function survivesRichEditor(md: string): boolean {
  if (/^[\s>]*\d+[.)]\s+\[[ xX]\]\s/m.test(md)) return false; // they would lose their numbers
  manager ??= new MarkdownManager({ extensions: base, marked: ownParser() });
  try {
    return signature(manager.serialize(manager.parse(md))) === signature(md);
  } catch {
    return false;
  }
}

// [text](address), where the address may contain pairs of parentheses. Not ![image](…).
const MARKDOWN_LINK = String.raw`(?<!!)\[([^\[\]]+)\]\(((?:[^\s()]|\([^\s()]*\))+)\)`;

/** Turns [text](address) into a link when it is typed or pasted. The Link extension can't. */
const MarkdownLinks = Extension.create({
  name: "markdownLinks",
  priority: 1001, // before Link, which would link the bare address in it
  addInputRules: () => [new InputRule({ find: new RegExp(`${MARKDOWN_LINK}$`), handler: toLink })],
  addPasteRules: () => [new PasteRule({ find: new RegExp(MARKDOWN_LINK, "g"), handler: toLink })],
});

function toLink({ state, range, match }: { state: EditorState; range: { from: number; to: number }; match: RegExpMatchArray }): void | null {
  const href = linkTarget(match[2]);
  if (!href) return null;
  const link = state.schema.marks.link;
  const marks = link.create({ href }).addToSet(state.doc.resolve(range.from).marks());
  state.tr.replaceWith(range.from, range.to, state.schema.text(match[1], marks)).removeStoredMark(link); // what follows is plain again
}

/**
 * Typing "[ ] " or "[x] " at the start of a list item turns that item into a task. TaskItem's
 * own rule would put a task list inside the item instead.
 */
const TaskFromListItem = Extension.create({
  name: "taskFromListItem",
  priority: 1001,
  addInputRules: () => [
    new InputRule({
      find: /^\[([ xX]?)\] $/,
      handler({ state, range, match }) {
        const { tr, schema } = state;
        const $from = state.doc.resolve(range.from);
        const item = $from.node(-1);
        if (item?.type.name !== "listItem" || $from.index(-1) !== 0) return null;
        const list = $from.node(-2);
        const at = $from.index(-2);
        tr.delete(range.from, range.to);
        const content = tr.doc.resolve(range.from).node(-1).content;
        const items = Array.from({ length: list.childCount }, (_, i) => list.child(i));
        const task = schema.nodes.taskItem.create({ checked: match[1].toLowerCase() === "x" }, content);
        const before = items.slice(0, at);
        const parts = [
          ...(before.length ? [list.copy(Fragment.from(before))] : []),
          schema.nodes.taskList.create(null, task),
          ...(at < items.length - 1 ? [list.copy(Fragment.from(items.slice(at + 1)))] : []),
        ];
        const start = $from.before(-2);
        tr.replaceWith(start, start + tr.doc.nodeAt(start)!.nodeSize, parts);
        // Into the task's first paragraph: past the list before it, then list, item, paragraph.
        tr.setSelection(TextSelection.create(tr.doc, start + (before.length ? parts[0].nodeSize : 0) + 3));
      },
    }),
  ],
});

/**
 * The positions to delete to take out a selection: whole blocks when it covers their text,
 * so that removing a paragraph or list item doesn't leave an empty one.
 */
function removal(doc: Node, from: number, to: number): { from: number; to: number } {
  const $from = doc.resolve(from);
  let $to = doc.resolve(to);
  // Selecting a line with a triple click ends at the start of the next one.
  if ($to.parentOffset === 0 && $to.depth > 0 && $to.before() > from) $to = Selection.near(doc.resolve($to.before()), -1).$to;
  let range = $from.blockRange($to);
  if (!range || $from.parentOffset > 0 || $to.parentOffset < $to.parent.content.size) return { from, to: $to.pos };
  while (range.depth > 0 && range.startIndex === 0 && range.endIndex === range.parent.childCount) {
    range = new NodeRange($from, $to, range.depth - 1);
  }
  return { from: range.start, to: range.end };
}

export interface NoteEditor {
  rich: boolean;
  getText(): string;
  /** Replace the content with a newer version, keeping the cursor in place. */
  setText(md: string): void;
  focus(at?: "end" | { x: number; y: number }): void;
  destroy(): void;
  /** Unfold whatever hides an element of the text. */
  reveal(el: Element): void;
  /** The selected markdown, or everything. Null when nothing is selected. */
  take(all: boolean): Taken | null;
}

export interface Taken {
  markdown: string;
  /** The markdown left once it is removed. */
  remaining: string;
  /** Whether the text is still what it was. */
  isCurrent(): boolean;
  /** Take it out of the editor, without reporting an update. Only while isCurrent(). */
  remove(): void;
}

interface EditorConfig {
  parent: HTMLElement;
  text: string;
  label: string;
  placeholder: string;
  onUpdate: () => void;
  /** What folded headings are remembered under. */
  note: string;
  extensions?: AnyExtension[];
}

export const createEditor = (c: EditorConfig): NoteEditor =>
  survivesRichEditor(c.text) ? richEditor(c) : plainEditor(c);

/**
 * Replace only the part of the document that differs, so the cursor and the undo history stay
 * intact when a task elsewhere in the note is checked. False if that didn't work out.
 */
function replaceChanged(editor: Editor, md: string): boolean {
  const old = editor.state.doc;
  try {
    const wanted = editor.schema.nodeFromJSON(editor.markdown!.parse(md));
    wanted.check();
    const start = old.content.findDiffStart(wanted.content);
    if (start === null) return true;
    let { a, b } = old.content.findDiffEnd(wanted.content)!;
    const overlap = start - Math.min(a, b);
    if (overlap > 0) [a, b] = [a + overlap, b + overlap];
    const tr = editor.state.tr.replace(start, a, wanted.slice(start, b));
    if (!tr.doc.eq(wanted)) return false;
    editor.view.dispatch(tr.setMeta("addToHistory", false).setMeta("preventUpdate", true).setMeta("preventAutolink", true));
    return true;
  } catch {
    return false; // an empty document, or a change that can't be expressed this way
  }
}

/** Notes are stored as markdown but edited as rendered rich text. */
function richEditor({ parent, text, label, placeholder, onUpdate, note, extensions = [] }: EditorConfig): NoteEditor {
  const editor = new Editor({
    element: parent,
    extensions: [...base, Markdown.configure({ marked: ownParser() }), MarkdownLinks, TaskFromListItem, TagColours, Placeholder.configure({ placeholder }), Folding(note), ...extensions],
    editorProps: { attributes: { "aria-label": label, role: "textbox", "aria-multiline": "true" } },
    content: text,
    contentType: "markdown",
    onUpdate,
    // If the note changed while the focus was elsewhere, the browser has no cursor here any
    // more and typing would go nowhere.
    onFocus: ({ editor }) => {
      setFocused(editor);
      if (!editor.view.dom.contains(getSelection()?.anchorNode ?? null)) editor.view.focus();
    },
  });
  // The editor respells some markdown. If the document is back to where it started, return
  // the original source so opening, typing and undoing never rewrites a note.
  let source = text;
  const current = () => editor.getMarkdown().trimEnd();
  let baseline = current();
  return {
    rich: true,
    getText() {
      return current() === baseline ? source : editor.getMarkdown();
    },
    setText(md) {
      if (!replaceChanged(editor, md)) {
        const { from, to } = editor.state.selection;
        editor
          .chain()
          .setMeta("addToHistory", false) // undo must not bring back a version sync replaced
          .setContent(md, { contentType: "markdown", emitUpdate: false })
          .setTextSelection({ from, to })
          .run();
      }
      source = md;
      baseline = current();
    },
    focus(at) {
      const hit = typeof at === "object" ? editor.view.posAtCoords({ left: at.x, top: at.y }) : null;
      if (at) editor.commands.setTextSelection(hit ? hit.pos : editor.state.doc.content.size);
      // Not commands.focus(): it waits a frame, losing keys typed right away, and iOS only
      // opens the keyboard when focus happens inside the tap itself.
      editor.view.focus();
    },
    reveal: (el) => revealInEditor(editor, el),
    destroy() {
      unsetFocused(editor);
      editor.destroy();
    },
    take(all) {
      const { doc, selection } = editor.state;
      if (!all && selection.empty) return null;
      const { from, to } = all ? { from: 0, to: doc.content.size } : selection;
      const gone = all ? { from, to } : removal(doc, from, to);
      const cut = () => editor.state.tr.delete(gone.from, gone.to);
      const serialize = (d: Node) => editor.markdown!.serialize(d.toJSON());
      return {
        markdown: all ? this.getText() : serialize(doc.cut(from, to)),
        remaining: all ? "" : serialize(cut().doc),
        isCurrent: () => editor.state.doc.eq(doc),
        remove: () => editor.view.dispatch(cut().setMeta("preventUpdate", true)),
      };
    },
  };
}

function plainEditor({ parent, text, label, onUpdate }: EditorConfig): NoteEditor {
  const area = h("textarea", { value: text, className: "plain-editor", attrs: { "aria-label": label } });
  const fit = () => {
    area.style.height = "auto";
    area.style.height = `${area.scrollHeight}px`;
  };
  area.addEventListener("input", () => {
    fit();
    onUpdate();
  });
  parent.append(
    h("p", { className: "hint" }, "Editing as plain Markdown: this text has formatting the rich editor would lose."),
    area,
  );
  requestAnimationFrame(fit);
  // A textarea reports \r\n as \n; only report a change if there is one.
  const loaded = { source: text, value: area.value };
  return {
    rich: false,
    getText: () => (area.value === loaded.value ? loaded.source : area.value),
    setText(md) {
      const { selectionStart, selectionEnd } = area;
      area.value = loaded.source = md;
      loaded.value = area.value;
      area.setSelectionRange(selectionStart, selectionEnd);
      fit();
    },
    focus(at) {
      area.focus({ preventScroll: true });
      if (at === "end") area.setSelectionRange(area.value.length, area.value.length);
    },
    reveal: () => {},
    destroy: () => parent.replaceChildren(),
    take(all) {
      const { value } = area;
      const [from, to] = all ? [0, value.length] : [area.selectionStart, area.selectionEnd];
      if (!all && from === to) return null;
      return {
        markdown: all ? this.getText() : value.slice(from, to),
        remaining: value.slice(0, from) + value.slice(to),
        isCurrent: () => area.value === value,
        remove() {
          area.setRangeText("", from, to, "start");
          fit();
        },
      };
    },
  };
}
