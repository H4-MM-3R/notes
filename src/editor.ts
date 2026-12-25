import { Editor, Extension } from "@tiptap/core";
import Placeholder from "@tiptap/extension-placeholder";
import { Markdown, MarkdownManager } from "@tiptap/markdown";
import type { Node } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import StarterKit from "@tiptap/starter-kit";
import { findTags, parseNote } from "./blocks";
import { h } from "./dom";

const starterKit = StarterKit.configure({
  link: { openOnClick: true, autolink: true, linkOnPaste: true },
  // Adds an empty paragraph after a final list, heading or code block: a blank line on
  // screen that the preview doesn't have, and blank lines in the saved note.
  trailingNode: false,
});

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
  JSON.stringify(parseNote(md).blocks.map((b) => [b.type, b.parent, b.haystack.trim(), b.tags]));

let manager: MarkdownManager | undefined;

/**
 * Whether the rich editor can load and save this markdown without losing anything. It has
 * no tables, task lists, images or footnotes, and would drop them on the first keystroke.
 */
export function survivesRichEditor(md: string): boolean {
  if (/^\s*(?:[-*+]|\d+[.)])\s+\[[ xX]\]\s/m.test(md)) return false; // task state isn't in the signature
  manager ??= new MarkdownManager({ extensions: [starterKit] });
  try {
    return signature(manager.serialize(manager.parse(md))) === signature(md);
  } catch {
    return false;
  }
}

export interface NoteEditor {
  rich: boolean;
  getText(): string;
  /** Replace the content with a newer version, keeping the cursor in place. */
  setText(md: string): void;
  focus(at?: "end" | { x: number; y: number }): void;
  destroy(): void;
}

interface EditorConfig {
  parent: HTMLElement;
  text: string;
  label: string;
  placeholder: string;
  onUpdate: () => void;
}

export const createEditor = (c: EditorConfig): NoteEditor =>
  survivesRichEditor(c.text) ? richEditor(c) : plainEditor(c);

/** Notes are stored as markdown but edited as rendered rich text. */
function richEditor({ parent, text, label, placeholder, onUpdate }: EditorConfig): NoteEditor {
  const editor = new Editor({
    element: parent,
    extensions: [starterKit, Markdown, TagColours, Placeholder.configure({ placeholder })],
    editorProps: { attributes: { "aria-label": label, role: "textbox", "aria-multiline": "true" } },
    content: text,
    contentType: "markdown",
    onUpdate,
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
      const { from, to } = editor.state.selection;
      editor
        .chain()
        .setMeta("addToHistory", false) // undo must not bring back a version sync replaced
        .setContent(md, { contentType: "markdown", emitUpdate: false })
        .setTextSelection({ from, to })
        .run();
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
    destroy: () => editor.destroy(),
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
    h("p", { className: "hint" }, "Editing as plain Markdown: this note has formatting the rich editor would lose."),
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
    destroy: () => parent.replaceChildren(),
  };
}
