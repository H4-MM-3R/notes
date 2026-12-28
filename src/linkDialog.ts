import { button, h } from "./dom";

interface Link {
  text: string;
  address: string;
}

/**
 * Ask for the text and the address of a link. `text` is null if it can't be changed here,
 * `address` is empty for a new link. `check` tells whether an address is usable.
 * Gives null when cancelled and "remove" to keep only the text.
 */
export function askForLink({ text, address }: { text: string | null; address: string }, check: (address: string) => boolean): Promise<Link | "remove" | null> {
  return new Promise((resolve) => {
    let answer: Link | "remove" | null = null;
    const textField = h("input", { type: "text", value: text ?? "", placeholder: "Same as the address", autocomplete: "off" });
    const addressField = h("input", { type: "text", inputMode: "url", value: address, placeholder: "https://", autocomplete: "off", spellcheck: false, attrs: { autocapitalize: "off", "aria-describedby": "link-message" } });
    const message = h("p", { id: "link-message", className: "summary", attrs: { role: "status" } });
    const title = address ? "Edit link" : "Add link";
    const form = h("form", { noValidate: true },
      h("h2", {}, title),
      text !== null && h("label", {}, "Text", textField),
      h("label", {}, "Address", addressField),
      message,
      h("div", { className: "row" },
        address !== "" && button("Remove link", () => finish("remove")),
        h("span", { className: "spacer" }),
        button("Cancel", () => el.close()),
        h("button", { type: "submit", className: "primary" }, address ? "Save" : "Add")));
    const el = h("dialog", { className: "link-dialog", attrs: { "aria-label": title } }, form);
    const finish = (a: typeof answer) => {
      answer = a;
      el.close();
    };
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const wanted = addressField.value.trim();
      if (check(wanted)) return finish({ text: textField.value.trim() || wanted, address: wanted });
      message.textContent = wanted ? "That isn't an address a link can have." : "";
      addressField.focus(); // after the text, Enter leads here
    });
    el.addEventListener("close", () => {
      el.remove();
      resolve(answer);
    });
    document.body.append(el);
    el.showModal();
    const first = text === "" ? textField : addressField;
    first.focus();
    first.select();
  });
}
