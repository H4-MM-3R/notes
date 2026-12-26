type Child = Node | string | null | undefined | false;
type Props<K extends keyof HTMLElementTagNameMap> = Partial<Omit<HTMLElementTagNameMap[K], "style" | "dataset">> & {
  data?: Record<string, string>;
  attrs?: Record<string, string>;
};

/** h("button", { type: "button", onclick }, "Label") */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props<K> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  const { data, attrs, ...rest } = props;
  Object.assign(el, rest);
  if (data) Object.assign(el.dataset, data);
  for (const [k, v] of Object.entries(attrs ?? {})) el.setAttribute(k, v);
  el.append(...children.filter((c): c is Node | string => c != null && c !== false));
  return el;
}

export const button = (label: string, onclick: (e: MouseEvent) => void, className = ""): HTMLButtonElement =>
  h("button", { type: "button", className, onclick }, label);

/**
 * Make `parent` contain exactly `wanted`, without detaching nodes that stay: moving a node
 * would blur the editor inside it.
 */
export function reconcile(parent: Element, wanted: Element[]): void {
  const keep = new Set(wanted);
  for (const child of [...parent.children]) if (!keep.has(child)) child.remove();
  wanted.forEach((node, i) => {
    if (parent.children[i] !== node) parent.insertBefore(node, parent.children[i] ?? null);
  });
}

export function download(filename: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  h("a", { href: url, download: filename }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const downloadMarkdown = (filename: string, markdown: string): void => download(filename, markdown, "text/markdown");
