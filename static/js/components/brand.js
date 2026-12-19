import { h, append } from "./ui.js";

export function brandMark({ className = "topbar__brand", href = "#/dialogs" } = {}) {
  const el = href
    ? h("a", { class: className, href, attrs: { "aria-label": "OLM MSG" } })
    : h("div", { class: className });

  append(el, [
    h("span", { class: "brand-bracket", text: "[" }),
    h("span", { text: "OLM" }),
    h("span", { class: "brand-bracket", text: "]" }),
    h("span", { text: "MSG" }),
    h("span", { class: "brand-dot" }),
  ]);

  return el;
}
