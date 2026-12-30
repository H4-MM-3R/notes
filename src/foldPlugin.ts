// The same folding while writing. Folded headings are followed through edits by position; the
// cursor can't end up in folded text, because that unfolds it.
import { Extension, type Editor } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { covers, foldButton, foldedIds, headingIds, hiddenBlocks, saveFolded, type Outline } from "./folds";

/** Positions of the folded headings. */
type Folded = Set<number>;
const key = new PluginKey<{ folded: Folded; decorations: DecorationSet }>("folds");

const levelOf = (node: Node): number | null =>
  node.type.name === "horizontalRule" ? 0 : node.type.name === "heading" ? (node.attrs.level as number) : null;

function outline(doc: Node): { blocks: Outline[]; at: number[] } {
  const blocks: Outline[] = [];
  const at: number[] = [];
  doc.forEach((node, pos) => {
    blocks.push({ level: levelOf(node), text: node.textContent });
    at.push(pos);
  });
  return { blocks, at };
}

function decorate(doc: Node, folded: Folded): DecorationSet {
  const { blocks, at } = outline(doc);
  const hidden = hiddenBlocks(blocks, (i) => folded.has(at[i]));
  const found: Decoration[] = [];
  blocks.forEach((b, i) => {
    const pos = at[i];
    const end = pos + doc.child(i).nodeSize;
    if (hidden[i]) found.push(Decoration.node(pos, end, { class: "fold-hidden" }));
    if (!b.level || i + 1 >= blocks.length || !covers(blocks, i, i + 1)) return;
    const isFolded = folded.has(pos);
    if (isFolded) found.push(Decoration.node(pos, end, { class: "folded" }));
    found.push(Decoration.widget(pos + 1, (view, getPos) => {
      const button = foldButton(isFolded, b.text, () => {
        const now = getPos();
        if (now !== undefined) view.dispatch(toggle(view.state, now - 1));
      });
      button.contentEditable = "false";
      button.tabIndex = -1; // there is a command for the keyboard
      button.addEventListener("mousedown", (e) => e.preventDefault()); // the cursor stays
      return button;
    }, { side: -1, key: `fold-${isFolded}-${b.text}`, ignoreSelection: true, stopEvent: () => true }));
  });
  return DecorationSet.create(doc, found);
}

/** Index of the top-level block a position is in. */
const blockAt = (doc: Node, pos: number): number => doc.resolve(pos).index(0);

function toggle(state: EditorState, pos: number): Transaction {
  const folded = new Set(key.getState(state)!.folded);
  const tr = state.tr;
  if (!folded.delete(pos)) {
    folded.add(pos);
    // A cursor in what is being folded waits at the heading.
    const { blocks, at } = outline(state.doc);
    if (covers(blocks, at.indexOf(pos), blockAt(state.doc, state.selection.from))) tr.setSelection(TextSelection.create(tr.doc, pos + state.doc.nodeAt(pos)!.nodeSize - 1));
  }
  return tr.setMeta(key, folded);
}

/** What `folded` is without the headings that hide the block at `pos`, null if none does. */
function revealed(state: EditorState, pos: number): Folded | null {
  const { folded } = key.getState(state)!;
  if (!folded.size) return null;
  const { blocks, at } = outline(state.doc);
  const block = blockAt(state.doc, pos);
  const left = [...folded].filter((p) => !covers(blocks, at.indexOf(p), block));
  return left.length < folded.size ? new Set(left) : null;
}

/** `note` is what the folded headings are remembered under. */
export const Folding = (note: string) => {
  const remembered = (doc: Node) => {
    const { blocks, at } = outline(doc);
    const stored = foldedIds(note);
    const ids = headingIds(blocks);
    const folded = new Set(at.filter((_, i) => stored.has(ids[i] ?? "")));
    return { folded, decorations: decorate(doc, folded) };
  };
  return Extension.create({
    name: "folding",
    addProseMirrorPlugins: () => [
      new Plugin({
        key,
        state: {
          init: (_, { doc }) => remembered(doc),
          apply(tr, old) {
            const chosen = tr.getMeta(key) as Folded | undefined;
            if (!chosen && !tr.docChanged) return old;
            // A newer version of the note replaced the text: find the headings by name.
            if (!chosen && tr.getMeta("preventUpdate")) return remembered(tr.doc);
            // Follow the headings through the edit; one that was deleted or turned into text is gone.
            const folded = chosen ?? new Set([...old.folded].map((p) => tr.mapping.mapResult(p, 1)).filter((r) => !r.deletedAfter && tr.doc.nodeAt(r.pos)?.type.name === "heading").map((r) => r.pos));
            const { blocks, at } = outline(tr.doc);
            const ids = headingIds(blocks);
            if (chosen || old.folded.size) saveFolded(note, ids.filter((id, i): id is string => id !== null && folded.has(at[i])));
            return { folded, decorations: decorate(tr.doc, folded) };
          },
        },
        appendTransaction(_, __, state) {
          const open = state.selection.empty ? revealed(state, state.selection.from) : null;
          return open && state.tr.setMeta(key, open);
        },
        props: { decorations: (state) => key.getState(state)!.decorations },
      }),
    ],
  });
};

/** Bring an element of the editor into sight. */
export function revealInEditor({ view }: Editor, el: Element): void {
  const open = revealed(view.state, view.posAtDOM(el, 0));
  if (open) view.dispatch(view.state.tr.setMeta(key, open));
}

/** Fold or unfold the heading the cursor is under. */
export function toggleFoldAtCursor({ state, view }: Editor): boolean {
  if (!key.getState(state)) return false;
  const { blocks, at } = outline(state.doc);
  for (let i = blockAt(state.doc, state.selection.from); i >= 0; i--) {
    if (blocks[i]?.level === 0) return false; // below a rule, so under no heading
    if (blocks[i]?.level == null || i + 1 >= blocks.length || !covers(blocks, i, i + 1)) continue;
    view.dispatch(toggle(state, at[i]).scrollIntoView());
    return true;
  }
  return false;
}
