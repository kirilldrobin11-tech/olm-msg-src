import { api, ApiError } from "../api/client.js";
import { store } from "../state.js";
import {
  alertBox,
  avatar,
  badge,
  btn,
  clear,
  copyText,
  h,
  openModal,
  passwordField,
  screenHead,
  setLoading,
  toast,
  toggle,
} from "../components/ui.js";
import { downloadBackup, fingerprintBlock } from "../components/security.js";
import { loadPrefs, savePrefs } from "../preferences.js";
import { navigate } from "../router.js";
import { icon } from "../components/icons.js";

export function settingsView() {
  const user = store.get().user;
  const prefs = loadPrefs();
  const view = h("div", { class: "view" });
  const sections = [];

  function section(id, title, desc, body) {
    const el = h(
      "section",
      { class: "settings-section", id: `settings-${id}` },
      h(
        "div",
        { class: "settings-section__head" },
        h("h2", { class: "settings-section__title", text: title }),
        desc ? h("p", { class: "settings-section__desc", text: desc }) : null,
      ),
      h("div", { class: "settings-section__body" }, body),
    );
    sections.push({ id, el, title });
    return el;
  }

  function row(title, desc, control) {
    return h(
      "div",
      { class: "settings-row" },
      h(
        "div",
        { class: "settings-row__body" },
        h("div", { class: "settings-row__title", text: title }),
        desc ? h("div", { class: "settings-row__desc", text: desc }) : null,
      ),
      h("div", { class: "settings-row__control" }, control),
    );
  }

  function toggleRow(title, desc, checked, onChange) {
    const t = toggle({ checked, onChange, label: title });
    return row(title, desc, t.el);
  }

  /* ---------------- Profile ---------------- */

  const profileBody = h(
    "div",
    {},
    h(
      "div",
      { class: "settings-row" },
      avatar(user.name, { size: "lg", online: true }),
      h(
        "div",
        { class: "settings-row__body" },
        h("div", { class: "settings-row__title", text: user.name }),
        h("div", { class: "settings-row__desc", text: `@${user.username} · ${user.code}` }),
      ),
      badge("активное устройство", "green"),
    ),
    row(
      "Код для связи",
      "Уникальный код, по которому вас находят",
      h(
        "div",
        { class: "row gap-2" },
        h("span", { class: "settings-value", text: user.code }),
        btn({
          label: "Копировать",
          variant: "ghost",
          size: "sm",
          iconName: "copy",
          onClick: async () => {
            const ok = await copyText(user.code);
            toast({ title: ok ? "Код скопирован" : "Не удалось скопировать", variant: ok ? "success" : "danger" });
          },
        }),
      ),
    ),
    row(
      "Профиль",
      "Имя, отпечаток ключа и сессии",
      btn({
        label: "Открыть",
        variant: "secondary",
        size: "sm",
        onClick: () => navigate("/profile"),
      }),
    ),
  );

  /* ---------------- Security ---------------- */

  const securityBody = h(
    "div",
    {},
    h(
      "div",
      { class: "settings-e2e", attrs: { style: "margin-bottom:12px" } },
      h("span", { class: "settings-e2e__icon" }, icon("shieldCheck", 17)),
      h(
        "div",
        { class: "settings-e2e__body" },
        h("div", { class: "settings-e2e__title", text: "E2E · Olm · AES-256" }),
        h("div", {
          class: "settings-e2e__text",
          text: "Сообщения шифруются в браузере через Vodozemac. Сервер видит только шифротекст, публичные ключи и prekeys.",
        }),
      ),
      badge("активно", "green"),
    ),
    row(
      "Пароль",
      "Шифрует локальные ключи и резервную копию",
      btn({
        label: "Сменить",
        variant: "secondary",
        size: "sm",
        onClick: changePassword,
      }),
    ),
    row(
      "Резервная копия",
      "Только аккаунт и prekeys, без истории сообщений",
      btn({
        label: "Скачать",
        variant: "secondary",
        size: "sm",
        iconName: "download",
        onClick: async () => {
          try {
            downloadBackup(await api.exportBackup());
          } catch (error) {
            toast({ title: "Ошибка", text: error.message, variant: "danger" });
          }
        },
      }),
    ),
    row(
      "Другие сессии",
      "Одно активное устройство; остальные можно отозвать",
      btn({
        label: "Завершить",
        variant: "secondary",
        size: "sm",
        onClick: () => {
          api
            .revokeOtherSessions()
            .then(() => toast({ title: "Другие сессии завершены", variant: "success" }))
            .catch((error) => toast({ title: "Ошибка", text: error.message, variant: "danger" }));
        },
      }),
    ),
    autoLockRow(),
    row(
      "Отпечаток ключа",
      "Сверяйте вручную при первом контакте",
      btn({
        label: "Показать",
        variant: "ghost",
        size: "sm",
        onClick: showFingerprint,
      }),
    ),
  );

  function autoLockRow() {
    const options = [
      [5, "5 мин"],
      [10, "10 мин"],
      [30, "30 мин"],
      [0, "Никогда"],
    ];

    const group = h(
      "div",
      { class: "segmented", attrs: { role: "group", "aria-label": "Автоблокировка" } },
      ...options.map(([value, label]) =>
        h(
          "button",
          {
            type: "button",
            attrs: { "aria-pressed": String(prefs.autoLock === value) },
            on: {
              click: () => {
                prefs.autoLock = value;
                savePrefs({ autoLock: value });
                group.querySelectorAll("button").forEach((b) => {
                  b.setAttribute("aria-pressed", b.dataset.value === String(value) ? "true" : "false");
                });
                toast({
                  title: value === 0 ? "Автоблокировка отключена" : `Автоблокировка: ${label}`,
                  text: value === 0 ? "Не рекомендуется на общих устройствах." : "Ключи заблокируются после бездействия.",
                  variant: value === 0 ? "danger" : "success",
                });
              },
            },
            data: { value: String(value) },
          },
          label,
        ),
      ),
    );

    return row("Автоблокировка", "Блокирует ключи после бездействия", group);
  }

  /* ---------------- Notifications ---------------- */

  const notificationsBody = h(
    "div",
    {},
    toggleRow(
      "Уведомления в браузере",
      "Только при открытом приложении, без push-сервера",
      prefs.notifications,
      async (checked) => {
        if (!checked) {
          prefs.notifications = false;
          savePrefs({ notifications: false });
          toast({ title: "Уведомления выключены", variant: "info" });
          return;
        }

        if (!("Notification" in window)) {
          toast({ title: "Браузер не поддерживает уведомления", variant: "danger" });
          return;
        }

        const permission = await Notification.requestPermission();
        if (permission === "granted") {
          prefs.notifications = true;
          savePrefs({ notifications: true });
          toast({ title: "Уведомления включены", variant: "success" });
        } else {
          prefs.notifications = false;
          savePrefs({ notifications: false });
          toast({
            title: "Разрешение не выдано",
            text: "Измените настройки сайта в браузере.",
            variant: "danger",
          });
          renderToggles();
        }
      },
    ),
    toggleRow("Звук", "Короткий сигнал при новом сообщении", prefs.sounds, (checked) => {
      prefs.sounds = checked;
      savePrefs({ sounds: checked });
      if (checked) playChime();
    }),
    toggleRow("Превью сообщений", "Показывать текст в уведомлении", prefs.previews, (checked) => {
      prefs.previews = checked;
      savePrefs({ previews: checked });
    }),
    toggleRow("Статус «в сети»", "Разрешить собеседникам видеть активность", prefs.presence, (checked) => {
      prefs.presence = checked;
      savePrefs({ presence: checked });
      toast({
        title: checked ? "Статус включён" : "Статус скрыт",
        text: checked ? "Собеседники видят, когда вы в сети." : "Собеседники не видят вашу активность.",
        variant: "info",
      });
    }),
  );

  /* ---------------- Appearance ---------------- */

  const appearanceBody = h(
    "div",
    {},
    toggleRow(
      "Анимации интерфейса",
      "Пять фирменных эффектов и переходы",
      prefs.motion !== "reduced",
      (checked) => {
        prefs.motion = checked ? "full" : "reduced";
        savePrefs({ motion: prefs.motion });
        toast({
          title: checked ? "Анимации включены" : "Анимации отключены",
          variant: "info",
        });
      },
    ),
    h(
      "div",
      { class: "settings-row" },
      h(
        "div",
        { class: "settings-row__body" },
        h("div", { class: "settings-row__title", text: "Проверка эффектов" }),
        h("div", {
          class: "settings-row__desc",
          text: "Light Pulse, Particle Assembly, Digital Scan, Danger Wave, Secure Transition.",
        }),
      ),
      btn({
        label: "Открыть кит",
        variant: "ghost",
        size: "sm",
        iconName: "sparkle",
        onClick: () => navigate("/kit"),
      }),
    ),
    h("p", {
      class: "field__hint",
      attrs: { style: "margin-top:4px" },
      text: "Системная настройка prefers-reduced-motion учитывается автоматически и имеет приоритет.",
    }),
  );

  /* ---------------- About ---------------- */

  const aboutBody = h(
    "div",
    {},
    row("Версия", "Локальная сборка", h("span", { class: "settings-value", text: "1.0.0 · 2026.12.03" })),
    row("Криптоядро", "Активно", h("span", { class: "settings-value", text: "vodozemac 0.11.2" })),
    row("Протокол", "Один к одному", h("span", { class: "settings-value", text: "Olm · Double Ratchet" })),
    row(
      "О приложении",
      "Технологии, лицензии и принципы",
      btn({
        label: "Открыть",
        variant: "secondary",
        size: "sm",
        onClick: () => navigate("/about"),
      }),
    ),
  );

  /* ---------------- Build ---------------- */

  const content = h(
    "div",
    { class: "settings-content" },
    section(
      "profile",
      "Профиль",
      "Как вас видят собеседники. ID и код не содержат персональных данных.",
      profileBody,
    ),
    section(
      "security",
      "Безопасность",
      "Ключи, сессии и резервная копия. Сервер не получает приватные ключи.",
      securityBody,
    ),
    section(
      "notifications",
      "Уведомления",
      "Только локальные и foreground-уведомления. Push-сервера в v1 нет.",
      notificationsBody,
    ),
    section(
      "appearance",
      "Внешний вид",
      "Только тёмная тема. Motion можно отключить.",
      appearanceBody,
    ),
    section("about", "О приложении", "Версия, стек и статус криптоинтеграции.", aboutBody),
  );

  const nav = h("nav", { class: "settings-nav", attrs: { "aria-label": "Разделы настроек" } });

  const navButtons = sections.map((s) =>
    h(
      "button",
      {
        type: "button",
        attrs: { "aria-current": s.id === "profile" ? "true" : "false" },
        on: {
          click: () => {
            s.el.scrollIntoView({ behavior: "smooth", block: "start" });
            navButtons.forEach((b) => b.setAttribute("aria-current", String(b.dataset.id === s.id)));
          },
        },
        data: { id: s.id },
      },
      icon(
        { profile: "user", security: "shield", notifications: "bell", appearance: "sparkle", about: "info" }[s.id],
        15,
      ),
      h("span", { text: s.title }),
    ),
  );
  nav.append(...navButtons);

  view.append(
    screenHead({
      index: "09 / SETTINGS",
      title: "Настройки",
      subtitle: "Безопасность, уведомления и внешний вид. Все переключатели сохраняются на устройстве.",
    }),
    h("div", { class: "settings-layout" }, nav, content),
  );

  function renderToggles() {
    // notification toggle is the first checkbox in the notifications section
    const notificationInput = notificationsBody.querySelector('input[type="checkbox"]');
    if (notificationInput) notificationInput.checked = prefs.notifications;
  }

  function playChime() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(660, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.12);
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.08, ctx.currentTime + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.22);
      osc.connect(gain).connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.24);
      osc.onended = () => ctx.close();
    } catch {
      /* audio is optional */
    }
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
      hint: "Минимум 12 символов.",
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
          modal.close("saved");
          toast({
            title: "Пароль изменён",
            text: "Ключ резервной копии пересчитан.",
            variant: "success",
          });
        } catch (error) {
          if (error instanceof ApiError) oldField.setError(error.message);
          else oldField.setError("Не удалось сменить пароль.");
        } finally {
          setLoading(saveBtn, false);
        }
      },
    });

    const modal = openModal({
      title: "Смена пароля",
      subtitle: "Затронет только это устройство и резервную копию.",
      iconName: "key",
      body: h("div", { class: "stack gap-4" }, oldField.el, newField.el, confirmField.el),
      actions: [
        btn({ label: "Отмена", variant: "ghost", onClick: () => modal.close() }),
        saveBtn,
      ],
    });
  }

  function showFingerprint() {
    const modal = openModal({
      title: "Отпечаток ключа",
      subtitle: "Ваш публичный ключ Ed25519",
      iconName: "fingerprint",
      body: h(
        "div",
        { class: "stack gap-4" },
        fingerprintBlock(user.fingerprint, { label: "Ключ устройства" }),
        alertBox({
          variant: "info",
          title: "Как сверять",
          text: "Сравните группы символов с отпечатком на устройстве собеседника. Если группы совпадают, посредник не подменил ключ.",
          iconName: "shield",
        }),
      ),
      actions: [
        btn({
          label: "Копировать",
          variant: "secondary",
          onClick: async () => {
            const ok = await copyText(user.fingerprint);
            toast({ title: ok ? "Отпечаток скопирован" : "Не удалось скопировать", variant: ok ? "success" : "danger" });
          },
        }),
        btn({ label: "Закрыть", variant: "primary", onClick: () => modal.close() }),
      ],
    });
  }

  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        const id = entry.target.id.replace("settings-", "");
        navButtons.forEach((b) => b.setAttribute("aria-current", String(b.dataset.id === id)));
      });
    },
    { rootMargin: "-20% 0px -65% 0px", threshold: 0 },
  );

  sections.forEach((s) => observer.observe(s.el));

  return {
    el: view,
    destroy() {
      observer.disconnect();
    },
  };
}
