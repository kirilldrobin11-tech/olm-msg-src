import { h } from "./ui.js";
import { toast } from "./ui.js";

export function fingerprintBlock(value, { label = "Отпечаток ключа", tone = "" } = {}) {
  const groups = String(value || "").trim().split(/\s+/);

  return h(
    "div",
    { class: `fingerprint${tone ? ` fingerprint--${tone}` : ""}` },
    h(
      "div",
      { class: "fingerprint__label" },
      h("span", { text: label }),
      h("span", { text: "SHA-256 · 8 групп" }),
    ),
    h(
      "div",
      { class: "fingerprint__value" },
      ...groups.map((group) => h("span", { text: group })),
    ),
  );
}

export function downloadBackup(payload) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const link = h("a", {
    href: url,
    download: `olm-msg-${payload?.username || "account"}-backup.json`,
  });
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  toast({
    title: "Резервная копия сохранена",
    text: "Файл содержит только шифротекст и публичные параметры KDF.",
    variant: "success",
  });
}
