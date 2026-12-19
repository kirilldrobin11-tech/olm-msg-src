import { store } from "../state.js";
import { btn, h, screenHead } from "../components/ui.js";
import { dangerWave } from "../motion/effects.js";
import { navigate } from "../router.js";
import { icon } from "../components/icons.js";

const ERRORS = {
  session: {
    code: "401",
    title: "Сессия истекла",
    text: "Срок действия сессии закончился или устройство было отозвано. Войдите снова и разблокируйте ключи паролем.",
    iconName: "lock",
    primary: { label: "Войти снова", path: "/login" },
    secondary: { label: "Восстановить доступ", path: "/recovery" },
  },
  offline: {
    code: "OFF",
    title: "Нет соединения",
    text: "Приложение не может связаться с сервером. Проверьте сеть. Черновики и ключи остаются на устройстве.",
    iconName: "wifiOff",
    primary: { label: "Повторить", reload: true },
    secondary: { label: "На главную", path: "/dialogs" },
  },
  server: {
    code: "500",
    title: "Сервер недоступен",
    text: "Внутренняя ошибка. Сообщения не потеряны: сервер хранит только шифротекст, повторная отправка безопасна.",
    iconName: "server",
    primary: { label: "Повторить", reload: true },
    secondary: { label: "На главную", path: "/dialogs" },
  },
  decrypt: {
    code: "DEC",
    title: "Не удалось расшифровать",
    text: "Сессия повреждена или ключ не совпадает. Не отправляйте новые сообщения до повторной сверки отпечатка.",
    iconName: "alert",
    primary: { label: "Проверить ключ", path: "/chat/3" },
    secondary: { label: "К диалогам", path: "/dialogs" },
  },
  permission: {
    code: "403",
    title: "Доступ запрещён",
    text: "У этого аккаунта нет прав на действие. Если вы считаете это ошибкой, завершите сессию и войдите снова.",
    iconName: "shield",
    primary: { label: "К диалогам", path: "/dialogs" },
    secondary: { label: "Выйти", path: "/login" },
  },
  rate: {
    code: "429",
    title: "Слишком много попыток",
    text: "Сервер временно ограничил запросы. Подождите минуту и попробуйте снова. Это защита от подбора пароля.",
    iconName: "clock",
    primary: { label: "Повторить", reload: true },
    secondary: { label: "На главную", path: "/dialogs" },
  },
  notfound: {
    code: "404",
    title: "Страница не найдена",
    text: "Такого экрана нет. Возможно, ссылка устарела или содержит опечатку.",
    iconName: "search",
    primary: { label: "К диалогам", path: "/dialogs" },
    secondary: { label: "На главную", path: "/login" },
  },
};

export function errorView({ code = "notfound" } = {}) {
  const data = ERRORS[code] || ERRORS.notfound;

  const action = (spec, variant) =>
    btn({
      label: spec.label,
      variant,
      iconName: variant === "primary" ? "arrowRight" : null,
      onClick: () => {
        if (spec.reload) window.location.reload();
        else navigate(spec.path);
      },
    });

  const card = h(
    "div",
    { class: "error-card" },
    h("div", { class: "screen-head__index", attrs: { style: "justify-content:center" } }, "10 / ERROR"),
    h("div", { class: "error-code", text: data.code }),
    h("h1", { class: "error-card__title", text: data.title }),
    h("p", { class: "error-card__text", text: data.text }),
    h(
      "div",
      { class: "error-card__actions" },
      action(data.primary, "primary"),
      action(data.secondary, "secondary"),
    ),
    h(
      "div",
      { class: "error-detail" },
      h("div", { text: `code: ${data.code} · route: ${window.location.hash || "#/"} ` }),
      h("div", { text: `time: ${new Date().toISOString()} · build: 2026.12.03` }),
      h("div", { text: "Secrets are never written to this screen or to logs." }),
    ),
  );

  const wrap = h("div", { class: "view", attrs: { style: "max-width:560px" } }, card);

  dangerWave(card);

  return { el: wrap };
}
