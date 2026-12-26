import { beforeEach, describe, expect, it } from "vitest";
import { chordKeys, chordOf, chordProblem, chordText, chordWarning, heldModifiers, parseChord, spokenChord } from "../../src/keymaps/chord";
import { appCommands, FIXED_KEYS, type App } from "../../src/keymaps/commands";
import { Keymap, KEYMAP_KEY, type Command } from "../../src/keymaps/keymap";
import { MemoryStorage } from "../fakes";

const press = (key: string, code: string, mods = "", extra = {}) =>
  ({ key, code, ctrlKey: mods.includes("c"), metaKey: mods.includes("m"), altKey: mods.includes("a"), shiftKey: mods.includes("s"), isComposing: false, ...extra });

describe("combinations", () => {
  it("have one written form", () => {
    for (const t of ["Mod+Shift+K", "shift+mod+k", "Control + Shift + k", "ctrl+SHIFT+K"]) expect(parseChord(t, false)).toBe("Mod+Shift+K");
    expect([parseChord("cmd+b", true), parseChord("ctrl+b", true), parseChord("cmd+b", false)]).toEqual(["Mod+B", "Ctrl+B", "Meta+B"]);
    expect(["option+down", "esc", "f5", "ctrl+space", "ctrl++", "alt+é", "Mod+."].map((t) => parseChord(t, false))).toEqual(
      ["Alt+ArrowDown", "Escape", "F5", "Mod+Space", "Mod++", "Alt+É", "Mod+."]);
    for (const bad of ["", "Mod", "Foo+B", "Mod+Mod+B", "Mod+AB", "F25", "B+Mod"]) expect([bad, parseChord(bad, false)]).toEqual([bad, null]);
  });
  it("come from key presses, by what the key says", () => {
    expect(chordOf(press("b", "KeyB", "c"), false)).toBe("Mod+B");
    expect(chordOf(press("B", "KeyB", "cs"), false)).toBe("Mod+Shift+B");
    expect(chordOf(press("b", "KeyB", "m"), true)).toBe("Mod+B");
    expect(chordOf(press("b", "KeyB", "c"), true)).toBe("Ctrl+B");
    expect(chordOf(press("z", "KeyY", "c"), false)).toBe("Mod+Z"); // a German keyboard
    expect(chordOf(press("я", "KeyZ", "c"), false)).toBe("Mod+Z"); // a Russian one
    expect(chordOf(press("ArrowDown", "ArrowDown", "a"), false)).toBe("Alt+ArrowDown");
    expect(chordOf(press(" ", "Space", "c"), false)).toBe("Mod+Space");
    expect(chordOf(press("F2", "F2"), false)).toBe("F2");
  });
  it("don't depend on what Shift or Alt make of a key", () => {
    expect(chordOf(press(">", "Period", "cs"), false)).toBe("Mod+Shift+.");
    expect(chordOf(press("*", "Digit8", "cs"), false)).toBe("Mod+Shift+8");
    expect(chordOf(press("¡", "Digit1", "a"), true)).toBe("Alt+1");
    expect(chordOf(press("Dead", "KeyN", "a"), true)).toBe("Alt+N");
    expect(chordOf(press("†", "KeyT", "a"), true)).toBe("Alt+T");
  });
  it("aren't there while composing, typing with AltGr, or holding modifiers", () => {
    expect(chordOf(press("Shift", "ShiftLeft", "s"), false)).toBeNull();
    expect(heldModifiers(press("Shift", "ShiftLeft", "cs"), false)).toEqual(["Mod", "Shift"]);
    expect(chordOf(press("a", "KeyA", "c", { isComposing: true }), false)).toBeNull();
    expect(chordOf(press("@", "KeyQ", "ca", { getModifierState: () => true }), false)).toBeNull();
    expect(chordOf(press("Dead", "Quote"), false)).toBeNull();
  });
  it("are shown the way the platform does", () => {
    expect(chordText("Mod+Shift+.", false)).toBe("Ctrl Shift .");
    expect(chordText("Mod+Alt+ArrowUp", true)).toBe("⌘⌥↑");
    expect(chordKeys("Mod++", false)).toEqual(["Ctrl", "+"]);
    expect(spokenChord("Mod+Shift+K", true)).toBe("Command Shift K");
  });
  it("must not get in the way of typing", () => {
    expect(chordProblem("J", true)).toContain("typing");
    expect(chordProblem("J", false)).toBeNull();
    expect(chordProblem("Shift+J", true)).toContain("typing");
    expect(chordProblem("Tab", false)).toBeTruthy();
    expect(chordProblem("F2", true)).toBeNull();
    expect(chordWarning("Mod+W")).toContain("never reach");
    expect(chordWarning("Mod+B")).toBeNull();
  });
});

describe("keymap", () => {
  let store: MemoryStorage;
  let ran: string[];
  let off: Set<string>;
  const command = (id: string, scope: Command["scope"], binding: string | null, more: Partial<Command> = {}): Command =>
    ({ id, label: id, category: "Utilities", scope, binding, run: () => void ran.push(id), isEnabled: () => !off.has(id), ...more });
  const COMMANDS = () => [
    command("bold", "editor", "Mod+B"),
    command("break", "editor", "Shift+Enter", { also: [{ chord: "Mod+Enter" }] }),
    command("today", "global", "Alt+N", { also: [{ chord: "Mod+Enter", scope: "page" }] }),
    command("list", "todos", null),
    command("topic", "sections", "Alt+J"),
    command("pad", "anywhere", "Mod+Shift+."),
    command("month", "calendar", null),
  ];
  const make = () => new Keymap(COMMANDS());
  const at = (k: Keymap, chord: string, place: Parameters<Keymap["resolve"]>[1]) => k.resolve(chord, place)?.id ?? null;
  const stored = () => JSON.parse(store.getItem(KEYMAP_KEY) ?? "null");

  beforeEach(() => {
    Object.assign(globalThis, { localStorage: (store = new MemoryStorage()) });
    ran = [];
    off = new Set();
  });

  it("runs commands only where they belong", () => {
    const k = make();
    expect([at(k, "Mod+B", "noteEditor"), at(k, "Mod+B", "padEditor"), at(k, "Mod+B", "todos"), at(k, "Mod+B", "field"), at(k, "Mod+B", "search")]).toEqual(["bold", "bold", null, null, null]);
    expect([at(k, "Mod+Enter", "noteEditor"), at(k, "Mod+Enter", "topics")]).toEqual(["break", "today"]);
    expect([at(k, "Alt+J", "topics"), at(k, "Alt+J", "timeline")]).toEqual(["topic", null]);
    expect([at(k, "Mod+Shift+.", "search"), at(k, "Alt+N", "search"), at(k, "Alt+N", "dialog"), at(k, "Alt+N", "noteEditor")]).toEqual(["pad", null, null, "today"]);
    off.add("bold");
    expect(at(k, "Mod+B", "noteEditor")).toBeNull();
  });
  it("sees conflicts where scopes meet, and only there", () => {
    const k = make();
    const ids = (id: string, chord: string) => k.conflicts(id, chord).map((c) => c.id);
    expect(ids("today", "Mod+B")).toEqual(["bold"]);
    expect(ids("list", "Mod+B")).toEqual([]); // no place in common
    expect(ids("list", "Alt+J")).toEqual(["topic"]);
    expect(ids("pad", "Mod+Enter")).toEqual(["break", "today"]);
    expect(ids("bold", "Mod+B")).toEqual([]);
  });
  it("stores only what is different, and takes a key from others when told to", () => {
    const k = make();
    k.assign("today", "Mod+B");
    expect([k.binding("today"), k.binding("bold"), k.extras("today")]).toEqual(["Mod+B", null, []]);
    expect(stored()).toEqual({ schemaVersion: 1, overrides: { today: "Mod+B", bold: null } });
    expect(at(k, "Mod+B", "noteEditor")).toBe("today");
    expect([at(make(), "Mod+B", "noteEditor"), at(make(), "Alt+N", "topics")]).toEqual(["today", null]); // after a restart
    expect(k.conflicts("bold", "Mod+B").map((c) => c.id)).toEqual(["today"]);
    k.reset("bold");
    expect([k.binding("bold"), k.binding("today")]).toEqual(["Mod+B", null]);
    k.reset("today");
    expect(store.getItem(KEYMAP_KEY)).toBeNull();
    k.assign("bold", null);
    expect([k.isCustom("bold"), at(k, "Mod+B", "noteEditor")]).toEqual([true, null]);
    k.resetAll();
    expect(k.binding("bold")).toBe("Mod+B");
  });
  it("changes nothing if it can't be saved", () => {
    const k = make();
    store.full = true;
    expect(k.assign("bold", "Mod+J")).toBe(false);
    expect(k.binding("bold")).toBe("Mod+B");
  });
  it("survives odd stored settings, and new defaults don't undo the user's", () => {
    const load = (value: unknown) => {
      store.setItem(KEYMAP_KEY, typeof value === "string" ? value : JSON.stringify(value));
      return make();
    };
    for (const bad of ["{", "[]", "null", { overrides: [] }, { overrides: { bold: 5 } }, { overrides: { bold: "Nope+B" } }, { overrides: { bold: "J" } }]) expect(load(bad).binding("bold")).toBe("Mod+B");
    const k = load({ schemaVersion: 1, overrides: { topic: "Alt+N", future: "Mod+J" } });
    expect([k.binding("topic"), k.binding("today")]).toEqual(["Alt+N", null]); // the default gives way
    k.assign("bold", null);
    expect(stored().overrides).toEqual({ topic: "Alt+N", future: "Mod+J", bold: null });
  });
  it("exports, and imports after checking", () => {
    const k = make();
    k.assign("bold", "Mod+J");
    k.assign("topic", null);
    const file = k.export();
    k.resetAll();
    const plan = k.planImport(file);
    if (typeof plan === "string") throw new Error(plan);
    expect(plan.changes.map((c) => [c.command.id, c.from, c.to])).toEqual([["bold", "Mod+B", "Mod+J"], ["topic", "Alt+J", null]]);
    expect(k.binding("bold")).toBe("Mod+B"); // not yet
    expect(k.applyImport(plan)).toBe(true);
    expect([k.binding("bold"), k.export()]).toEqual(["Mod+J", file]);

    const wrap = (overrides: unknown, schemaVersion: unknown = 1) => JSON.stringify({ schemaVersion, overrides });
    for (const bad of ["x", "[]", "null", wrap(null), wrap({}, 2), wrap({ bold: "J" }), wrap({ bold: 1 }), wrap({ today: "Mod+B" }), wrap({ today: "Mod+J", bold: "Mod+J" })]) {
      expect(typeof k.planImport(bad)).toBe("string");
    }
    expect(k.planImport(wrap({ today: "Mod+B", bold: null, other: "Mod+X" }))).toMatchObject({ unknown: ["other"] });
    expect(k.export()).toBe(file);
    k.resetAll();
    expect(k.planImport(wrap({ list: "Mod+B" }))).toMatchObject({ changes: [{ to: "Mod+B" }] }); // disjoint
  });
});

describe("the app's commands", () => {
  const commands = appCommands({ timeline: {}, todos: {}, scratchpad: {}, calendar: {} } as App);
  const keymap = new Keymap(commands);
  it("have unique ids, valid defaults and no conflicts", () => {
    expect(new Set(commands.map((c) => c.id)).size).toBe(commands.length);
    for (const c of commands) {
      for (const chord of [c.binding, ...(c.also ?? []).map((a) => a.chord)]) if (chord) expect(parseChord(chord)).toBe(chord);
      if (c.binding) expect([c.id, keymap.conflicts(c.id, c.binding).map((o) => o.id)]).toEqual([c.id, []]);
      if (c.binding) expect([c.id, chordWarning(c.binding) ?? ""]).not.toEqual([c.id, expect.stringContaining("never")]);
    }
    for (const f of FIXED_KEYS) for (const key of f.keys) expect(parseChord(key)).toBe(key);
  });
  it("give no default to anything that removes text", () => {
    for (const id of ["scratchpad.clear", "scratchpad.moveAll", "editor.remove"]) expect(keymap.binding(id)).toBeNull();
  });
});
