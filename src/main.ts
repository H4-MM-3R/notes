import { marked } from "marked";
import DOMPurify from "dompurify";
import { allEntries, dateKey, hasNote, loadNote, saveNote } from "./storage";
import { getToken, setToken, sync, type SyncState } from "./sync";
import "./style.css";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const editor = $<HTMLTextAreaElement>("editor");
const preview = $<HTMLElement>("preview");
const currentDateEl = $<HTMLElement>("current-date");
const saveStatus = $<HTMLElement>("save-status");
const togglePreviewBtn = $<HTMLButtonElement>("toggle-preview");
const syncBtn = $<HTMLButtonElement>("sync-btn");
const copyBtn = $<HTMLButtonElement>("copy-all");
const copyAgentBtn = $<HTMLButtonElement>("copy-agent");
const monthLabel = $<HTMLElement>("month-label");
const grid = $<HTMLElement>("cal-grid");

const today = new Date();
let selected = new Date(today.getFullYear(), today.getMonth(), today.getDate());
let viewYear = selected.getFullYear();
let viewMonth = selected.getMonth();
let previewMode = false;
let saveTimer: number | undefined;
let dirty = false;

// ---------- editor ----------

function loadSelected() {
  editor.value = loadNote(dateKey(selected));
  currentDateEl.textContent = selected.toLocaleDateString(undefined, {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });
  saveStatus.textContent = "";
  if (previewMode) renderPreview();
  else editor.focus();
}

function flushSave() {
  if (!dirty) return;
  clearTimeout(saveTimer);
  dirty = false;
  saveNote(dateKey(selected), editor.value);
  saveStatus.textContent = "Saved";
  renderCalendar();
  void runSync();
}

editor.addEventListener("input", () => {
  dirty = true;
  saveStatus.textContent = "Editing…";
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(flushSave, 400);
});
window.addEventListener("beforeunload", flushSave);

function renderPreview() {
  const html = marked.parse(editor.value || "*Nothing here yet.*", { async: false });
  preview.innerHTML = DOMPurify.sanitize(html);
  // open links in a new tab
  preview.querySelectorAll("a").forEach((a) => {
    a.target = "_blank";
    a.rel = "noopener noreferrer";
  });
}

function setPreview(on: boolean) {
  previewMode = on;
  editor.hidden = on;
  preview.hidden = !on;
  togglePreviewBtn.textContent = on ? "Edit" : "Preview";
  if (on) renderPreview();
  else editor.focus();
}

togglePreviewBtn.addEventListener("click", () => setPreview(!previewMode));

copyBtn.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(editor.value);
    copyBtn.textContent = "Copied!";
  } catch {
    copyBtn.textContent = "Failed";
  }
  setTimeout(() => (copyBtn.textContent = "Copy"), 1200);
});

// Copy the last AGENT_DAYS days of notes as one compact block to paste into Claude.
const AGENT_DAYS = 30;

function agentContext(): { text: string; days: number } {
  const cutoff = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (AGENT_DAYS - 1));
  const since = dateKey(cutoff);
  const rows = Object.entries(allEntries())
    .filter(([date, e]) => date >= since && e.text.trim())
    .sort((a, b) => (a[0] < b[0] ? 1 : -1)); // newest first
  const body = rows.map(([date, e]) => `## ${date}\n${e.text.trim()}`).join("\n\n");
  const header =
    `My daily scratch notes (mostly links and keywords I saved to check or remember), ` +
    `newest first, last ${AGENT_DAYS} days:\n\n`;
  return { text: header + (body || "(no notes in this period)"), days: rows.length };
}

copyAgentBtn.addEventListener("click", async () => {
  flushSave(); // include edits still in the debounce window
  const { text, days } = agentContext();
  try {
    await navigator.clipboard.writeText(text);
    copyAgentBtn.textContent = `Copied ${days}d`;
  } catch {
    copyAgentBtn.textContent = "Failed";
  }
  setTimeout(() => (copyAgentBtn.textContent = "Copy to agent"), 1500);
});

// Ctrl/Cmd+E toggles preview
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "e") {
    e.preventDefault();
    setPreview(!previewMode);
  }
});

// ---------- sync ----------

const SYNC_LABEL: Record<SyncState | "syncing", string> = {
  syncing: "Syncing…",
  synced: "Synced ✓",
  offline: "Offline",
  locked: "Unlock sync",
};

let syncing = false;
let syncAgain = false;

async function runSync() {
  if (syncing) { syncAgain = true; return; }
  syncing = true;
  syncBtn.textContent = SYNC_LABEL.syncing;
  const { state, changed } = await sync();
  syncing = false;
  syncBtn.textContent = SYNC_LABEL[state];
  if (changed.length) {
    // Refresh the open note only if the user has no unsaved typing.
    if (changed.includes(dateKey(selected)) && !dirty) {
      const fresh = loadNote(dateKey(selected));
      if (fresh !== editor.value) {
        editor.value = fresh;
        if (previewMode) renderPreview();
      }
    }
    renderCalendar();
  }
  if (syncAgain) { syncAgain = false; void runSync(); }
}

syncBtn.addEventListener("click", () => {
  if (!getToken() || syncBtn.textContent === SYNC_LABEL.locked) {
    const token = window.prompt("Sync token (the NOTES_TOKEN you set in Vercel):");
    if (!token) return;
    setToken(token.trim());
  }
  void runSync();
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void runSync();
});
window.addEventListener("focus", () => void runSync());
setInterval(() => {
  if (document.visibilityState === "visible") void runSync();
}, 30_000);

// ---------- calendar ----------

function selectDate(d: Date) {
  flushSave();
  selected = d;
  viewYear = d.getFullYear();
  viewMonth = d.getMonth();
  renderCalendar();
  loadSelected();
}

function renderCalendar() {
  monthLabel.textContent = new Date(viewYear, viewMonth, 1).toLocaleDateString(undefined, {
    month: "long",
    year: "numeric",
  });

  const firstWeekday = new Date(viewYear, viewMonth, 1).getDay();
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const todayKey = dateKey(today);
  const selectedKey = dateKey(selected);

  grid.replaceChildren();
  for (let i = 0; i < firstWeekday; i++) grid.append(document.createElement("span"));

  for (let day = 1; day <= daysInMonth; day++) {
    const d = new Date(viewYear, viewMonth, day);
    const key = dateKey(d);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cal-day";
    btn.textContent = String(day);
    if (key === todayKey) btn.classList.add("today");
    if (key === selectedKey) btn.classList.add("selected");
    if (hasNote(key)) btn.classList.add("has-note");
    btn.addEventListener("click", () => selectDate(d));
    grid.append(btn);
  }
}

$("prev-month").addEventListener("click", () => {
  viewMonth--;
  if (viewMonth < 0) { viewMonth = 11; viewYear--; }
  renderCalendar();
});
$("next-month").addEventListener("click", () => {
  viewMonth++;
  if (viewMonth > 11) { viewMonth = 0; viewYear++; }
  renderCalendar();
});
$("go-today").addEventListener("click", () =>
  selectDate(new Date(today.getFullYear(), today.getMonth(), today.getDate())),
);

renderCalendar();
loadSelected();
syncBtn.textContent = getToken() ? SYNC_LABEL.syncing : SYNC_LABEL.locked;
void runSync();
