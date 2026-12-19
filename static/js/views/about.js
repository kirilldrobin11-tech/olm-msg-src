import { api } from "../api/client.js";
import { alertBox, btn, h, toast } from "../components/ui.js";
import { decryptReveal } from "../motion/effects.js";
import { navigate } from "../router.js";
import { icon } from "../components/icons.js";

function manifestItem(label, value) {
  return h(
    "div",
    { class: "about-manifest__item" },
    h("dt", { text: label }),
    typeof value === "string" ? h("dd", { text: value }) : value,
  );
}

export function aboutView() {
  const versionValue = h("dd", { text: "…" });
  const buildValue = h("dd", { text: "…" });
  const commitValue = h("dd", { text: "…" });

  const wordmark = h(
    "div",
    { class: "about-wordmark is-veiled", attrs: { "aria-hidden": "true" } },
    "OLM MSG",
  );

  const stage = h(
    "div",
    { class: "about-hero__stage" },
    wordmark,
  );

  const hero = h(
    "section",
    { class: "about-hero", attrs: { "aria-label": "OLM MSG — спецификация" } },
    stage,
    h(
      "dl",
      { class: "about-manifest" },
      manifestItem("Версия", versionValue),
      manifestItem("Сборка", buildValue),
      manifestItem("Коммит", commitValue),
      manifestItem("Протокол", "Olm · Double Ratchet"),
      manifestItem("Криптоядро", "vodozemac 0.11.2"),
      manifestItem("Лицензия", "Apache-2.0"),
    ),
  );

  const head = h(
    "header",
    { class: "about-head" },
    h("p", { class: "about-index", text: "12 / About" }),
    h("h1", { class: "about-title", text: "О приложении" }),
    h("p", {
      class: "about-lead",
      text: "Защищённый мессенджер для небольшого круга людей. Только текст, только тёмная тема, одно активное устройство и честная криптография без маркетинговых обещаний.",
    }),
  );

  const techs = [
    ["Vodozemac", "Olm / Double Ratchet, Curve25519 + Ed25519. Обёртка WASM.", "0.11.2"],
    ["Argon2id", "Вывод ключа из пароля на клиенте и хеширование на сервере.", "hash-wasm · argon2-cffi"],
    ["AES-256-GCM", "Локальное шифрование account- и session-pickle.", "WebCrypto"],
    ["Flask + SQLite", "JSON API, WAL, foreign keys, SSE без брокера.", "сервер"],
    ["Vanilla JS", "SPA без фреймворка, WebCrypto, IndexedDB.", "клиент"],
    ["Self-hosted fonts", "Golos Text, JetBrains Mono, Handjet. Без CDN.", "OFL"],
  ].map(([title, text, ver]) =>
    h(
      "div",
      { class: "tech-row" },
      h("div", { class: "tech-row__mark" }, icon("cpu", 14)),
      h(
        "div",
        { class: "tech-row__body" },
        h("div", { class: "tech-row__title", text: title }),
        h("div", { class: "tech-row__text", text }),
      ),
      h("span", { class: "tech-row__ver", text: ver }),
    ),
  );

  const principles = [
    ["Сервер видит только шифротекст", "Приватные ключи и ratchet-состояние остаются в браузере. Бэкап аккаунта зашифрован паролем."],
    ["Одно активное устройство", "Новый вход отзывает старую сессию. Мультидевайс — вне v1."],
    ["TOFU и ручная сверка", "При первом контакте ключ принимается без доверия. Отпечаток сверяется по второму каналу."],
    ["История не восстанавливается", "Account-бэкап содержит identity и prekeys, но не сообщения. Это следствие Forward Secrecy."],
    ["Только текст", "Ни файлов, ни изображений, ни voice. Меньше поверхности атаки и storage-кода."],
    ["Только тёмная тема", "Один набор токенов, без фиктивных переключателей."],
  ].map(([title, text]) =>
    h(
      "div",
      { class: "tech-row" },
      h("div", { class: "tech-row__mark" }, icon("shieldCheck", 14)),
      h(
        "div",
        { class: "tech-row__body" },
        h("div", { class: "tech-row__title", text: title }),
        h("div", { class: "tech-row__text", text }),
      ),
    ),
  );

  const view = h(
    "div",
    { class: "view about-page" },
    head,
    h(
      "div",
      { class: "stack gap-4" },
      hero,
      alertBox({
        variant: "success",
        title: "E2E включён",
        text: "Сообщения шифруются в браузере через Olm (Curve25519 + Double Ratchet) и хранятся на сервере только как шифротекст. Пароль защищает локальную копию ключей через Argon2id и AES-256-GCM.",
        iconName: "shieldCheck",
      }),
      h(
        "div",
        { class: "about-columns" },
        h(
          "section",
          { class: "panel" },
          h("div", { class: "panel__head" }, h("span", { class: "panel__title", text: "Технологии" })),
          h("div", { class: "panel__body" }, h("div", { class: "tech-list" }, techs)),
        ),
        h(
          "section",
          { class: "panel" },
          h("div", { class: "panel__head" }, h("span", { class: "panel__title", text: "Принципы" })),
          h("div", { class: "panel__body" }, h("div", { class: "tech-list" }, principles)),
        ),
      ),
      h(
        "div",
        { class: "about-actions" },
        btn({
          label: "Проверить эффекты",
          variant: "secondary",
          size: "sm",
          iconName: "sparkle",
          onClick: () => navigate("/kit"),
        }),
        btn({
          label: "Лицензии",
          variant: "ghost",
          size: "sm",
          iconName: "file",
          onClick: () =>
            toast({
              title: "Лицензии",
              text: "Vodozemac — Apache-2.0. Шрифты — SIL OFL 1.1. Код приложения — определяется владельцем.",
              variant: "info",
            }),
        }),
      ),
      h("p", {
        class: "about-footnote",
        text: "OLM MSG · 2026 · без вложений, трекеров и светлой темы.",
      }),
    ),
  );

  // The reveal scene measures the wordmark after it is in the DOM and
  // scans the real Handjet glyphs into view through a dot field.
  let cleanupDecrypt = () => {};
  let decryptFrame = requestAnimationFrame(() => {
    decryptFrame = 0;
    const uncover = () => wordmark.classList.remove("is-veiled");
    cleanupDecrypt = decryptReveal(wordmark, {
      duration: 800,
      onFirstFrame: uncover,
      onDone: uncover,
    });
  });

  api
    .version()
    .then((data) => {
      versionValue.textContent = data.version;
      buildValue.textContent = data.build;
      commitValue.textContent = data.commit;
    })
    .catch(() => {
      versionValue.textContent = "1.0.0";
      buildValue.textContent = "2026.12.02";
      commitValue.textContent = "dev";
    });

  return {
    el: view,
    destroy() {
      if (decryptFrame) cancelAnimationFrame(decryptFrame);
      cleanupDecrypt();
    },
  };
}
