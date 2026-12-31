// Dictation: what is said goes in at the cursor, sentence by sentence. The words that can still
// change are shown in a line at the top, so that the note and its undo history only get final text.
import { closeHistory } from "@tiptap/pm/history";
import { Selection, TextSelection } from "@tiptap/pm/state";
import { button, h } from "../dom";
import { lastEditor } from "../editorCommands";
import { openMicrophone } from "./microphone";
import { spaced, wordsToText, type FromWorker, type ToWorker } from "./protocol";
import "./speech.css";

const LOADING = "Loading speech recognition…";
const LISTENING = "Listening…";
/** Below this there is not even background noise. */
const SILENCE = 0.0001;
const SILENT_SAMPLES = 3 * 16_000;

/** Where the text goes: the editor that was in use when the dictation started. */
interface Target {
  isOpen(): boolean;
  insert(text: string): void;
}

export interface DictationHost {
  /** Open a note to write in, when none is open. */
  writeToday(): void;
  notify(text: string, action?: { label: string; run: () => void }, isProblem?: boolean): void;
}

/** Notes that open as plain markdown have a textarea instead of the rich editor. */
let lastArea: HTMLTextAreaElement | null = null;
document.addEventListener("focusin", ({ target }) => {
  if (!(target instanceof HTMLElement)) return;
  if (target.matches("textarea.plain-editor")) lastArea = target as HTMLTextAreaElement;
  else if (target.closest(".tiptap")) lastArea = null;
});

function currentTarget(): Target | null {
  const area = lastArea;
  if (area?.checkVisibility()) {
    return {
      isOpen: () => area.isConnected,
      insert(text) {
        const at = area.selectionEnd;
        area.setRangeText(spaced(text, area.value.slice(0, at), area.value.slice(at)), at, at, "end");
        area.dispatchEvent(new Event("input", { bubbles: true }));
      },
    };
  }
  const editor = lastEditor();
  return editor && {
    isOpen: () => !editor.isDestroyed,
    insert(text) {
      const { doc, tr, selection } = editor.state;
      const { $to } = Selection.near(doc.resolve(selection.to), -1); // after a selection, never instead of it
      const { parent, parentOffset } = $to;
      const added = spaced(text, parent.textBetween(0, parentOffset, "", " "), parent.textBetween(parentOffset, parent.content.size, "", " "));
      tr.insertText(added, $to.pos);
      tr.setSelection(TextSelection.create(tr.doc, $to.pos + added.length));
      editor.view.dispatch(closeHistory(tr).scrollIntoView());
    },
  };
}

function problemText(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError") return "The browser does not allow this page to use the microphone.";
    if (error.name === "NotFoundError") return "No microphone found.";
  }
  return error instanceof Error ? error.message : String(error);
}

export class Dictation {
  private worker: Worker | null = null;
  private closeMicrophone: (() => void) | null = null;
  private target: Target | null = null;
  /** Final text whose editor was closed before it arrived. */
  private homeless: string[] = [];

  private heard = h("span", { className: "speech-text" });
  private stopBtn = button("Stop", () => this.toggle());
  // A popover, to be above the scratchpad and other windows.
  private line = h("div", { className: "speech-line", attrs: { popover: "manual", role: "status" } }, h("span", { className: "speech-dot" }), this.heard, this.stopBtn);

  constructor(private trigger: HTMLButtonElement, private host: DictationHost) {
    document.body.append(this.line);
    for (const el of [trigger, this.line]) el.addEventListener("pointerdown", (e) => e.preventDefault()); // the text keeps the focus
    trigger.setAttribute("aria-pressed", "false");
  }

  /** Start, stop, or cancel while the model is still loading. */
  toggle(): void {
    if (!this.worker) this.start();
    else if (this.closeMicrophone) this.stop();
    else this.end();
  }

  private start(): void {
    if (!navigator.mediaDevices?.getUserMedia) return this.host.notify("Dictation needs a microphone and a secure (https) page.", undefined, true);
    this.target = currentTarget();
    if (!this.target) {
      this.host.writeToday();
      this.target = currentTarget();
    }
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    this.worker = worker;
    worker.onmessage = (e: MessageEvent<FromWorker>) => this.onMessage(e.data);
    worker.onerror = () => this.fail(new Error("Speech recognition could not be loaded."));
    this.trigger.setAttribute("aria-pressed", "true");
    this.stopBtn.textContent = "Cancel";
    this.stopBtn.disabled = false;
    this.show(LOADING);
    this.line.showPopover();
  }

  private onMessage(message: FromWorker): void {
    switch (message.type) {
      case "progress":
        return this.show(message.percent < 100 ? `Downloading the speech model, one time only: ${message.percent}%` : LOADING);
      case "ready":
        return void this.listen();
      case "partial":
        if (message.words.length) this.show(wordsToText(message.words));
        break;
      case "final":
        this.insert(wordsToText(message.words));
        if (this.closeMicrophone) this.show(LISTENING);
        break;
      case "stopped":
        return this.end();
      case "error":
        return this.fail(new Error(message.text));
    }
    if (this.closeMicrophone && !this.target?.isOpen()) this.stop();
  }

  private async listen(): Promise<void> {
    const worker = this.worker!;
    const send = (message: ToWorker, transfer: Transferable[] = []) => worker.postMessage(message, transfer);
    this.show("Waiting for the microphone…");
    let silent = 0;
    try {
      const close = await openMicrophone(
        (samples) => {
          const wasSilent = silent >= SILENT_SAMPLES;
          silent = samples.some((s) => Math.abs(s) > SILENCE) ? 0 : silent + samples.length;
          if (this.closeMicrophone && wasSilent !== silent >= SILENT_SAMPLES) this.show(silent ? "No sound from the microphone. Is it muted?" : LISTENING);
          send({ type: "audio", samples }, [samples.buffer]);
          if (this.worker === worker && !this.target?.isOpen()) this.stop(); // the note was closed
        },
        () => this.worker === worker && this.stop(),
      );
      if (this.worker !== worker) return close(); // cancelled meanwhile
      this.closeMicrophone = close;
      this.stopBtn.textContent = "Stop";
      this.line.classList.add("listening");
      this.show(LISTENING);
    } catch (error) {
      if (this.worker === worker) this.fail(error);
    }
  }

  /** The last words still arrive after this. */
  private stop(): void {
    if (!this.closeMicrophone) return;
    this.closeMicrophone();
    this.closeMicrophone = null;
    this.line.classList.remove("listening");
    this.stopBtn.disabled = true;
    this.worker!.postMessage({ type: "stop" } satisfies ToWorker);
  }

  private insert(text: string): void {
    if (!text) return;
    if (this.target?.isOpen()) this.target.insert(text);
    else this.homeless.push(text);
  }

  private fail(error: unknown): void {
    this.end();
    this.host.notify(problemText(error), undefined, true);
  }

  private end(): void {
    this.closeMicrophone?.();
    this.closeMicrophone = null;
    this.worker?.terminate();
    this.worker = null;
    this.target = null;
    this.line.classList.remove("listening");
    this.line.hidePopover();
    this.trigger.setAttribute("aria-pressed", "false");
    if (!this.homeless.length) return;
    const text = this.homeless.join(" ");
    this.homeless = [];
    this.host.notify(`The note was closed before this was added: “${text}”`, {
      label: "Copy",
      run: () => void navigator.clipboard.writeText(text).catch(() => this.host.notify(`Could not copy: “${text}”`, undefined, true)),
    }, true);
  }

  private show(text: string): void {
    this.heard.textContent = text;
  }
}
