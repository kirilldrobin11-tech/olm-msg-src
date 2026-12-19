import { icon } from "./icons.js";
import { prefersReducedMotion } from "../state.js";

/* ---------------------------------------------------------
   DOM helpers
   --------------------------------------------------------- */

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);

  for (const [key, value] of Object.entries(props || {})) {
    if (value === null || value === undefined || value === false) continue;

    if (key === "class") el.className = value;
    else if (key === "text") el.textContent = value;
    else if (key === "html") el.innerHTML = value; // trusted markup only
    else if (key === "style") el.style.cssText = String(value);
    else if (key === "data") {
      for (const [dk, dv] of Object.entries(value)) el.dataset[dk] = String(dv);
    } else if (key === "on") {
      for (const [event, fn] of Object.entries(value)) el.addEventListener(event, fn);
    } else if (key === "attrs") {
      for (const [ak, av] of Object.entries(value)) {
        if (av === null || av === undefined || av === false) continue;
        // CSSOM assignment stays allowed under a strict style-src CSP.
        if (ak === "style") el.style.cssText = String(av);
        else el.setAttribute(ak, String(av));
      }
    } else if (key in el && key !== "list" && key !== "form") {
      try {
        el[key] = value;
      } catch {
        el.setAttribute(key, String(value));
      }
    } else {
      el.setAttribute(key, String(value));
    }
  }

  append(el, children);
  return el;
}

export function append(parent, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    parent.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return parent;
}

export function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
  return el;
}

export function frag(...children) {
  const f = document.createDocumentFragment();
  append(f, children);
  return f;
}

/* ---------------------------------------------------------
   Formatting
   --------------------------------------------------------- */

export function formatTime(ts) {
  return new Date(ts).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
}

export function formatDay(ts) {
  const date = new Date(ts);
  const now = new Date();
  const sameYear = date.getFullYear() === now.getFullYear();
  return date.toLocaleDateString("ru-RU", {
    day: "numeric",
    month: "long",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

export function formatDayShort(ts) {
  const date = new Date(ts);
  const now = new Date();
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const diff = dayStart - new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.round(diff / 86400000);

  if (days === 0) return formatTime(ts);
  if (days === 1) return "вчера";
  if (days < 7) return date.toLocaleDateString("ru-RU", { weekday: "short" });
  return date.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" });
}

export function relativeTime(ts) {
  const diff = Date.now() - ts;
  if (diff < 60000) return "только что";
  if (diff < 3600000) return `${Math.floor(diff / 60000)} мин назад`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} ч назад`;
  return formatDayShort(ts);
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function debounce(fn, delay = 250) {
  let timer = 0;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = h("textarea", {
      value: text,
      attrs: { readonly: "", "aria-hidden": "true" },
      class: "sr-only",
    });
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }
}

/* ---------------------------------------------------------
   Buttons
   --------------------------------------------------------- */

export function btn({
  label,
  iconName,
  variant = "secondary",
  size,
  block = false,
  disabled = false,
  loading = false,
  type = "button",
  onClick,
  title,
  ariaLabel,
  className = "",
  attrs = {},
} = {}) {
  const classes = ["btn", `btn--${variant}`];
  if (size === "sm") classes.push("btn--sm");
  if (block) classes.push("btn--block");
  if (className) classes.push(className);

  const el = h(
    "button",
    {
      class: classes.join(" "),
      type,
      disabled: disabled || loading,
      title,
      attrs: { "aria-label": ariaLabel || label || title || "", ...attrs },
      on: onClick ? { click: onClick } : {},
    },
    iconName ? icon(iconName, size === "sm" ? 14 : 17) : null,
    label ? h("span", { text: label }) : null,
  );

  if (loading) el.classList.add("is-loading");

  return el;
}

export function iconBtn(iconName, label, onClick, { bordered = false, size = 18 } = {}) {
  return h(
    "button",
    {
      class: `btn btn--icon${bordered ? " btn--bordered" : ""}`,
      type: "button",
      attrs: { "aria-label": label, title: label },
      on: { click: onClick },
    },
    icon(iconName, size),
  );
}

export function setLoading(button, loading) {
  if (!button) return;
  button.disabled = loading;
  button.classList.toggle("is-loading", loading);
}

/* ---------------------------------------------------------
   Avatar / badges
   --------------------------------------------------------- */

export function hueFor(name = "") {
  let sum = 0;
  for (let i = 0; i < name.length; i += 1) sum += name.charCodeAt(i);
  return sum % 5;
}

export function avatar(name, { size = "md", online = false } = {}) {
  const initials = (name || "?")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] || "")
    .join("")
    .toUpperCase();

  const el = h(
    "div",
    {
      class: `avatar${size === "sm" ? " avatar--sm" : size === "lg" ? " avatar--lg" : ""}`,
      data: { hue: hueFor(name) },
      attrs: { "aria-hidden": "true" },
      text: initials || "?",
    },
    online ? h("span", { class: "avatar__presence" }) : null,
  );

  return el;
}

export function badge(text, variant = "", iconName = null) {
  return h(
    "span",
    { class: `badge${variant ? ` badge--${variant}` : ""}` },
    iconName ? icon(iconName, 11) : null,
    h("span", { text }),
  );
}

/* ---------------------------------------------------------
   Fields
   --------------------------------------------------------- */

export function field({
  label,
  name,
  type = "text",
  placeholder = "",
  iconName = null,
  value = "",
  hint = "",
  autocomplete = "off",
  required = false,
  maxLength,
  inputMode,
  spellcheck = false,
  className = "",
  onInput,
  onEnter,
  autofocus = false,
} = {}) {
  const input = h("input", {
    class: "field__input",
    type,
    name,
    placeholder,
    value,
    autocomplete,
    required,
    spellcheck,
    attrs: {
      ...(maxLength ? { maxlength: String(maxLength) } : {}),
      ...(inputMode ? { inputmode: inputMode } : {}),
    },
    on: {
      input: onInput ? (event) => onInput(event.target.value, event) : undefined,
      keydown: onEnter
        ? (event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              onEnter();
            }
          }
        : undefined,
    },
  });

  const hintEl = hint ? h("div", { class: "field__hint", text: hint }) : null;
  const errorEl = h("div", { class: "field__error hidden" });

  const control = h(
    "div",
    { class: "field__control" },
    iconName ? h("span", { class: "field__icon" }, icon(iconName, 17)) : null,
    input,
  );

  const suffix = h("span", { class: "field__suffix" });

  const el = h(
    "label",
    { class: `field ${className}`.trim() },
    label
      ? h(
          "span",
          { class: "field__label" },
          h("span", { text: label }),
          required ? h("span", { text: "обязательно", class: "dim" }) : null,
        )
      : null,
    control,
    hintEl,
    errorEl,
  );

  if (autofocus) {
    queueMicrotask(() => input.focus());
  }

  return {
    el,
    input,
    control,
    suffix,
    setError(message) {
      control.classList.add("field__control--error");
      errorEl.classList.remove("hidden");
      clear(errorEl);
      errorEl.appendChild(icon("alert", 13));
      errorEl.appendChild(h("span", { text: message }));
    },
    clearError() {
      control.classList.remove("field__control--error");
      errorEl.classList.add("hidden");
      clear(errorEl);
    },
  };
}

export function passwordField(options = {}) {
  const f = field({ ...options, type: "password" });
  let visible = false;

  const toggle = h(
    "button",
    {
      type: "button",
      class: "btn btn--icon",
      attrs: { "aria-label": "Показать пароль", title: "Показать пароль" },
      on: {
        click: () => {
          visible = !visible;
          f.input.type = visible ? "text" : "password";
          toggle.setAttribute("aria-label", visible ? "Скрыть пароль" : "Показать пароль");
          clear(toggle);
          toggle.appendChild(icon(visible ? "eyeOff" : "eye", 16));
          f.input.focus();
        },
      },
    },
    icon("eye", 16),
  );

  f.suffix.appendChild(toggle);
  f.control.appendChild(f.suffix);
  return f;
}

export function checkbox({ label, name, checked = false, required = false, onChange } = {}) {
  const input = h("input", {
    type: "checkbox",
    name,
    checked,
    required,
    on: onChange ? { change: (e) => onChange(e.target.checked) } : {},
  });

  const el = h(
    "label",
    { class: "check" },
    input,
    h("span", { class: "check__box" }),
    h("span", { class: "check__text" }, label),
  );

  return { el, input };
}

export function toggle({ checked = false, onChange, label, name, disabled = false } = {}) {
  const input = h("input", {
    type: "checkbox",
    name,
    checked,
    disabled,
    on: onChange ? { change: (e) => onChange(e.target.checked) } : {},
  });

  const el = h(
    "label",
    { class: "toggle", attrs: { title: label || "" } },
    input,
    h("span", { class: "toggle__track" }),
  );

  return { el, input };
}

/* ---------------------------------------------------------
   Screen header
   --------------------------------------------------------- */

export function screenHead({ index, title, subtitle, actions } = {}) {
  return h(
    "header",
    { class: "screen-head" },
    h(
      "div",
      {},
      index ? h("div", { class: "screen-head__index", text: index }) : null,
      h("h1", { class: "screen-head__title", text: title }),
      subtitle ? h("p", { class: "screen-head__subtitle", text: subtitle }) : null,
    ),
    actions ? h("div", { class: "screen-head__actions" }, actions) : null,
  );
}

/* ---------------------------------------------------------
   Alerts
   --------------------------------------------------------- */

export function alertBox({ variant = "info", title, text, iconName = "info" } = {}) {
  return h(
    "div",
    {
      class: `alert alert--${variant}`,
      attrs: { role: variant === "danger" ? "alert" : "status" },
    },
    h("span", { class: "alert__icon" }, icon(iconName, 15)),
    h(
      "div",
      { class: "alert__body" },
      title ? h("div", { class: "alert__title", text: title }) : null,
      text ? h("div", { class: "alert__text", text }) : null,
    ),
  );
}

/* ---------------------------------------------------------
   Empty / divider / skeleton
   --------------------------------------------------------- */

export function emptyState({ iconName = "chat", title, text, action } = {}) {
  return h(
    "div",
    { class: "empty" },
    h("div", { class: "empty__icon" }, icon(iconName, 24)),
    h("div", { class: "empty__title", text: title }),
    text ? h("p", { class: "empty__text", text }) : null,
    action || null,
  );
}

export function divider(text) {
  return h("div", { class: "divider", text });
}

export function skeleton(width = "100%", height = "12px") {
  return h("div", { class: "skeleton", attrs: { style: `width:${width};height:${height}` } });
}

/* ---------------------------------------------------------
   Toast
   --------------------------------------------------------- */

export function toast({ title, text = "", variant = "info", timeout = 4200 } = {}) {
  const root = document.getElementById("toast-root");
  if (!root) return () => {};

  const iconName = variant === "success" ? "check" : variant === "danger" ? "alert" : "info";

  const el = h(
    "div",
    { class: `toast toast--${variant}`, attrs: { role: "status" } },
    h("span", { class: "toast__icon" }, icon(iconName, 13)),
    h(
      "div",
      { class: "toast__body" },
      h("div", { class: "toast__title", text: title }),
      text ? h("div", { class: "toast__text", text }) : null,
    ),
  );

  root.appendChild(el);

  let timer = setTimeout(remove, timeout);

  function remove() {
    clearTimeout(timer);
    el.classList.add("is-leaving");
    setTimeout(() => el.remove(), 240);
  }

  el.addEventListener("mouseenter", () => clearTimeout(timer));
  el.addEventListener("mouseleave", () => {
    timer = setTimeout(remove, 1600);
  });

  return remove;
}

/* ---------------------------------------------------------
   Modal
   --------------------------------------------------------- */

let openModalCount = 0;
const openModals = new Set();

export function openModal({
  title,
  subtitle = "",
  iconName = null,
  iconTone = "danger",
  body = null,
  actions = [],
  onClose = null,
  wide = false,
  closeLabel = "Закрыть",
} = {}) {
  const root = document.getElementById("modal-root");
  if (!root) return { close() {}, el: null };

  const previousFocus = document.activeElement;
  const modal = h(
    "div",
    {
      class: `modal${wide ? " modal--wide" : ""}`,
      attrs: { role: "dialog", "aria-modal": "true", "aria-label": title },
    },
    h(
      "div",
      { class: "modal__head" },
      iconName
        ? h("div", {
            class: "modal__icon",
            attrs: { style: iconTone === "danger" ? "" : "" },
          }, icon(iconName, 21))
        : null,
      h(
        "div",
        { class: "modal__titles" },
        h("div", { class: "modal__title", text: title }),
        subtitle ? h("div", { class: "modal__subtitle", text: subtitle }) : null,
      ),
      h(
        "button",
        {
          class: "btn btn--icon modal__close",
          type: "button",
          attrs: { "aria-label": closeLabel },
          on: { click: () => close() },
        },
        icon("x", 18),
      ),
    ),
    body ? h("div", { class: "modal__body" }, body) : null,
    actions.length ? h("div", { class: "modal__actions" }, actions) : null,
  );

  const backdrop = h("div", {
    class: "modal-backdrop",
    on: { click: () => close() },
  });

  const wrap = h("div", { class: "modal-root" }, backdrop, modal);
  root.appendChild(wrap);
  openModalCount += 1;
  openModals.add(close);
  document.body.classList.add("no-scroll");

  function onKeydown(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return;
    }
    if (event.key !== "Tab") return;

    const focusables = modal.querySelectorAll(
      'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [href], select:not([disabled]), [tabindex]:not([tabindex="-1"])',
    );
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];

    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  document.addEventListener("keydown", onKeydown);

  const focusTarget = modal.querySelector("input, textarea, button.btn--primary") || modal;
  queueMicrotask(() => focusTarget.focus());

  let closed = false;

  function close(reason = "dismiss") {
    if (closed) return;
    closed = true;
    openModals.delete(close);
    document.removeEventListener("keydown", onKeydown);
    openModalCount = Math.max(0, openModalCount - 1);
    if (openModalCount === 0) document.body.classList.remove("no-scroll");

    // Route changes must clear modals instantly so they never linger over
    // the next screen. A user dismissal gets a short, matching exit so it
    // does not snap shut.
    if (reason === "route" || prefersReducedMotion()) {
      wrap.remove();
    } else {
      wrap.classList.add("is-closing");
      setTimeout(() => wrap.remove(), 180);
    }

    if (previousFocus instanceof HTMLElement) previousFocus.focus();
    if (onClose) onClose(reason);
  }

  return { close, el: modal };
}

export function closeAllModals() {
  [...openModals].forEach((close) => close("route"));
  document.querySelectorAll(".modal-root.is-closing").forEach((el) => el.remove());
}

export function confirmModal({
  title,
  subtitle,
  text,
  confirmLabel = "Подтвердить",
  cancelLabel = "Отмена",
  danger = true,
  onConfirm,
  iconName = "alert",
} = {}) {
  let modal;
  const confirmBtn = btn({
    label: confirmLabel,
    variant: danger ? "danger" : "primary",
    onClick: async () => {
      setLoading(confirmBtn, true);
      try {
        await onConfirm?.();
        modal?.close("confirm");
      } finally {
        setLoading(confirmBtn, false);
      }
    },
  });

  modal = openModal({
    title,
    subtitle,
    iconName,
    body: text ? h("p", { class: "field__hint", text }) : null,
    actions: [
      btn({ label: cancelLabel, variant: "ghost", onClick: () => modal.close("cancel") }),
      confirmBtn,
    ],
  });

  return modal;
}
