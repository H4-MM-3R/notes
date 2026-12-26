import type { NoteBlock } from "./blocks";
import { Calendar } from "./calendar";
import { buildExport } from "./export";
import { ContextDialog } from "./contextDialog";
import { ExportDialog, lastDays, wholeNotes } from "./exportDialog";
import { button, h } from "./dom";
import { initNotes, noteDates, onChange, reload } from "./notes";
import { copyWithFeedback, type SaveStatus } from "./noteView";
import { SearchDialog } from "./results";
import { Scratchpad } from "./scratchpad/panel";
import { inRange } from "./search";
import { SCRATCHPAD } from "./storage";
import { getToken, push, setToken, sync, type SyncResult, type SyncState } from "./sync";
import { connectTasks } from "./tasks";
import { Timeline } from "./timeline";
import { TodosView } from "./todos";
import { TopicsView } from "./topics";
import "./style.css";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const page = $("view");
const saveStatus = $("save-status");
const syncBtn = $<HTMLButtonElement>("sync-btn");
const copyAgentBtn = $<HTMLButtonElement>("copy-agent");

// ---------- views ----------

let saveState: SaveStatus = "";
let syncProblem = "";

/** Saving and sync share one quiet line; sync only appears when something is wrong. */
function showStatus(): void {
  saveStatus.textContent = saveState === "error" ? STATUS.error : [STATUS[saveState], syncProblem].filter(Boolean).join(" · ");
  saveStatus.classList.toggle("error", saveState === "error");
}

const STATUS: Record<SaveStatus, string> = {
  "": "",
  saving: "Saving…",
  saved: "Saved",
  error: "Not saved: browser storage is full or blocked. Retrying…",
};

const unpushed = new Set<string>(); // dates, or SCRATCHPAD
function saved(id: string): void {
  unpushed.add(id);
  void runSync();
}

initNotes();

const timeline = new Timeline({
  onStatus(s) {
    saveState = s;
    showStatus();
  },
  onSaved: saved,
  onFilter: (filter) => go(filter ? `#timeline/${filter}` : "#timeline"),
});
const today = () => timeline.today;
const topicsView = new TopicsView(today, (date) => openDate(date), openBlock);
const todosView = new TodosView(openBlock, (undo) => notify("Task completed.", { label: "Undo", run: undo }));
connectTasks({
  flushNotes: () => timeline.flush(),
  onSaved: saved,
  onProblem: (text, retry) => notify(text, retry && { label: "Retry", run: retry }, true),
});
const search = new SearchDialog(today, openBlock, () => exportDialog.show("results"));
const exportDialog = new ExportDialog(today, () => search.current());
const calendar = new Calendar(today, (date) => openDate(date));
const scratchpadBtn = $<HTMLButtonElement>("scratchpad-btn");
const scratchpad = new Scratchpad(scratchpadBtn, {
  onSaved: () => saved(SCRATCHPAD),
  flushNotes: () => timeline.flush(),
  onNoteChanged(date) {
    reload([date]); // an open editor takes the new text over and keeps its cursor
    saved(date);
  },
  noteDates,
});
const contextDialog = new ContextDialog();
document.body.append(search.el, exportDialog.el, contextDialog.el, scratchpad.el);
$("calendar-btn").after(calendar.el);
$<HTMLButtonElement>("calendar-btn").popoverTargetElement = calendar.el;

/** A line at the bottom of the screen, above everything including open windows. */
const notice = h("div", { className: "bottom-notice", attrs: { popover: "manual" } });
document.body.append(notice);
let noticeTimer: number | undefined;

/** Problems stay until dismissed, other notices go by themselves. */
function notify(text: string, action?: { label: string; run: () => void }, isProblem = false): void {
  const act = (label: string, run?: () => void) => button(label, () => {
    notice.hidePopover();
    run?.();
  }, "link");
  notice.classList.toggle("error", isProblem);
  notice.setAttribute("role", isProblem ? "alert" : "status");
  notice.replaceChildren(text, ...(action ? [act(action.label, action.run)] : []), act("Dismiss"));
  notice.hidePopover();
  notice.showPopover(); // again, to be above a window opened since
  clearTimeout(noticeTimer);
  if (!isProblem) noticeTimer = window.setTimeout(() => notice.hidePopover(), 8000);
}

type ViewName = "timeline" | "topics" | "todos";
const sectionView = { topics: topicsView, todos: todosView };
let current: ViewName | null = null;
let currentHash = "";
const scrollPositions = new Map<string, number>();
history.scrollRestoration = "manual"; // done below, per view and filter

/** Views live in the URL hash (#timeline/week, #topics, #todos) so Back returns to the same place. */
function applyHash(): void {
  // Links from when the weekly view was separate.
  const weekly = /^#weekly(?:\/(.+))?$/.exec(location.hash);
  if (weekly) history.replaceState(null, "", weekly[1] ? `#timeline/week:${weekly[1]}` : "#timeline/week");

  const [name, arg = ""] = location.hash.slice(1).split("/");
  const next: ViewName = name === "topics" || name === "todos" ? name : "timeline";
  if (current) scrollPositions.set(currentHash, window.scrollY);
  const switched = current !== next;
  // #topics/tag and #todos/tag point at a place on the page, not at another page: go there, and
  // leave the page itself in the history, so that Back returns to wherever the reader was by then.
  const place = next !== "timeline" && arg ? safeDecode(arg.split(",")[0]) : null;
  if (place !== null) history.replaceState(null, "", `#${next}`);
  const moved = currentHash !== location.hash;
  current = next;
  currentHash = location.hash;
  for (const a of document.querySelectorAll<HTMLElement>("#views a")) {
    if (a.dataset.view === next) {
      a.setAttribute("aria-current", "page");
      if (location.hash) a.setAttribute("href", location.hash); // the tab leads back to this selection
    } else a.removeAttribute("aria-current");
  }

  if (next === "timeline") {
    if (switched) page.replaceChildren(timeline.el);
    timeline.setFilter(safeDecode(arg));
  } else {
    timeline.leave();
    sectionView[next].render();
    if (switched) page.replaceChildren(sectionView[next].page.el);
  }
  if (switched || moved) window.scrollTo({ top: scrollPositions.get(currentHash) ?? 0 });
  if (next !== "timeline") {
    sectionView[next].page.resume();
    if (place !== null) sectionView[next].page.goTo(place);
  }
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function go(hash: string): void {
  if (location.hash !== hash) history.pushState(null, "", hash);
  applyHash();
}

function openDate(date: string, block?: NoteBlock): void {
  if (current !== "timeline" || !timeline.includes(date)) go("#timeline");
  timeline.goTo(date, block);
}

function openBlock(block: NoteBlock): void {
  openDate(block.date, block);
}

function openToday(): void {
  if (current !== "timeline" || !timeline.includes(today())) go("#timeline");
  timeline.writeToday();
}

onChange((dates) => {
  timeline.refresh(dates);
  if (current === "topics" || current === "todos") sectionView[current].render();
  search.refresh();
  calendar.refresh();
});

window.addEventListener("hashchange", applyHash);

// ---------- toolbar and shortcuts ----------

const menu = $("menu");
$("today-btn").addEventListener("click", () => {
  menu.hidePopover();
  openToday();
});
$("search-btn").addEventListener("click", () => search.show());
scratchpadBtn.addEventListener("click", () => scratchpad.toggle());
$("export-btn").addEventListener("click", () => {
  menu.hidePopover();
  timeline.flush();
  exportDialog.show();
});

$("context-btn").addEventListener("click", () => {
  menu.hidePopover();
  contextDialog.show();
});

// Copy the last AGENT_DAYS days of notes as one compact block to paste into Claude.
const AGENT_DAYS = 30;

copyAgentBtn.addEventListener("click", () => {
  timeline.flush(); // include edits still in the debounce window
  const { from, to } = lastDays(today(), AGENT_DAYS);
  const { markdown, count } = buildExport(wholeNotes(noteDates().filter((d) => inRange(d, from, to))), {
    from,
    to,
    newestFirst: true,
    intro: "My daily scratch notes (mostly links and keywords I saved to check or remember), newest first.",
  });
  void copyWithFeedback(copyAgentBtn, markdown, `Copied ${count}d`);
});

document.addEventListener("keydown", (e) => {
  // By position: with Shift the key is ">" on some layouts and ":" on others.
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.code === "Period") {
    e.preventDefault();
    if (e.repeat) return;
    document.querySelector<HTMLDialogElement>("dialog[open]")?.close(); // it would cover the scratchpad
    scratchpad.toggle();
    return;
  }
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || document.querySelector("dialog[open]")) return;
  if (e.key.toLowerCase() === "k") {
    e.preventDefault();
    timeline.flush();
    search.show();
  } else if (e.key === "Enter" && !(e.target as Element).closest("[contenteditable=true], textarea, input")) {
    // Inside an editor this inserts a line break.
    e.preventDefault();
    openToday();
  }
});

// ---------- saving when the page goes away ----------

const flushAll = (): boolean => [timeline.flush(), scratchpad.flush()].every(Boolean);

window.addEventListener("beforeunload", (e) => {
  if (!flushAll()) e.preventDefault(); // unsaved text exists only in this page
});
window.addEventListener("pagehide", flushAll);

// ---------- sync ----------

const SYNC_LABEL: Record<SyncState | "syncing", string> = {
  syncing: "Syncing…",
  synced: "Synced ✓",
  offline: "Offline",
  failed: "Sync failed",
  locked: "Unlock sync",
};
const SYNC_PROBLEM: Partial<Record<SyncState, string>> = {
  offline: "Offline",
  failed: "Sync failed",
};

let syncing = false;
let fullSync = false;

/** After a save only the changed days are pushed; `full` also pulls every note. */
async function runSync(full = false): Promise<void> {
  fullSync ||= full;
  if (syncing) return; // the loop below picks it up
  syncing = true;
  syncBtn.textContent = SYNC_LABEL.syncing;
  scratchpad.setSync("syncing");
  let state: SyncState = "synced";
  while (fullSync || unpushed.size) {
    const dates = [...unpushed];
    const isFull = fullSync;
    unpushed.clear();
    fullSync = false;
    const result: SyncResult = isFull ? await sync() : await push(dates);
    state = result.state;
    reload(result.changed.filter((id) => id !== SCRATCHPAD));
    scratchpad.refresh();
    if (isFull) timeline.refresh([]); // conflicts may have been recorded
    // Whatever wasn't pushed is found again by the next full sync, which may have been asked for already.
    if (state !== "synced" && !fullSync) break;
    if (result.stale) fullSync = true;
  }
  syncing = false;
  syncBtn.textContent = SYNC_LABEL[state];
  scratchpad.setSync(state);
  syncProblem = state === "locked" && getToken() ? "Sync locked" : (SYNC_PROBLEM[state] ?? "");
  showStatus();
}

syncBtn.addEventListener("click", () => {
  if (!getToken() || syncBtn.textContent === SYNC_LABEL.locked) {
    const token = window.prompt("Sync token (the NOTES_TOKEN you set in Vercel):");
    if (!token) return;
    setToken(token.trim());
  }
  void runSync(true);
});

let lastWake = 0;

function wake(): void {
  if (timeline.checkDay()) applyHash();
  // Returning to the tab fires both visibilitychange and focus; download the notes once.
  if (Date.now() - lastWake < 2000) return;
  lastWake = Date.now();
  void runSync(true);
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") wake();
  else flushAll();
});
window.addEventListener("focus", wake);
window.addEventListener("online", () => void runSync(true));
setInterval(() => {
  if (document.visibilityState === "visible") wake();
}, 30_000);

// ---------- start ----------

scratchpad.recover();
applyHash();
// An empty day is ready to type in. On touch screens that would open the keyboard over the notes.
if (matchMedia("(pointer: fine)").matches) timeline.focusEmptyToday();
void runSync(true);
