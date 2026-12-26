// The keyboard shortcuts window: find a command, run it, or give it another key.
import { button, download, h } from "../dom";
import { chordKeys, chordOf, chordText, chordWarning, heldModifiers, spokenChord } from "./chord";
import { FIXED_KEYS } from "./commands";
import { CATEGORIES, type Command, type ImportPlan, type Keymap, type Place } from "./keymap";

const keycaps = (chord: string) =>
  h("span", { className: "keys" }, h("span", { className: "visually-hidden" }, spokenChord(chord)), ...chordKeys(chord).map((k) => h("kbd", { attrs: { "aria-hidden": "true" } }, k)));

/** Writes modifiers the way the list does, so "Control + b" and "option" find something. */
const normalize = (text: string): string =>
  text.toLowerCase().replace(/\bcontrol\b/g, "ctrl").replace(/\bcommand\b/g, "cmd").replace(/\boption\b/g, "alt").replace(/\s*\+\s*/g, "+");

export class KeymapDialog {
  readonly el: HTMLDialogElement;
  private search = h("input", { type: "search", placeholder: "Search actions or shortcuts…", attrs: { "aria-label": "Search actions or shortcuts" } });
  private list = h("div", { className: "keymap-list" });
  private message = h("div", { className: "keymap-message", attrs: { role: "status" } });
  private file = h("input", { type: "file", accept: ".json,application/json", hidden: true });
  /** The command getting a new key. */
  private recording: string | null = null;
  /** Where the user came from: what runs from here has to make sense there. */
  private from: Place = "timeline";

  constructor(private keymap: Keymap, private place: () => Place) {
    this.el = h("dialog", { className: "keymaps", attrs: { "aria-label": "Keyboard shortcuts" } },
      h("div", { className: "row" }, h("h2", {}, "Keyboard shortcuts"), h("span", { className: "spacer" }), button("Close", () => this.el.close())),
      this.search,
      this.message,
      this.list,
      h("div", { className: "row" },
        button("Export", () => download("keymaps.json", keymap.export(), "application/json")),
        button("Import…", () => this.file.click()),
        h("span", { className: "spacer" }),
        button("Reset all", () => this.resetAll())),
      this.file,
    );
    this.search.addEventListener("input", () => {
      this.recording = null;
      this.render();
    });
    this.search.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      e.preventDefault(); // the browser would only clear the field
      this.el.close();
    });
    this.el.addEventListener("click", (e) => {
      if (e.target === this.el) this.el.close();
    });
    this.el.addEventListener("close", () => (this.recording = null));
    this.file.addEventListener("change", async () => {
      const text = await this.file.files?.[0]?.text();
      this.file.value = "";
      if (text !== undefined) this.showImport(this.keymap.planImport(text));
    });
    keymap.onChange(() => {
      if (this.el.open) this.render();
    });
  }

  show(): void {
    if (this.el.open) return;
    this.from = this.place();
    this.recording = null;
    this.search.value = "";
    this.message.replaceChildren();
    this.render();
    this.el.showModal();
    this.list.scrollTop = 0;
    this.search.focus();
  }

  // ---------- list ----------

  private render(): void {
    const words = normalize(this.search.value).split(/\s+/).filter(Boolean);
    const finds = (texts: (string | undefined)[], chords: string[]) => {
      const text = normalize([...texts, ...chords.flatMap((c) => [chordKeys(c, false).join("+"), chordKeys(c, false).join(" "), chordText(c), c])].join("\n").replace(/Win/g, "Cmd Win"));
      return words.every((w) => text.includes(w));
    };
    const sections = CATEGORIES.flatMap((category) => {
      const rows = [
        ...this.keymap.commands
          .filter((c) => c.category === category && finds([c.label, c.description, category], [this.keymap.binding(c.id), ...this.keymap.extras(c.id)].filter((x) => x !== null)))
          .map((c) => (this.recording === c.id ? this.recorder(c) : this.row(c))),
        ...FIXED_KEYS.filter((f) => f.category === category && finds([f.label, category, "built in"], f.keys)).map((f) =>
          h("li", { className: "keymap-row" }, h("span", { className: "keymap-label" }, f.label), h("span", { className: "chords" }, ...f.keys.map(keycaps)), h("span", { className: "hint" }, "Built in"))),
      ];
      return rows.length ? [h("section", {}, h("h3", {}, category), h("ul", {}, ...rows))] : [];
    });
    this.list.replaceChildren(...(sections.length ? sections : [h("p", { className: "hint" }, "No action matches. Try another word, or a key like “ctrl+k”.")]));
  }

  private row(c: Command): HTMLElement {
    const chord = this.keymap.binding(c.id);
    const canRun = this.keymap.worksIn(c, this.from);
    const run = button(c.label, () => this.run(c), "keymap-run");
    run.disabled = !canRun;
    run.title = canRun ? "Run this now" : "Not available where you came from";
    const edit = button(chord ? "Edit" : "Assign", () => this.record(c.id), "link");
    edit.setAttribute("aria-label", `${chord ? "Edit" : "Assign"} the shortcut of ${c.label}`);
    return h("li", { className: "keymap-row", data: { command: c.id } },
      h("span", { className: "keymap-label" }, run, c.description && h("span", { className: "hint" }, c.description)),
      h("span", { className: "chords" },
        this.keymap.isCustom(c.id) && h("span", { className: "hint" }, "Changed"),
        ...(chord ? [chord, ...this.keymap.extras(c.id)].map(keycaps) : [h("span", { className: "hint" }, "Not assigned")])),
      edit);
  }

  private run(c: Command): void {
    this.el.close(); // gives the focus back to the text
    c.run();
  }

  private say(...content: (string | Node)[]): void {
    this.message.replaceChildren(...content);
  }

  /** Show the list again with the focus on a command's button. */
  private done(id: string, text: string): void {
    this.recording = null;
    this.render();
    this.say(text);
    this.list.querySelector<HTMLElement>(`[data-command="${id}"] .link`)?.focus();
  }

  // ---------- choosing a key ----------

  private record(id: string): void {
    this.recording = id;
    this.message.replaceChildren();
    this.render();
    this.list.querySelector<HTMLElement>(".recorder")?.focus();
  }

  private recorder(c: Command): HTMLElement {
    const { keymap } = this;
    const current = keymap.binding(c.id);
    let chosen: string | null = null;

    const shown = h("span", {}, "Press a new key combination…");
    const field = h("div", { className: "recorder", tabIndex: 0, attrs: { role: "textbox", "aria-label": `New shortcut for ${c.label}. Press the keys, or Escape to cancel.` } }, shown);
    const note = h("p", { className: "hint", attrs: { role: "status" } });
    const save = button("Save", () => this.assign(c, chosen!), "primary");
    save.disabled = true;

    const choose = (chord: string) => {
      const problem = keymap.problem(c.id, chord);
      const conflicts = problem ? [] : keymap.conflicts(c.id, chord);
      chosen = problem ? null : chord;
      shown.replaceChildren(keycaps(chord));
      save.disabled = chosen === null;
      save.textContent = conflicts.length ? "Reassign" : "Save";
      note.classList.toggle("error", !!problem || conflicts.length > 0);
      note.textContent = problem
        ?? (conflicts.length ? `${chordText(chord)} is assigned to ${conflicts.map((x) => `“${x.label}”`).join(" and ")}. Reassign takes it away there; or press another combination.` : null)
        ?? chordWarning(chord) ?? "";
    };
    field.addEventListener("keydown", (e) => {
      if (e.key === "Tab" && !e.ctrlKey && !e.altKey && !e.metaKey) return; // on to the buttons
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape" && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) return this.done(c.id, "");
      const chord = chordOf(e);
      if (chord) choose(chord);
      else if (chosen === null) shown.replaceChildren(...heldModifiers(e).map((m) => h("kbd", {}, chordKeys(m)[0])), " …");
    });
    field.addEventListener("keyup", () => {
      if (chosen === null && !note.textContent) shown.textContent = "Press a new key combination…";
    });

    return h("li", { className: "keymap-recording", data: { command: c.id } },
      h("div", { className: "row" }, h("strong", {}, c.label), h("span", { className: "spacer" }), h("span", { className: "hint" }, "Now: "), current ? keycaps(current) : h("span", { className: "hint" }, "Not assigned")),
      field,
      note,
      h("p", { className: "hint" }, "Combinations that your browser or system keeps for itself can't be recorded."),
      h("div", { className: "row" },
        button("Cancel", () => this.done(c.id, "")),
        save,
        h("span", { className: "spacer" }),
        ...(current ? [button("Remove", () => this.assign(c, null), "link")] : []),
        ...(keymap.isCustom(c.id) ? [button(`Default${c.binding ? ` (${chordText(c.binding)})` : ""}`, () => (c.binding ? choose(c.binding) : this.assign(c, null)), "link")] : [])));
  }

  private assign(c: Command, chord: string | null): void {
    const taken = chord ? this.keymap.conflicts(c.id, chord) : [];
    if (!this.keymap.assign(c.id, chord)) return this.done(c.id, "Could not save. Nothing was changed.");
    this.done(c.id, chord
      ? `${c.label} is now ${chordText(chord)}.${taken.length ? ` ${taken.map((x) => x.label).join(" and ")} has no shortcut any more.` : ""}`
      : `${c.label} has no shortcut any more.`);
  }

  private resetAll(): void {
    if (!confirm("Restore all default shortcuts?\n\nYour own assignments will be removed. Notes and other settings stay as they are.")) return;
    this.recording = null;
    this.say(this.keymap.resetAll() ? "All shortcuts are back to their defaults." : "Could not save. Nothing was changed.");
    this.render();
  }

  // ---------- import ----------

  private showImport(plan: ImportPlan | string): void {
    if (typeof plan === "string") return this.say(h("span", { className: "error" }, `Nothing was imported. ${plan}`));
    const ignored = plan.unknown.length ? h("p", { className: "hint" }, `Not known in this version, and without effect: ${plan.unknown.join(", ")}.`) : "";
    if (!plan.changes.length) return this.say("This file changes nothing.", ignored);
    const name = (chord: string | null) => (chord ? chordText(chord) : "none");
    this.say(
      h("p", {}, `This file changes ${plan.changes.length} ${plan.changes.length === 1 ? "shortcut" : "shortcuts"}, and replaces your own assignments:`),
      h("ul", {}, ...plan.changes.map((c) => h("li", {}, `${c.command.label}: ${name(c.from)} → ${name(c.to)}`))),
      ignored,
      h("div", { className: "row" },
        button("Import", () => this.say(this.keymap.applyImport(plan) ? "Shortcuts imported." : "Could not save. Nothing was changed."), "primary"),
        button("Cancel", () => this.say())),
    );
  }
}

/** Shortcut texts in the page's own tooltips and menus, always the current ones. */
export function showHints(keymap: Keymap): void {
  for (const el of document.querySelectorAll<HTMLElement>("[data-command]:not(li)")) {
    const chord = keymap.binding(el.dataset.command!);
    const name = (el.dataset.name ??= el.title);
    if (name) el.title = chord ? `${name} — ${chordText(chord)}` : name;
    const key = el.querySelector("kbd");
    if (key) key.textContent = chord ? chordText(chord) : "";
    if (chord) el.setAttribute("aria-keyshortcuts", spokenChord(chord).replace(/Command/, "Meta").replace(/Option/, "Alt").split(" ").join("+"));
    else el.removeAttribute("aria-keyshortcuts");
  }
}
