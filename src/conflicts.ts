import { button, h } from "./dom";
import { renderNote } from "./render";
import { dropConflict, type Conflict } from "./storage";

/** Versions that lost a conflict, each with a way to add it back or delete it. */
export function conflictNotices(conflicts: Conflict[], what: string, add: string, onAdd: (c: Conflict) => void, onDropped: () => void): HTMLElement[] {
  return conflicts.map((c) =>
    h("details", { className: "conflict", open: true },
      h("summary", {}, `Another version of ${what} was kept (edited ${new Date(c.updatedAt).toLocaleString()})`),
      h("div", { className: "preview" }, renderNote(c.text)),
      h("div", { className: "row" },
        button(add, () => onAdd(c)),
        button("Delete this version", () => {
          if (!confirm("Delete the kept version? This can't be undone.")) return;
          dropConflict(c.key);
          onDropped();
        }),
      ),
    ),
  );
}
