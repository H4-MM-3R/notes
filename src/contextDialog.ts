import type { OwnerChange, OwnerView } from "../server/context/ownerHandler";
import { button, h } from "./dom";
import { copyWithFeedback } from "./noteView";
import { getToken } from "./sync";

const MIN_PASSWORD = 12;
const days = (n: number) => (n === 1 ? "1 day" : `${n} days`);

/** The owner's settings for /context. They live on the server; nothing is kept here. */
export class ContextDialog {
  readonly el: HTMLDialogElement;
  private body = h("div", { className: "context-settings" });
  private message = h("p", { className: "summary", attrs: { role: "status" } });

  constructor() {
    this.el = h("dialog", { className: "context-dialog", attrs: { "aria-label": "Context access" } },
      h("div", { className: "row" }, h("h2", {}, "Context access"), h("span", { className: "spacer" }), button("Close", () => this.el.close())),
      h("p", { className: "hint" }, "A read-only page with your recent notes, for an assistant that signs in with its own password. Anything tagged #private is left out."),
      this.body,
      this.message,
    );
    this.el.addEventListener("click", (e) => {
      if (e.target === this.el) this.el.close();
    });
  }

  show(): void {
    this.body.replaceChildren();
    this.el.showModal();
    void this.request();
  }

  private async request(change?: OwnerChange, done = ""): Promise<void> {
    this.message.textContent = change ? "Saving…" : "Loading…";
    if (!getToken()) return void (this.message.textContent = "Unlock sync first: these settings need your sync token.");
    try {
      const res = await fetch("/api/context-settings", {
        method: change ? "PUT" : "GET",
        cache: "no-store",
        headers: { Authorization: `Bearer ${getToken()}`, "Content-Type": "application/json" },
        // Notes are dated by this device's calendar, so the page has to use the same one.
        body: change && JSON.stringify({ timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, ...change }),
      });
      if (res.status === 401) return void (this.message.textContent = "Your sync token was not accepted.");
      if (!res.ok) throw new Error();
      this.render((await res.json()) as OwnerView);
      this.message.textContent = done;
    } catch {
      this.message.textContent = change
        ? "Could not save. Open this window again to see the current settings."
        : "Could not reach the server. These settings are only available on the deployed site.";
      if (change) this.body.replaceChildren(); // the controls may no longer show the truth
    }
  }

  private render(s: OwnerView): void {
    const toggle = (label: string, hint: string, checked: boolean, change: (on: boolean) => OwnerChange, disabled = false) =>
      h("div", {},
        h("label", {}, h("input", { type: "checkbox", checked, disabled, onchange: (e) => void this.request(change((e.target as HTMLInputElement).checked), "Saved.") }), label),
        h("p", { className: "hint" }, hint));
    const choice = (label: string, options: number[], value: number, change: (n: number) => OwnerChange) => {
      const select = h("select", {}, ...options.map((n) => h("option", { value: String(n) }, days(n))));
      select.value = String(value);
      select.addEventListener("change", () => void this.request(change(Number(select.value)), "Saved."));
      return h("label", {}, label, select);
    };
    const url = `${location.origin}/context`;
    const copy = button("Copy", () => void copyWithFeedback(copy, url));
    const password = h("input", { type: "password", autocomplete: "new-password", minLength: MIN_PASSWORD, required: true, attrs: { "aria-label": "New context password" }, placeholder: `At least ${MIN_PASSWORD} characters` });
    const passwordForm = h("form", { className: "row" }, password, h("button", { type: "submit" }, s.hasPassword ? "Change password" : "Set password"));
    passwordForm.addEventListener("submit", (e) => {
      e.preventDefault();
      void this.request({ password: password.value }, "Password saved. Everyone has to sign in again.");
    });

    this.body.replaceChildren(
      h("div", {}, passwordForm, h("p", { className: "hint" }, s.hasPassword
        ? "Changing it signs everyone out. It can't be shown again."
        : "Set this first. Use a different one than your sync token.")),
      toggle("Enable context access", "Whoever has the password can read the page until you turn this off.", s.enabled, (enabled) => ({ enabled }), !s.hasPassword),
      toggle("Share my real notes", "Off, the page only shows a test text, to check that signing in works.", s.live, (live) => ({ live })),
      toggle("Also share the scratchpad", "It can hold things you only copied. #private works there too.", s.shareScratchpad, (shareScratchpad) => ({ shareScratchpad })),
      h("div", {},
        h("div", { className: "row" },
          choice("Default period", [7, 30, 90, 365], s.days, (d) => ({ days: d })),
          choice("Session inactivity timeout", [1, 7, 30, 90], s.sessionDays, (d) => ({ sessionDays: d }))),
        h("p", { className: "hint" }, "Each successful visit renews the session. It expires after the inactivity timeout without one.")),
      h("div", { className: "row" }, h("code", {}, url), copy),
      h("div", { className: "row" },
        button("Sign out all readers", () => void this.request({ revoke: true }, "All readers were signed out.")),
        h("span", { className: "hint" }, `Last read: ${s.lastAccess ? new Date(s.lastAccess).toLocaleString() : "never"}`)),
    );
  }
}
