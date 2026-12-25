// Pasting into the scratchpad. The editor's own handling of plain text drops indentation and
// blank lines and takes markdown literally, which ruins code, terminal output and AI answers.
import { Extension, type JSONContent } from "@tiptap/core";
import type { MarkdownManager } from "@tiptap/markdown";
import { closeHistory } from "@tiptap/pm/history";
import { Plugin } from "@tiptap/pm/state";
import { survivesRichEditor } from "../editor";

const FENCE = /^ {0,3}(?:```|~~~)/m;
const LIST = /^(?:[-*+]|\d+[.)]) +\S/m;
const DIFF = /^(?:diff --git |@@ |\+\+\+ |--- \S)/m;
const MARKDOWN = [
  FENCE,
  LIST,
  /^#{2,6} +\S/m,
  /^# +\S.*\n\s*\n/m, // a single "# …" line followed by text is more likely a shell comment
  /^> +\S/m,
  /\*\*\S(?:.*?\S)?\*\*/,
  /\[[^\]\n]+\]\([^)\s]+\)/,
  /`[^`\n]+`/,
];

/** Indented lines, except below a list item where they are part of the list. */
export const looksLikeCode = (text: string): boolean =>
  !FENCE.test(text) && (DIFF.test(text) || (/^[ \t]+\S/m.test(text) && !LIST.test(text)));

export const looksLikeMarkdown = (text: string): boolean =>
  !looksLikeCode(text) && MARKDOWN.some((re) => re.test(text));

const codeBlock = (text: string): JSONContent[] => [{ type: "codeBlock", content: [{ type: "text", text }] }];

const plainText = (n: JSONContent): string =>
  n.type === "text" ? n.text! : n.type === "hardBreak" ? "\n" : (n.content ?? []).map(plainText).join("");

/** The text exactly as it is: paragraphs if those survive being saved, else a code block. */
function literal(text: string, manager: MarkdownManager): JSONContent[] {
  // A blank line separates paragraphs, each further one is an empty paragraph.
  const paragraphs = text.split(/(\n{2,})/).flatMap((part, i) => (i % 2 ? Array(part.length - 2).fill("") : [part]) as string[]);
  const saved = manager.parse(
    manager.serialize({ type: "doc", content: paragraphs.map((p) => ({ type: "paragraph", content: p ? [{ type: "text", text: p }] : [] })) }),
  ).content ?? [];
  const intact =
    saved.length === paragraphs.length &&
    saved.every((n, i) => n.type === "paragraph" && plainText(n).replace(/^\u00a0$/, "") === paragraphs[i]);
  return intact ? saved : codeBlock(text);
}

export function pastedContent(text: string, manager: MarkdownManager, asPlain: boolean): JSONContent[] {
  const clean = text.replace(/\r\n?/g, "\n").replace(/^\n+|\s+$/g, "");
  if (!asPlain && looksLikeCode(clean)) return codeBlock(clean);
  if (!asPlain && looksLikeMarkdown(clean) && survivesRichEditor(clean)) return manager.parse(clean).content ?? [];
  return literal(clean, manager);
}

/** `onUnsupported` is told when images or files in the clipboard could not be kept. */
export const CapturePaste = (onUnsupported: () => void) =>
  Extension.create({
    name: "capturePaste",
    priority: 1000,
    addProseMirrorPlugins() {
      const { editor } = this;
      let asPlain = false;
      return [
        new Plugin({
          props: {
            handleKeyDown(_, e) {
              asPlain = (e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "v";
              return false;
            },
            handlePaste(view, e) {
              const plain = asPlain;
              asPlain = false;
              const data = e.clipboardData;
              if (!data) return false;
              const text = data.getData("text/plain");
              const html = plain ? "" : data.getData("text/html");
              if (data.files.length || /<img\b/i.test(html)) onUnsupported();
              if (!text && !html) return data.files.length > 0;
              // Web pages and VS Code are handled well already, and code blocks take text as it is.
              if (html || !text.trim() || data.getData("vscode-editor-data")) return false;
              const { $from, $to } = view.state.selection;
              if ($from.parent.type.spec.code && $from.sameParent($to)) return false;
              const nodes = pastedContent(text, editor.markdown!, plain);
              const inline = nodes.length === 1 && nodes[0].type === "paragraph";
              return editor
                .chain()
                .command(({ tr }) => !!closeHistory(tr)) // a paste is always undone on its own
                .insertContent(inline ? nodes[0].content! : nodes)
                .scrollIntoView()
                .run();
            },
            handleDrop(_, e) {
              if (!e.dataTransfer?.files.length) return false;
              onUnsupported(); // and don't let the browser navigate to the file
              e.preventDefault();
              return true;
            },
          },
        }),
      ];
    },
  });
