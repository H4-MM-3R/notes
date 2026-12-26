// Which key does what. Commands are what the app can do, each with a stable id. The keymap adds
// the user's own combinations and decides which command a key press means in a given place.
import { readKey, removeKey, writeKey } from "../storage";
import { chordProblem, parseChord } from "./chord";

/** Where the focus is. Exactly one applies at any time. */
export type Place = "timeline" | "topics" | "todos" | "noteEditor" | "padEditor" | "pad" | "calendar" | "search" | "field" | "dialog";

const PAGES: Place[] = ["timeline", "topics", "todos"];
/** Where commands work. Two scopes can share a combination if they have no place in common. */
const SCOPES = {
  /** Also over open windows and in text fields. */
  anywhere: [...PAGES, "noteEditor", "padEditor", "pad", "calendar", "search", "field", "dialog"],
  global: [...PAGES, "noteEditor", "padEditor", "pad", "calendar"],
  /** Not while writing. */
  page: [...PAGES, "pad", "calendar"],
  timeline: ["timeline"],
  note: ["timeline", "noteEditor"],
  sections: ["topics", "todos"],
  todos: ["todos"],
  editor: ["noteEditor", "padEditor"],
  scratchpad: ["padEditor", "pad"],
  calendar: ["calendar"],
} satisfies Record<string, Place[]>;
export type Scope = keyof typeof SCOPES;

const places = (scope: Scope): Place[] => SCOPES[scope];
const overlap = (a: Scope, b: Scope): boolean => places(a).some((p) => places(b).includes(p));
const inText = (scope: Scope): boolean => places(scope).some((p) => ["noteEditor", "padEditor", "field", "search"].includes(p));

export const CATEGORIES = ["Navigation", "Daily notes", "Topics and lists", "Todos", "Scratchpad", "Markdown formatting", "Editor operations", "Search", "Calendar", "Utilities"] as const;

export interface Command {
  id: string;
  label: string;
  description?: string;
  category: (typeof CATEGORIES)[number];
  scope: Scope;
  binding: string | null;
  /** More combinations that work as long as the command has its default one. */
  also?: { chord: string; scope?: Scope }[];
  run(): void;
  /** Whether it can do something right now. */
  isEnabled?(): boolean;
  /** Whether holding the key repeats it. */
  repeats?: boolean;
}

/** Keys that belong to the browser, the editor or a window, listed for completeness. */
export interface FixedKey {
  label: string;
  category: (typeof CATEGORIES)[number];
  keys: string[];
}

export const KEYMAP_KEY = "notes-keymap";
const SCHEMA_VERSION = 1;

type Overrides = Record<string, string | null>;

export interface ImportPlan {
  overrides: Overrides;
  changes: { command: Command; from: string | null; to: string | null }[];
  unknown: string[];
}

export class Keymap {
  private byId: Map<string, Command>;
  private overrides: Overrides = {};
  /** Settings of commands this version doesn't have, kept for one that does. */
  private foreign: Overrides = {};
  private lookup = new Map<string, { command: Command; scope: Scope }[]>();
  private listeners: (() => void)[] = [];

  constructor(readonly commands: Command[]) {
    this.byId = new Map(commands.map((c) => [c.id, c]));
    this.load();
  }

  get = (id: string): Command | undefined => this.byId.get(id);
  onChange = (fn: () => void): void => void this.listeners.push(fn);

  // ---------- bindings ----------

  isCustom = (id: string): boolean => id in this.overrides;

  /** The combination in effect. A default gives way to the same one chosen for something else. */
  binding(id: string): string | null {
    if (id in this.overrides) return this.overrides[id];
    const { binding, scope } = this.byId.get(id)!;
    return binding && this.isFree(binding, scope, id) ? binding : null;
  }

  private isFree(chord: string, scope: Scope, id: string): boolean {
    return !Object.entries(this.overrides).some(([other, c]) => c === chord && other !== id && overlap(this.byId.get(other)!.scope, scope));
  }

  /** All combinations of a command, the main one first. */
  private chords(c: Command): { chord: string; scope: Scope }[] {
    const main = this.binding(c.id);
    const also = this.isCustom(c.id) ? [] : (c.also ?? []).map((a) => ({ chord: a.chord, scope: a.scope ?? c.scope })).filter((a) => this.isFree(a.chord, a.scope, c.id));
    return [...(main ? [{ chord: main, scope: c.scope }] : []), ...also];
  }
  extras = (id: string): string[] => this.chords(this.byId.get(id)!).slice(this.binding(id) ? 1 : 0).map((c) => c.chord);

  /** Other commands that have this combination somewhere `id` would work too. */
  conflicts(id: string, chord: string): Command[] {
    const { scope } = this.byId.get(id)!;
    return this.commands.filter((c) => c.id !== id && this.chords(c).some((b) => b.chord === chord && overlap(b.scope, scope)));
  }

  /** Why `id` can't have this combination at all, or null. */
  problem(id: string, chord: string): string | null {
    const c = this.byId.get(id)!;
    return chord === c.binding ? null : chordProblem(chord, inText(c.scope));
  }

  /** The command for a key press, null if there is none or it can't run now. */
  resolve(chord: string, place: Place): Command | null {
    return this.lookup.get(chord)?.find((b) => places(b.scope).includes(place) && this.canRun(b.command))?.command ?? null;
  }
  canRun = (c: Command): boolean => c.isEnabled?.() ?? true;
  worksIn = (c: Command, place: Place): boolean => places(c.scope).includes(place) && this.canRun(c);

  // ---------- changing them ----------

  /** Give `id` a combination, or none. Commands in its way lose theirs, so ask first. */
  assign(id: string, chord: string | null): boolean {
    const next = { ...this.overrides, ...Object.fromEntries((chord ? this.conflicts(id, chord) : []).map((c) => [c.id, null])) };
    if (chord === this.byId.get(id)!.binding) delete next[id];
    else next[id] = chord;
    return this.save(next);
  }

  reset = (id: string): boolean => this.assign(id, this.byId.get(id)!.binding);
  resetAll = (): boolean => this.save({});

  // ---------- storage ----------

  private save(overrides: Overrides): boolean {
    const all = { ...this.foreign, ...overrides };
    if (!Object.keys(all).length) removeKey(KEYMAP_KEY);
    else if (!writeKey(KEYMAP_KEY, { schemaVersion: SCHEMA_VERSION, overrides: all })) return false;
    this.apply(overrides);
    return true;
  }

  /** Read the stored settings again, ignoring whatever isn't valid. */
  load(): void {
    const { known, foreign } = this.readOverrides(readKey<unknown>(KEYMAP_KEY));
    this.foreign = foreign;
    this.apply(known);
  }

  private apply(overrides: Overrides): void {
    this.overrides = overrides;
    this.lookup.clear();
    // Narrow scopes first: in the editor, an editor command comes before one that works anywhere.
    for (const command of [...this.commands].sort((a, b) => places(a.scope).length - places(b.scope).length)) {
      for (const { chord, scope } of this.chords(command)) this.lookup.set(chord, [...(this.lookup.get(chord) ?? []), { command, scope }]);
    }
    this.listeners.forEach((fn) => fn());
  }

  private readOverrides(data: unknown): { known: Overrides; foreign: Overrides; invalid: string[] } {
    const known: Overrides = {};
    const foreign: Overrides = {};
    const invalid: string[] = [];
    const raw = (data as { overrides?: unknown } | null)?.overrides;
    for (const [id, value] of Object.entries(typeof raw === "object" && raw !== null && !Array.isArray(raw) ? raw : {})) {
      const chord = typeof value === "string" ? parseChord(value) : null;
      if (value !== null && typeof value !== "string") invalid.push(id);
      else if (!this.byId.has(id)) foreign[id] = value;
      else if (value !== null && (!chord || this.problem(id, chord))) invalid.push(id);
      else if (chord !== this.byId.get(id)!.binding) known[id] = chord;
    }
    return { known, foreign, invalid };
  }

  // ---------- files ----------

  export = (): string => `${JSON.stringify({ schemaVersion: SCHEMA_VERSION, overrides: { ...this.foreign, ...this.overrides } }, null, 2)}\n`;

  /** What importing a file would do, or why it can't be. Changes nothing yet. */
  planImport(text: string): ImportPlan | string {
    let data: { schemaVersion?: unknown; overrides?: unknown };
    try {
      data = JSON.parse(text);
    } catch {
      return "This isn't a keymap file: it isn't valid JSON.";
    }
    if (typeof data !== "object" || data === null || typeof data.overrides !== "object" || data.overrides === null || Array.isArray(data.overrides)) return "This isn't a keymap file.";
    if (data.schemaVersion !== SCHEMA_VERSION) return "This keymap file is from another version of the app.";
    const { known, foreign, invalid } = this.readOverrides(data);
    if (invalid.length) return `These have combinations that can't be used: ${invalid.join(", ")}.`;

    const next = new Keymap(this.commands.map((c) => ({ ...c })));
    next.apply(known);
    for (const c of this.commands) {
      // A default that gives way counts too: the file should say what becomes of that command.
      const chord = known[c.id];
      const clash = chord ? this.commands.find((o) => o.id !== c.id && overlap(o.scope, c.scope) && (o.id in known ? known[o.id] : o.binding) === chord) : undefined;
      if (clash) return `In this file, “${c.label}” and “${clash.label}” have the same combination.`;
    }
    const changes = this.commands.flatMap((command) => {
      const [from, to] = [this.binding(command.id), next.binding(command.id)];
      return from === to ? [] : [{ command, from, to }];
    });
    return { overrides: { ...foreign, ...known }, changes, unknown: Object.keys(foreign) };
  }

  applyImport({ overrides }: ImportPlan): boolean {
    const { known, foreign } = this.readOverrides({ overrides });
    const previous = this.foreign;
    this.foreign = foreign;
    if (this.save(known)) return true;
    this.foreign = previous;
    return false;
  }
}
