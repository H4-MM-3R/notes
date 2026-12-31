// Everything that can have a key. Ids are stored in the user's settings, so they never change.
// Commands call what the buttons and menus call; nothing is done differently by keyboard.
import type { Calendar } from "../calendar";
import { downloadMarkdown } from "../dom";
import { canEdit, runEditorCommand, type EditorCommand } from "../editorCommands";
import type { SearchDialog } from "../results";
import type { Scratchpad } from "../scratchpad/panel";
import type { SectionPage } from "../sectionPage";
import type { Timeline } from "../timeline";
import type { TodosView } from "../todos";
import type { Command, FixedKey } from "./keymap";

export interface App {
  timeline: Timeline;
  todos: TodosView;
  scratchpad: Scratchpad;
  search: SearchDialog;
  calendar: Calendar;
  /** Topics or Todos, if one of them is shown. */
  sections(): SectionPage | null;
  showView(view: "timeline" | "topics" | "todos"): void;
  goToToday(): void;
  writeToday(): void;
  openSearch(): void;
  toggleScratchpad(): void;
  toggleDictation(): void;
  openKeymaps(): void;
  copyRecent(): void;
  openExport(): void;
  openContextAccess(): void;
  syncNow(): void;
  notify(text: string): void;
}

export function appCommands(app: App): Command[] {
  const { timeline, todos, scratchpad, calendar } = app;

  const edit = (name: EditorCommand, label: string, binding: string | null = null, more: Partial<Command> = {}): Command => ({
    id: `editor.${name}`, label, category: "Markdown formatting", scope: "editor", binding, run: () => runEditorCommand(name), isEnabled: () => canEdit(name), ...more,
  });
  const operation = (name: EditorCommand, label: string, binding: string | null = null, more: Partial<Command> = {}) => edit(name, label, binding, { category: "Editor operations", ...more });
  const section = (id: string, label: string, binding: string | null, run: (page: SectionPage) => void, navigable = false, repeats = false): Command => ({
    id: `sections.${id}`, label, category: "Topics and lists", scope: "sections", binding, repeats,
    run: () => run(app.sections()!),
    isEnabled: () => (navigable ? !!app.sections()?.isNavigable : !!app.sections()),
  });
  const pad = (id: string, label: string, run: () => void, isEnabled: () => boolean = () => scratchpad.hasText): Command => ({
    id: `scratchpad.${id}`, label, category: "Scratchpad", scope: "scratchpad", binding: null, run, isEnabled,
  });

  return [
    { id: "navigation.timeline", label: "Open Timeline", category: "Navigation", scope: "global", binding: "Alt+1", run: () => app.showView("timeline") },
    { id: "navigation.topics", label: "Open Topics", category: "Navigation", scope: "global", binding: "Alt+2", run: () => app.showView("topics") },
    { id: "navigation.todos", label: "Open Todos", category: "Navigation", scope: "global", binding: "Alt+3", run: () => app.showView("todos") },
    { id: "navigation.back", label: "Go back", description: "To the view and place before this one", category: "Navigation", scope: "global", binding: null, run: () => history.back() },

    { id: "note.today", label: "Write today", description: "Open today's note with the cursor at its end", category: "Daily notes", scope: "global", binding: "Alt+N", also: [{ chord: "Mod+Enter", scope: "page" }], run: app.writeToday },
    { id: "note.showToday", label: "Go to today", description: "Show today's note without editing it", category: "Daily notes", scope: "global", binding: "Alt+T", run: app.goToToday },
    { id: "note.edit", label: "Edit the current day", description: "The one with the focus, or at the top of the screen", category: "Daily notes", scope: "timeline", binding: null, run: () => timeline.editCurrent() },
    { id: "note.next", label: "Next day below", description: "The older one", category: "Daily notes", scope: "timeline", binding: null, repeats: true, run: () => timeline.step(1) },
    { id: "note.previous", label: "Next day above", description: "The newer one", category: "Daily notes", scope: "timeline", binding: null, repeats: true, run: () => timeline.step(-1) },
    { id: "note.toggleMonth", label: "Fold or unfold the month", category: "Daily notes", scope: "timeline", binding: null, run: () => timeline.toggleMonth() },
    {
      id: "note.copy", label: "Copy the current day as Markdown", category: "Daily notes", scope: "note", binding: null,
      run() {
        const note = timeline.currentMarkdown;
        if (!note) return app.notify("This day has no text.");
        navigator.clipboard.writeText(note.text).then(() => app.notify("Copied."), () => app.notify("Could not copy."));
      },
    },
    {
      id: "note.download", label: "Download the current day", category: "Daily notes", scope: "note", binding: null,
      run() {
        const note = timeline.currentMarkdown;
        if (note) downloadMarkdown(`${note.date}.md`, note.text);
        else app.notify("This day has no text.");
      },
    },

    section("next", "Next section", "Alt+ArrowDown", (p) => p.step(1), false, true),
    section("previous", "Previous section", "Alt+ArrowUp", (p) => p.step(-1), false, true),
    section("first", "First section", null, (p) => p.step(-Infinity)),
    section("last", "Last section", null, (p) => p.step(Infinity)),
    section("navigator", "Jump to a section", "Alt+J", (p) => p.openSheet(), true),
    section("focusList", "Focus the list of sections", null, (p) => p.focusNav(), true),

    { id: "todos.add", label: "Add a task", description: "In Todos to the list being read, with its tag", category: "Todos", scope: "page", binding: "Mod+Shift+Enter", run: () => (app.sections() === todos.page ? todos.openAdd() : (app.showView("todos"), todos.openGeneralAdd())) },
    { id: "todos.toggleCompleted", label: "Show or hide completed tasks", category: "Todos", scope: "todos", binding: null, run: () => todos.toggleDone() },
    { id: "todos.next", label: "Focus the next task", category: "Todos", scope: "todos", binding: null, repeats: true, run: () => todos.stepTask(1) },
    { id: "todos.previous", label: "Focus the previous task", category: "Todos", scope: "todos", binding: null, repeats: true, run: () => todos.stepTask(-1) },
    { id: "todos.openSource", label: "Open the note of the task", description: "Of the task with the focus", category: "Todos", scope: "todos", binding: null, run: () => todos.focusedSource?.click(), isEnabled: () => !!todos.focusedSource },

    { id: "scratchpad.toggle", label: "Open or close the scratchpad", category: "Scratchpad", scope: "anywhere", binding: "Mod+Shift+.", run: app.toggleScratchpad },
    pad("expand", "Expand or restore the scratchpad", () => scratchpad.toggleExpanded(), () => scratchpad.isOpen),
    pad("move", "Move the selection to a daily note…", () => scratchpad.openMove(false)),
    pad("copy", "Copy the selection to a daily note…", () => scratchpad.openMove(false, true)),
    pad("moveAll", "Move everything to a daily note…", () => scratchpad.openMove(true)),
    pad("copyAll", "Copy everything as Markdown", () => scratchpad.copyAll()),
    pad("download", "Download the scratchpad", () => scratchpad.download()),
    pad("clear", "Clear the scratchpad", () => scratchpad.clear()),
    pad("restore", "Restore cleared text", () => scratchpad.restore(), () => scratchpad.isOpen && scratchpad.hasCleared),

    edit("bold", "Bold", "Mod+B"),
    edit("italic", "Italic", "Mod+I"),
    edit("underline", "Underline", "Mod+U"),
    edit("strike", "Strikethrough", "Mod+Shift+S"),
    edit("code", "Inline code", "Mod+E"),
    edit("link", "Insert or edit a link", "Mod+Shift+K"),
    edit("removeLink", "Remove the link"),
    edit("openLink", "Open the link"),
    edit("copyLink", "Copy the link's address"),
    edit("clearFormatting", "Clear formatting"),
    edit("paragraph", "Paragraph", "Mod+Alt+0"),
    edit("heading1", "Heading 1", "Mod+Alt+1"),
    edit("heading2", "Heading 2", "Mod+Alt+2"),
    edit("heading3", "Heading 3", "Mod+Alt+3"),
    edit("heading4", "Heading 4"),
    edit("heading5", "Heading 5"),
    edit("heading6", "Heading 6"),
    edit("bulletList", "Bullet list", "Mod+Shift+8"),
    edit("orderedList", "Numbered list", "Mod+Shift+7"),
    edit("taskList", "Task list", "Mod+Shift+9"),
    edit("blockquote", "Quote"),
    edit("codeBlock", "Code block", "Mod+Alt+C"),
    edit("horizontalRule", "Horizontal line"),
    edit("hardBreak", "Line break in a paragraph", "Shift+Enter", { also: [{ chord: "Mod+Enter" }] }),

    operation("undo", "Undo", "Mod+Z", { repeats: true }),
    operation("redo", "Redo", "Mod+Shift+Z", { also: [{ chord: "Mod+Y" }], repeats: true }),
    operation("toggleTask", "Check or uncheck the task"),
    operation("toggleFold", "Fold or unfold the heading", null, { description: "The one the cursor is under" }),
    operation("moveUp", "Move the item or block up", null, { repeats: true }),
    operation("moveDown", "Move the item or block down", null, { repeats: true }),
    operation("duplicate", "Duplicate the item or block"),
    operation("remove", "Delete the item or block"),

    { id: "search.open", label: "Search", category: "Search", scope: "global", binding: "Mod+K", run: app.openSearch },

    { id: "speech.toggle", label: "Start or stop dictation", description: "Types what you say at the cursor", category: "Editor operations", scope: "global", binding: "Alt+M", run: app.toggleDictation },

    { id: "calendar.open", label: "Calendar", category: "Calendar", scope: "global", binding: "Alt+C", run: () => calendar.open() },
    { id: "calendar.previousMonth", label: "Previous month", category: "Calendar", scope: "calendar", binding: null, repeats: true, run: () => calendar.step(-1) },
    { id: "calendar.nextMonth", label: "Next month", category: "Calendar", scope: "calendar", binding: null, repeats: true, run: () => calendar.step(1) },

    { id: "keymaps.open", label: "Keyboard shortcuts", category: "Utilities", scope: "global", binding: "Mod+/", run: app.openKeymaps },
    { id: "export.copyRecent", label: "Copy the last 30 days", description: "As Markdown, to paste into an assistant", category: "Utilities", scope: "global", binding: null, run: app.copyRecent },
    { id: "export.open", label: "Export…", category: "Utilities", scope: "global", binding: null, run: app.openExport },
    { id: "context.open", label: "Context access…", category: "Utilities", scope: "global", binding: null, run: app.openContextAccess },
    { id: "sync.now", label: "Sync now", category: "Utilities", scope: "global", binding: null, run: app.syncNow },
  ];
}

export const FIXED_KEYS: FixedKey[] = [
  { label: "Close a window, or finish writing", category: "Navigation", keys: ["Escape"] },
  { label: "Check or uncheck the task with the focus", category: "Todos", keys: ["Space"] },
  { label: "Next item in a list; twice to leave the list", category: "Editor operations", keys: ["Enter"] },
  { label: "Indent a list item", category: "Editor operations", keys: ["Tab"] },
  { label: "Outdent a list item", category: "Editor operations", keys: ["Shift+Tab"] },
  { label: "Select all", category: "Editor operations", keys: ["Mod+A"] },
  { label: "Copy, cut and paste", category: "Editor operations", keys: ["Mod+C", "Mod+X", "Mod+V"] },
  { label: "Paste without formatting", category: "Editor operations", keys: ["Mod+Shift+V"] },
  { label: "Go through the results", category: "Search", keys: ["ArrowDown", "ArrowUp"] },
  { label: "Open the first result", category: "Search", keys: ["Enter"] },
];
