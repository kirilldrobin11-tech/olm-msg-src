import { api, ApiError } from "../api/client.js";
import {
  alertBox,
  avatar,
  badge,
  btn,
  clear,
  field,
  h,
  screenHead,
  setLoading,
  toast,
} from "../components/ui.js";
import { fingerprintBlock } from "../components/security.js";
import { dangerWave, scan, secureTransition } from "../motion/effects.js";
import { navigate } from "../router.js";
import { icon } from "../components/icons.js";

function formatCode(raw) {
  const clean = String(raw || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 6);
  return clean.length > 2 ? `${clean.slice(0, 2)}-${clean.slice(2)}` : clean;
}

export function newDialogView() {
  const errorSlot = h("div");
  const resultSlot = h("div");

  const codeField = field({
    label: "Код собеседника",
    name: "code",
    iconName: "hash",
    placeholder: "XX-XXXX",
    maxLength: 7,
    className: "code-input",
    autofocus: true,
    hint: "Код из 6 символов. Его можно скопировать в профиле собеседника.",
    onInput: (value) => {
      const formatted = formatCode(value);
      if (codeField.input.value !== formatted) codeField.input.value = formatted;
      codeField.clearError();
      clear(errorSlot);
    },
    onEnter: () => find(),
  });

  const findBtn = btn({
    label: "Найти",
    variant: "primary",
    iconName: "search",
    onClick: () => find(),
  });

  function showError(title, text) {
    clear(errorSlot);
    errorSlot.appendChild(alertBox({ variant: "danger", title, text, iconName: "alert" }));
    dangerWave(formCard);
  }

  async function find() {
    clear(errorSlot);
    clear(resultSlot);
    codeField.clearError();

    const code = codeField.input.value.trim();
    if (code.replace(/[^A-Z0-9]/gi, "").length !== 6) {
      codeField.setError("Введите 6 символов, например A3-8XK2.");
      codeField.input.focus();
      return;
    }

    setLoading(findBtn, true);
    scan(formCard, { duration: 900 });

    try {
      const user = await api.lookup(code);
      renderResult(user);
    } catch (error) {
      const apiError = error instanceof ApiError ? error : null;
      showError("Пользователь не найден", apiError?.message || "Проверьте код и попробуйте снова.");
      codeField.setError(apiError?.message || "Проверьте код.");
    } finally {
      setLoading(findBtn, false);
    }
  }

  function renderResult(user) {
    clear(resultSlot);

    const resultCard = h(
      "div",
      { class: "lookup-result" },
      h(
        "div",
        { class: "lookup-result__head" },
        avatar(user.name, { size: "lg", online: user.online }),
        h(
          "div",
          { class: "grow" },
          h("div", { class: "lookup-result__name", text: user.name }),
          h("div", { class: "lookup-result__handle", text: `@${user.username}` }),
          h(
            "div",
            { class: "row gap-2", attrs: { style: "margin-top:8px;flex-wrap:wrap" } },
            user.online ? badge("в сети", "green") : badge("не в сети", ""),
            badge("первый контакт", "purple", "sparkle"),
          ),
        ),
      ),
      fingerprintBlock(user.fingerprint, { label: "Отпечаток ключа собеседника" }),
      h(
        "div",
        { attrs: { style: "margin-top:12px" } },
        alertBox({
          variant: "warning",
          title: "Сверьте отпечаток до отправки секретов",
          text: "При первом контакте ключ принимается по модели TOFU. Сравните группы по независимому каналу — например, голосом.",
          iconName: "shield",
        }),
      ),
      h(
        "div",
        { class: "lookup-result__actions" },
        btn({
          label: "Начать диалог",
          variant: "primary",
          iconName: "arrowRight",
          onClick: () => start(user, resultCard),
        }),
        btn({
          label: "Другой код",
          variant: "ghost",
          onClick: () => {
            clear(resultSlot);
            codeField.input.value = "";
            codeField.input.focus();
          },
        }),
      ),
    );

    resultSlot.appendChild(resultCard);
    scan(resultCard, { duration: 1100 });
  }

  async function start(user, resultCard) {
    const startBtn = resultCard.querySelector(".btn--primary");
    setLoading(startBtn, true);
    try {
      const dialog = await api.startDialog(user.id);
      toast({
        title: `Диалог с ${user.name}`,
        text: "Ключ сохранён. Отправьте первое сообщение.",
        variant: "success",
      });
      secureTransition(resultCard, { onDone: () => navigate(`/chat/${dialog.id}`) });
    } catch (error) {
      setLoading(startBtn, false);
      showError("Не удалось начать диалог", error.message);
    }
  }

  const formCard = h(
    "section",
    { class: "card card--pad", attrs: { style: "max-width:640px" } },
    h(
      "div",
      { class: "stack gap-4" },
      codeField.el,
      h("div", { class: "row gap-2" }, findBtn),
      errorSlot,
      h("div", { class: "divider", text: "или" }),
      h(
        "div",
        {},
        h("div", { class: "field__label", attrs: { style: "margin-bottom:8px" } }, "Где взять код"),
        h("p", {
          class: "field__hint",
          text: "Код из 6 символов находится в профиле собеседника. Попросите его прислать код по другому каналу связи — например, голосом или лично.",
        }),
      ),
      resultSlot,
    ),
  );

  const infoCard = h(
    "aside",
    { class: "panel", attrs: { style: "max-width:640px" } },
    h("div", { class: "panel__head" }, h("span", { class: "panel__title", text: "Как это работает" })),
    h(
      "div",
      { class: "panel__body stack gap-3" },
      step("1", "Найдите человека по коду", "Код уникален и не содержит персональных данных."),
      step("2", "Сверьте отпечаток", "Сравните 8 групп символов по независимому каналу."),
      step("3", "Начните диалог", "Первое сообщение установит Olm-сессию."),
      h(
        "p",
        { class: "field__hint", attrs: { style: "margin-top:4px" } },
        "Поиск идёт по публичному коду через сервер. Приватные ключи остаются в браузере.",
      ),
    ),
  );

  const view = h(
    "div",
    { class: "view view--narrow" },
    screenHead({
      index: "06 / NEW",
      title: "Новый диалог",
      subtitle: "Введите уникальный код. Перед первым сообщением проверьте отпечаток ключа.",
      actions: btn({
        label: "Назад",
        variant: "ghost",
        size: "sm",
        iconName: "chevronLeft",
        onClick: () => navigate("/dialogs"),
      }),
    }),
    h("div", { class: "stack gap-4" }, formCard, infoCard),
  );

  return { el: view };
}

function step(number, title, text) {
  return h(
    "div",
    { class: "row gap-3", attrs: { style: "align-items:flex-start" } },
    h(
      "span",
      {
        class: "step__marker",
        attrs: { style: "border-color:var(--border);color:var(--text-3)" },
        text: number,
      },
    ),
    h(
      "div",
      {},
      h("div", { class: "settings-row__title", text: title }),
      h("div", { class: "settings-row__desc", text: text }),
    ),
  );
}
