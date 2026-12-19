import { api, ApiError } from "../api/client.js";
import { store } from "../state.js";
import {
  alertBox,
  avatar,
  badge,
  btn,
  clear,
  confirmModal,
  copyText,
  field,
  h,
  openModal,
  passwordField,
  screenHead,
  setLoading,
  toast,
} from "../components/ui.js";
import { downloadBackup, fingerprintBlock } from "../components/security.js";
import { dangerWave, scan, secureTransition } from "../motion/effects.js";
import { navigate } from "../router.js";
import { icon } from "../components/icons.js";

export function profileView() {
  const view = h("div", { class: "view" });
  let sessions = [];
  let sessionsLoaded = false;

  function metaRow(label, value, action = null) {
    return h(
      "div",
      { class: "meta-row" },
      h("span", { class: "meta-row__label", text: label }),
      h("span", { class: "meta-row__value" }, value, action),
    );
  }

  function codeBlock(user) {
    const copyBtn = btn({
      label: "Копировать",
      variant: "ghost",
      size: "sm",
      iconName: "copy",
      onClick: async () => {
        const ok = await copyText(user.code);
        toast({
          title: ok ? "Код скопирован" : "Не удалось скопировать",
          variant: ok ? "success" : "danger",
        });
      },
    });

    return h(
      "div",
      { class: "code-box", attrs: { style: "margin-top:12px" } },
      h("div", { class: "code-box__value", text: user.code }),
      copyBtn,
    );
  }

  function renderSessions(container) {
    clear(container);

    if (!sessionsLoaded) {
      container.appendChild(
        h(
          "div",
          { class: "stack gap-3" },
          h("div", { class: "skeleton", attrs: { style: "height:52px" } }),
          h("div", { class: "skeleton", attrs: { style: "height:52px" } }),
        ),
      );
      return;
    }

    if (!sessions.length) {
      container.appendChild(
        h("p", { class: "field__hint", text: "Других активных сессий нет." }),
      );
      return;
    }

    sessions.forEach((session) => {
      container.appendChild(
        h(
          "div",
          { class: "session-row" },
          h("div", { class: "session-row__icon" }, icon(session.current ? "phone" : "globe", 16)),
          h(
            "div",
            { class: "session-row__body" },
            h(
              "div",
              { class: "session-row__title" },
              h("span", { text: session.device }),
              session.current ? badge("это устройство", "green") : null,
            ),
            h("div", {
              class: "session-row__meta",
              text: `${session.location} · ${session.current ? "сейчас" : "был(а) " + new Date(session.lastSeen).toLocaleDateString("ru-RU")}`,
            }),
          ),
        ),
      );
    });
  }

  function render() {
    const user = store.get().user;
    if (!user) {
      navigate("/login");
      return;
    }

    clear(view);

    const identity = h(
      "section",
      { class: "profile-identity" },
      h(
        "div",
        { class: "profile-identity__head" },
        avatar(user.name, { size: "lg", online: true }),
        h(
          "div",
          { class: "grow" },
          h("div", { class: "profile-identity__name", text: user.name }),
          h("div", { class: "profile-identity__handle", text: `@${user.username} · в сети` }),
        ),
        h("span", { class: "badge badge--green" }, icon("shieldCheck", 11), h("span", { text: "Ключ активен" })),
      ),
      h(
        "div",
        { class: "profile-identity__rows" },
        metaRow("ID пользователя", h("b", { text: user.username })),
        metaRow("Устройство", user.device),
        metaRow("Аккаунт создан", new Date(user.createdAt).toLocaleDateString("ru-RU")),
        metaRow("Активная сессия", "1 из 1", badge("одно устройство", "")),
      ),
      codeBlock(user),
    );

    const fingerprintPanel = h(
      "section",
      { class: "panel" },
      h(
        "div",
        { class: "panel__head" },
        h("span", { class: "panel__title", text: "Отпечаток ключа" }),
        h(
          "div",
          { class: "row gap-1" },
          btn({
            label: "Сверить",
            variant: "ghost",
            size: "sm",
            iconName: "scan",
            onClick: () => {
              scan(fingerprintPanel, { duration: 1200 });
              setTimeout(() => {
                toast({
                  title: "Сверка завершена",
                  text: "Сравните группы с отпечатком на другом устройстве по независимому каналу.",
                  variant: "info",
                  iconName: "fingerprint",
                });
              }, 1250);
            },
          }),
          btn({
            label: "Копировать",
            variant: "ghost",
            size: "sm",
            iconName: "copy",
            onClick: async () => {
              const ok = await copyText(user.fingerprint);
              toast({
                title: ok ? "Отпечаток скопирован" : "Не удалось скопировать",
                variant: ok ? "success" : "danger",
              });
            },
          }),
        ),
      ),
      h(
        "div",
        { class: "panel__body" },
        fingerprintBlock(user.fingerprint, { label: "Ваш ключ Ed25519" }),
        h("p", {
          class: "field__hint",
          attrs: { style: "margin-top:12px" },
          text: "Собеседник должен сверить этот отпечаток вручную. Совпадение означает, что посредник не подменил ключ.",
        }),
      ),
    );

    const sessionsPanel = h(
      "section",
      { class: "panel" },
      h(
        "div",
        { class: "panel__head" },
        h("span", { class: "panel__title", text: "Сессии и устройства" }),
        btn({
          label: "Завершить другие",
          variant: "ghost",
          size: "sm",
          iconName: "logout",
          onClick: () => {
            confirmModal({
              title: "Завершить другие сессии?",
              subtitle: "Одно активное устройство",
              text: "Все остальные сессии будут отозваны. На них потребуется повторный вход и расшифровка резервной копии.",
              confirmLabel: "Завершить",
              onConfirm: async () => {
                try {
                  sessions = await api.revokeOtherSessions();
                  sessionsLoaded = true;
                  toast({
                    title: "Другие сессии завершены",
                    variant: "success",
                  });
                  render();
                } catch (error) {
                  toast({
                    title: "Не удалось завершить сессии",
                    text: error.message,
                    variant: "danger",
                  });
                }
              },
            });
          },
        }),
      ),
      h("div", { class: "panel__body", attrs: { style: "padding-top:4px" } }, h("div", { class: "sessions", id: "sessions-list" })),
    );

    const securityPanel = h(
      "section",
      { class: "panel" },
      h("div", { class: "panel__head" }, h("span", { class: "panel__title", text: "Безопасность" })),
      h(
        "div",
        { class: "panel__body", attrs: { style: "display:flex;flex-direction:column;gap:4px" } },
        h(
          "div",
          { class: "settings-e2e", attrs: { style: "margin-bottom:12px" } },
          h("span", { class: "settings-e2e__icon" }, icon("shieldCheck", 17)),
          h(
            "div",
            { class: "settings-e2e__body" },
            h("div", { class: "settings-e2e__title", text: "E2E · Olm" }),
            h("div", {
              class: "settings-e2e__text",
              text: "Сообщения шифруются в браузере, ключи хранятся локально под паролем.",
            }),
          ),
        ),
        settingsAction("Пароль", "Смена пароля и ключа шифрования бэкапа", "Изменить", changePassword),
        settingsAction("Резервная копия", "Только аккаунт и prekeys, без истории", "Скачать", async () => {
          try {
            downloadBackup(await api.exportBackup());
          } catch (error) {
            toast({ title: "Ошибка", text: error.message, variant: "danger" });
          }
        }),
        settingsAction("Автоблокировка", "Через 10 минут бездействия", "Настроить", () =>
          navigate("/settings"),
        ),
        settingsAction("Восстановление", "Вход по коду и резервной копии", "Открыть", () =>
          navigate("/recovery"),
        ),
      ),
    );

    const dangerZone = h(
      "section",
      { class: "danger-zone" },
      h("div", { class: "danger-zone__title" }, icon("alert", 14), h("span", { text: "Опасная зона" })),
      h("p", {
        class: "danger-zone__text",
        text: "Удаление аккаунта необратимо: сервер удалит шифротексты и prekeys. Локальные ключи будут стёрты.",
      }),
      h(
        "div",
        { class: "row gap-2", attrs: { style: "flex-wrap:wrap" } },
        btn({
          label: "Выйти",
          variant: "secondary",
          size: "sm",
          iconName: "logout",
          onClick: logout,
        }),
        btn({
          label: "Удалить аккаунт",
          variant: "danger-ghost",
          size: "sm",
          iconName: "trash",
          onClick: deleteAccount,
        }),
      ),
    );

    view.append(
      screenHead({
        index: "04 / PROFILE",
        title: "Профиль",
        subtitle:
          "Ваш код, отпечаток ключа и активные сессии. Всё, что видит сервер, — это публичные ключи и шифротекст.",
        actions: btn({
          label: "Изменить имя",
          variant: "secondary",
          size: "sm",
          iconName: "edit",
          onClick: editName,
        }),
      }),
      h(
        "div",
        { class: "profile-grid" },
        h("div", { class: "stack gap-4" }, identity, fingerprintPanel, sessionsPanel),
        h("div", { class: "stack gap-4" }, securityPanel, dangerZone),
      ),
    );

    const sessionsContainer = view.querySelector("#sessions-list");
    renderSessions(sessionsContainer);

    if (!sessionsLoaded) {
      api
        .sessions()
        .then((data) => {
          sessions = data;
          sessionsLoaded = true;
          const container = view.querySelector("#sessions-list");
          if (container) renderSessions(container);
        })
        .catch(() => {
          sessionsLoaded = true;
        });
    }
  }

  function settingsAction(title, desc, actionLabel, onClick) {
    return h(
      "div",
      { class: "settings-row" },
      h(
        "div",
        { class: "settings-row__body" },
        h("div", { class: "settings-row__title", text: title }),
        h("div", { class: "settings-row__desc", text: desc }),
      ),
      btn({
        label: actionLabel,
        variant: "ghost",
        size: "sm",
        onClick,
      }),
    );
  }

  function editName() {
    const user = store.get().user;
    const nameField = field({
      label: "Отображаемое имя",
      name: "name",
      iconName: "user",
      value: user.name,
      maxLength: 40,
      autofocus: true,
    });

    const saveBtn = btn({
      label: "Сохранить",
      variant: "primary",
      onClick: async () => {
        const value = nameField.input.value.trim();
        if (value.length < 2) {
          nameField.setError("Минимум 2 символа.");
          return;
        }
        setLoading(saveBtn, true);
        try {
          const updated = await api.updateProfile({ name: value });
          store.set({ user: { ...store.get().user, ...updated } });
          modal.close("saved");
          toast({ title: "Имя обновлено", variant: "success" });
          render();
        } catch (error) {
          nameField.setError(error.message);
        } finally {
          setLoading(saveBtn, false);
        }
      },
    });

    const modal = openModal({
      title: "Имя профиля",
      subtitle: "Отображается собеседникам. ID и код остаются прежними.",
      iconName: "user",
      body: nameField.el,
      actions: [
        btn({ label: "Отмена", variant: "ghost", onClick: () => modal.close() }),
        saveBtn,
      ],
    });
  }

  function changePassword() {
    const oldField = passwordField({
      label: "Текущий пароль",
      name: "old_password",
      iconName: "lock",
      autocomplete: "current-password",
      required: true,
    });
    const newField = passwordField({
      label: "Новый пароль",
      name: "new_password",
      iconName: "key",
      autocomplete: "new-password",
      hint: "Минимум 12 символов. Ключ шифрования бэкапа будет пересчитан.",
      required: true,
    });
    const confirmField = passwordField({
      label: "Повторите новый пароль",
      name: "new_password_confirm",
      iconName: "lock",
      autocomplete: "new-password",
      required: true,
    });

    const saveBtn = btn({
      label: "Сменить пароль",
      variant: "primary",
      onClick: async () => {
        oldField.clearError();
        newField.clearError();
        confirmField.clearError();

        if (!oldField.input.value) {
          oldField.setError("Введите текущий пароль.");
          return;
        }
        if (newField.input.value.length < 12) {
          newField.setError("Минимум 12 символов.");
          return;
        }
        if (newField.input.value !== confirmField.input.value) {
          confirmField.setError("Пароли не совпадают.");
          return;
        }

        setLoading(saveBtn, true);
        try {
          await api.changePassword(oldField.input.value, newField.input.value);
          secureTransition(modal.el, { duration: 500 });
          modal.close("saved");
          toast({
            title: "Пароль изменён",
            text: "Резервная копия перешифрована новым ключом.",
            variant: "success",
          });
        } catch (error) {
          if (error instanceof ApiError && error.code === "weak_password") {
            newField.setError(error.message);
          } else if (error instanceof ApiError && error.code === "same_password") {
            newField.setError(error.message);
          } else {
            oldField.setError(error.message);
            dangerWave(modal.el);
          }
        } finally {
          setLoading(saveBtn, false);
        }
      },
    });

    const modal = openModal({
      title: "Смена пароля",
      subtitle: "Старые сессии будут отозваны. Потребуется повторный вход.",
      iconName: "key",
      body: h("div", { class: "stack gap-4" }, oldField.el, newField.el, confirmField.el),
      actions: [
        btn({ label: "Отмена", variant: "ghost", onClick: () => modal.close() }),
        saveBtn,
      ],
    });
  }

  async function logout() {
    await api.logout();
    store.set({ user: null, dialogs: [], unreadTotal: 0 });
    toast({ title: "Вы вышли", text: "Локальные ключи заблокированы.", variant: "info" });
    navigate("/login");
  }

  function deleteAccount() {
    confirmModal({
      title: "Удалить аккаунт?",
      subtitle: "Это действие необратимо",
      text: "Будут удалены аккаунт, prekeys и все шифротексты на сервере. Резервная копия у вас останется, но история не восстановится.",
      confirmLabel: "Удалить навсегда",
      onConfirm: async () => {
        try {
          await api.deleteAccount();
          store.set({ user: null, dialogs: [], unreadTotal: 0 });
          toast({ title: "Аккаунт удалён", variant: "danger" });
          navigate("/login");
        } catch (error) {
          toast({
            title: "Не удалось удалить аккаунт",
            text: error.message,
            variant: "danger",
          });
        }
      },
    });
  }

  render();

  return { el: view, destroy() {} };
}
