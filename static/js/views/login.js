import { api, ApiError } from "../api/client.js";
import { store } from "../state.js";
import { brandMark } from "../components/brand.js";
import {
  alertBox,
  btn,
  checkbox,
  field,
  h,
  passwordField,
  setLoading,
  toast,
  clear,
} from "../components/ui.js";
import { dangerWave, secureTransition } from "../motion/effects.js";
import { navigate } from "../router.js";
import { icon } from "../components/icons.js";

export function loginView() {
  const remembered = localStorage.getItem("olm.lastId") || "";

  const idField = field({
    label: "ID пользователя",
    name: "username",
    iconName: "user",
    placeholder: "например, kirill",
    autocomplete: "username",
    required: true,
    value: remembered,
    onInput: () => idField.clearError(),
  });

  const passField = passwordField({
    label: "Пароль",
    name: "password",
    iconName: "lock",
    placeholder: "12+ символов",
    autocomplete: "current-password",
    required: true,
    onInput: () => passField.clearError(),
    onEnter: () => submit(),
  });

  const remember = checkbox({
    label: "Запомнить ID на этом устройстве",
    name: "remember",
    checked: Boolean(remembered),
  });

  const errorSlot = h("div");
  const offlineSlot = h("div");

  const submitBtn = btn({
    label: "Войти",
    variant: "primary",
    iconName: "arrowRight",
    block: true,
    type: "submit",
  });

  function showError(title, text) {
    clear(errorSlot);
    errorSlot.appendChild(alertBox({ variant: "danger", title, text, iconName: "alert" }));
  }

  async function submit() {
    clear(errorSlot);
    idField.clearError();
    passField.clearError();

    const username = idField.input.value.trim();
    const password = passField.input.value;

    if (!username) {
      idField.setError("Введите ID пользователя.");
      idField.input.focus();
      return;
    }
    if (!password) {
      passField.setError("Введите пароль.");
      passField.input.focus();
      return;
    }

    setLoading(submitBtn, true);

    try {
      const user = await api.login(username, password);
      store.set({ user, locked: false });

      if (remember.input.checked) localStorage.setItem("olm.lastId", username);
      else localStorage.removeItem("olm.lastId");

      const list = await api.dialogs();
      store.set({
        dialogs: list,
        unreadTotal: list.reduce((sum, d) => sum + d.unread, 0),
      });

      toast({
        title: "Сессия открыта",
        text: "Ключи расшифрованы локально. Добро пожаловать.",
        variant: "success",
      });

      secureTransition(card, { onDone: () => navigate("/dialogs") });
    } catch (error) {
      const apiError = error instanceof ApiError ? error : null;
      showError(
        "Не удалось войти",
        apiError?.message || "Сервер недоступен. Проверьте соединение.",
      );
      dangerWave(card);
    } finally {
      setLoading(submitBtn, false);
    }
  }

  const form = h(
    "form",
    {
      class: "auth-card__form",
      novalidate: true,
      on: {
        submit: (event) => {
          event.preventDefault();
          submit();
        },
      },
    },
    offlineSlot,
    idField.el,
    passField.el,
    h(
      "div",
      { class: "auth-card__meta" },
      remember.el,
      h(
        "button",
        {
          class: "btn btn--link",
          type: "button",
          on: { click: () => navigate("/recovery") },
          text: "Забыли пароль?",
        },
      ),
    ),
    errorSlot,
    submitBtn,
  );

  const demoHint = h(
    "p",
    {
      class: "field__hint",
      attrs: { style: "margin-top:16px;text-align:center" },
      text: "При входе ключи расшифровываются локально. Новый вход отзывает предыдущую сессию.",
    },
  );

  const card = h(
    "section",
    { class: "auth-card", attrs: { "aria-labelledby": "login-title" } },
    h(
      "div",
      { class: "auth-card__brand" },
      brandMark({ className: "auth-brand", href: null }),
      h("span", { class: "auth-card__index", text: "01 / AUTH" }),
    ),
    h("h1", { class: "auth-card__title", id: "login-title", text: "Вход" }),
    h("p", {
      class: "auth-card__subtitle",
      text: "Личный мессенджер с оконечным шифрованием. Ключи остаются на устройстве, сервер видит только шифротекст.",
    }),
    form,
    demoHint,
    h(
      "div",
      { class: "auth-card__alt" },
      h("span", { text: "Нет аккаунта?" }),
      btn({
        label: "Создать",
        variant: "secondary",
        size: "sm",
        iconName: "plus",
        onClick: () => navigate("/register"),
      }),
    ),
  );

  function updateOffline() {
    clear(offlineSlot);
    if (!navigator.onLine) {
      offlineSlot.appendChild(
        alertBox({
          variant: "warning",
          title: "Нет сети",
          text: "Вход временно недоступен. Проверьте соединение.",
          iconName: "wifiOff",
        }),
      );
      submitBtn.disabled = true;
    } else {
      submitBtn.disabled = false;
    }
  }

  updateOffline();
  window.addEventListener("online", updateOffline);
  window.addEventListener("offline", updateOffline);

  const view = h(
    "div",
    { class: "view", attrs: { style: "max-width:440px" } },
    card,
  );

  return {
    el: view,
    destroy() {
      window.removeEventListener("online", updateOffline);
      window.removeEventListener("offline", updateOffline);
    },
  };
}
