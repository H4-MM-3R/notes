// Key combinations as text: "Mod+Shift+K". Mod is Cmd on a Mac and Ctrl elsewhere, so a stored
// combination means the usual thing on every device. Modifiers always come in one order.

export const isMac = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? "");

const MODIFIERS = ["Mod", "Ctrl", "Meta", "Alt", "Shift"] as const;
type Modifier = (typeof MODIFIERS)[number];

const ALIASES: Record<string, Modifier> = {
  mod: "Mod", ctrl: "Ctrl", control: "Ctrl", cmd: "Meta", command: "Meta", meta: "Meta", win: "Meta", super: "Meta",
  alt: "Alt", option: "Alt", opt: "Alt", shift: "Shift",
};

const NAMED = ["Enter", "Escape", "Tab", "Space", "Backspace", "Delete", "Insert", "Home", "End", "PageUp", "PageDown", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
const KEY_ALIASES: Record<string, string> = { esc: "Escape", return: "Enter", del: "Delete", up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight", spacebar: "Space" };

/** What a key says without Shift, for keys whose text changes with Shift or Alt. */
const BASE: Record<string, string> = {
  Period: ".", Comma: ",", Slash: "/", Semicolon: ";", Quote: "'", BracketLeft: "[", BracketRight: "]", Backslash: "\\", Minus: "-", Equal: "=", Backquote: "`",
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`Digit${i}`, String(i)])),
};

/** "a" -> "A", "esc" -> "Escape", "F5"; null if it isn't one key. */
function keyName(key: string): string | null {
  if (key === " ") return "Space";
  if (/^f([1-9]|1\d|2[0-4])$/i.test(key)) return key.toUpperCase();
  const named = KEY_ALIASES[key.toLowerCase()] ?? NAMED.find((n) => n.toLowerCase() === key.toLowerCase());
  if (named) return named;
  return [...key].length === 1 ? key.toLocaleUpperCase() : null;
}

function join(modifiers: Set<Modifier>, key: string, mac: boolean): string {
  // Ctrl is Mod where there is no Cmd, and Cmd is Mod on a Mac.
  const same = mac ? "Meta" : "Ctrl";
  if (modifiers.delete(same)) modifiers.add("Mod");
  return [...MODIFIERS.filter((m) => modifiers.has(m)), key].join("+");
}

/** Bring a written combination into the one form that is stored and compared. */
export function parseChord(text: string, mac = isMac): string | null {
  const plusKey = /(^|\+)\+$/.test(text);
  const parts = (plusKey ? text.replace(/\+?\+$/, "") : text).split("+").map((p) => p.trim()).filter(Boolean);
  const key = plusKey ? "+" : keyName(parts.pop() ?? "");
  const modifiers = parts.map((p) => ALIASES[p.toLowerCase()]);
  if (!key || modifiers.some((m) => !m) || new Set(modifiers).size !== modifiers.length) return null;
  return join(new Set(modifiers), key, mac);
}

type KeyEvent = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "isComposing"> & { getModifierState?: (key: string) => boolean };

const held = (e: KeyEvent): Set<Modifier> =>
  new Set([e.ctrlKey && "Ctrl", e.metaKey && "Meta", e.altKey && "Alt", e.shiftKey && "Shift"].filter(Boolean) as Modifier[]);

/** The modifiers being held, while no other key is pressed yet. */
export const heldModifiers = (e: KeyEvent, mac = isMac): string[] => join(held(e), "", mac).split("+").filter(Boolean);

/**
 * The combination of a key press, or null while only modifiers are held, text is being composed,
 * or AltGr is used to type a character. Keys go by what they say in the user's layout, with two
 * exceptions that go by position: digits and punctuation with Shift or Alt, which say something
 * else then, and letters of other alphabets, so that Ctrl+Z works on a Russian keyboard too.
 */
export function chordOf(e: KeyEvent, mac = isMac): string | null {
  if (e.isComposing || ["Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock", "Process", "Unidentified"].includes(e.key)) return null;
  if (!mac && e.getModifierState?.("AltGraph")) return null;
  let key: string | null = null;
  if ((e.shiftKey || e.altKey) && BASE[e.code]) key = BASE[e.code];
  else if (/^Key[A-Z]$/.test(e.code) && !/^[a-z]$/i.test(e.key) && (e.altKey || e.ctrlKey || e.metaKey)) key = e.code.slice(3);
  else if (e.key !== "Dead") key = keyName(e.key);
  return key && join(held(e), key, mac);
}

const SHOWN: Record<string, string> = { ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", Escape: "Esc" };
const SPOKEN: Record<string, string> = { "⌘": "Command", "⌃": "Control", "⌥": "Option", "⇧": "Shift", "↑": "Up", "↓": "Down", "←": "Left", "→": "Right", Ctrl: "Control", Esc: "Escape" };

/** The keys to show, one by one: ["Ctrl", "Shift", "K"] or ["⌘", "⇧", "K"]. */
export function chordKeys(chord: string, mac = isMac): string[] {
  const parts = chord.endsWith("++") || chord === "+" ? [...chord.slice(0, -1).split("+").filter(Boolean), "+"] : chord.split("+");
  const modifier: Record<string, string> = mac
    ? { Mod: "⌘", Meta: "⌘", Ctrl: "⌃", Alt: "⌥", Shift: "⇧" }
    : { Mod: "Ctrl", Ctrl: "Ctrl", Meta: "Win", Alt: "Alt", Shift: "Shift" };
  return parts.map((p) => modifier[p] ?? SHOWN[p] ?? p);
}

export const chordText = (chord: string, mac = isMac): string => chordKeys(chord, mac).join(mac ? "" : " ");
export const spokenChord = (chord: string, mac = isMac): string => chordKeys(chord, mac).map((k) => SPOKEN[k] ?? k).join(" ");

const hasModifier = (chord: string) => /^(?:Mod|Ctrl|Meta|Alt)\+/.test(chord);
const keyOf = (chord: string) => chord.split("+").at(-1) || "+";

/** Why a combination can't be used, or null. `inText` is whether it would work while typing. */
export function chordProblem(chord: string, inText: boolean): string | null {
  if (hasModifier(chord) || /^F\d+$/.test(keyOf(chord))) return null;
  if (NAMED.includes(keyOf(chord))) return "That key is needed for typing and for getting around. Add Ctrl, Alt or Cmd to it.";
  return inText ? "That would get in the way of typing. Add Ctrl, Alt or Cmd to it." : null;
}

const TAKEN = ["Mod+N", "Mod+T", "Mod+W", "Mod+Shift+N", "Mod+Shift+T", "Mod+Shift+W", "Mod+Tab", "Mod+Shift+Tab", "Alt+Tab", "Alt+F4", "Mod+Q", "Meta+L"];
const RISKY = ["Mod+L", "Mod+R", "Mod+Shift+R", "Mod+P", "Mod+S", "Mod+D", "Mod+F", "Mod+H", "Mod+J", "Mod+O", "Mod+U", "Mod+0", "Mod+-", "Mod+=", "Mod+Shift+I", "Mod+Shift+J", "Mod+Shift+C", "Mod+Shift+Delete", "Alt+ArrowLeft", "Alt+ArrowRight", "Alt+Home", "F1", "F3", "F5", "F6", "F7", "F11", "F12",
  ...Array.from({ length: 9 }, (_, i) => `Mod+${i + 1}`)];

/** What browsers and systems are known to do with a combination, if anything. */
export function chordWarning(chord: string): string | null {
  if (TAKEN.includes(chord)) return "Browsers and systems keep this for themselves, so it will most likely never reach the app.";
  if (RISKY.includes(chord)) return "Browsers use this too. It may or may not reach the app in yours.";
  return null;
}
