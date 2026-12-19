import { api, ApiError } from "../api/client.js";
import { store } from "../state.js";
import { brandMark } from "../components/brand.js";
import {
  alertBox,
  btn,
  clear,
  field,
  h,
  passwordField,
  setLoading,
  toast,
} from "../components/ui.js";
import { dangerWave, lockRings, scan, secureTransition } from "../motion/effects.js";
import { navigate } from "../router.js";
import { icon } from "../components/icons.js";

export function unlockView() {
  const user = store.get().user;

  const idField = field({
    label: "ID пользователя",
    name: "username",
    iconName: "user",
    value: user?.username || localStorage.getItem("olm.lastId") || "",
    autocomplete: "username",
  });
  idField.input.disabled = true;

  const passField = passwordField({
    label: "Пароль",
    name: "password",
    iconName: "lock",
    placeholder: "пароль от резервной копии",
    autocomplete: "current-password",
    required: true,
    onInput: () => passField.clearError(),
    onEnter: () => submit(),
  });

  const errorSlot = h("div");

  const unlockBtn = btn({
    label: "Разблокировать",
    variant: "primary",
    iconName: "unlock",
    block: true,
    type: "submit",
  });

  const rings = h(
    "div",
    { class: "lock-rings is-active" },
    h("span", { class: "lock-rings__ring" }),
    h("span", { class: "lock-rings__ring" }),
    h("span", { class: "lock-rings__ring" }),
    h("div", { class: "lock-rings__core" }, icon("lock", 20)),
  );

  function showError(title, text) {
    clear(errorSlot);
    errorSlot.appendChild(alertBox({ variant: "danger", title, text, iconName: "alert" }));
  }

  async function submit() {
    clear(errorSlot);
    passField.clearError();

    const password = passField.input.value;
    if (!password) {
      passField.setError("Введите пароль.");
      passField.input.focus();
      return;
    }

    setLoading(unlockBtn, true);
    lockRings(rings, true);

    try {
      await api.unlock(password);
      const me = await api.me();
      store.set({ user: me, locked: false });
      const list = await api.dialogs();
      store.set({
        dialogs: list,
        unreadTotal: list.reduce((sum, d) => sum + d.unread, 0),
      });

      toast({
        title: "Устройство разблокировано",
        text: "Ключи расшифрованы локально.",
        variant: "success",
      });
      secureTransition(card, { onDone: () => navigate("/dialogs") });
    } catch (error) {
      const apiError = error instanceof ApiError ? error : null;
      showError("Не удалось разблокировать", apiError?.message || "Проверьте пароль.");
      passField.setError(apiError?.message || "Неверный пароль.");
      dangerWave(card);
    } finally {
      setLoading(unlockBtn, false);
    }
  }

  async function logout() {
    await api.logout();
    store.set({ user: null, dialogs: [], unreadTotal: 0 });
    navigate("/login");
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
    idField.el,
    passField.el,
    errorSlot,
    unlockBtn,
  );

  const card = h(
    "section",
    { class: "auth-card" },
    h(
      "div",
      { class: "auth-card__brand" },
      brandMark({ className: "auth-brand", href: null }),
      h("span", { class: "auth-card__index", text: "03 / AUTH" }),
    ),
    h("div", { class: "auth-lock__rings" }, rings),
    h("h1", { class: "auth-card__title", text: "Разблокировка" }),
    h("p", {
      class: "auth-card__subtitle",
      text: "Сессия сохранена, но ключи зашифрованы. Введите пароль, чтобы расшифровать их на этом устройстве.",
    }),
    h(
      "div",
      { class: "auth-device", attrs: { style: "margin-bottom:16px" } },
      h("div", { class: "auth-device__icon" }, icon("phone", 16)),
      h(
        "div",
        { class: "auth-device__body" },
        h("div", { class: "auth-device__name", text: user?.device || "Это устройство" }),
        h("div", { class: "auth-device__meta", text: "Активное устройство · локальная сессия" }),
      ),
      h("span", { class: "status-dot status-dot--online" }),
    ),
    form,
    h(
      "div",
      { class: "auth-card__alt" },
      btn({
        label: "Выйти",
        variant: "ghost",
        size: "sm",
        iconName: "logout",
        onClick: logout,
      }),
      btn({
        label: "Восстановить доступ",
        variant: "link",
        onClick: () => navigate("/recovery"),
      }),
    ),
    h("p", {
      class: "field__hint",
      attrs: { style: "margin-top:14px" },
      text: "Пароль не хранится на устройстве: он выводит ключ Argon2id для расшифровки локальной копии.",
    }),
  );

  const view = h("div", { class: "view", attrs: { style: "max-width:440px" } }, card);

  scan(card, { duration: 900 });

  return { el: view };
}
