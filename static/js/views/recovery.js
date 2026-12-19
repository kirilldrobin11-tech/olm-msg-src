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
  sleep,
  toast,
} from "../components/ui.js";
import { fingerprintBlock } from "../components/security.js";
import { scan, secureTransition } from "../motion/effects.js";
import { navigate } from "../router.js";
import { icon } from "../components/icons.js";

function formatCode(raw) {
  const clean = String(raw || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 6);
  return clean.length > 2 ? `${clean.slice(0, 2)}-${clean.slice(2)}` : clean;
}

export function recoveryView() {
  const card = h("section", { class: "auth-card auth-card--wide" });
  const timers = new Set();
  let destroyed = false;
  let step = 1;
  let recoveryCode = "";

  function later(fn, ms) {
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (!destroyed) fn();
    }, ms);
    timers.add(timer);
    return timer;
  }

  function stepIndicator(active) {
    return h(
      "div",
      { class: "recovery-steps" },
      ...[
        [1, "ID"],
        [2, "Бэкап"],
        [3, "Готово"],
      ].flatMap(([num, label], index) => {
        const el = h(
          "div",
          {
            class: `recovery-step${active === num ? " is-active" : ""}${active > num ? " is-done" : ""}`,
          },
          h(
            "span",
            { class: "recovery-step__num" },
            active > num ? icon("check", 10) : String(num),
          ),
          h("span", { text: label }),
        );
        return index < 2
          ? [el, h("span", { class: "recovery-step__line" })]
          : [el];
      }),
    );
  }

  function header(title, subtitle) {
    return [
      h(
        "div",
        { class: "auth-card__brand" },
        brandMark({ className: "auth-brand", href: null }),
        h("span", { class: "auth-card__index", text: "11 / RECOVERY" }),
      ),
      h("h1", { class: "auth-card__title", text: title }),
      h("p", { class: "auth-card__subtitle", text: subtitle }),
    ];
  }

  /* -------------------------------------------------------
     Step 1 — identity + backup file
     ------------------------------------------------------- */

  function renderIdentity() {
    step = 1;
    clear(card);

    const codeField = field({
      label: "Код пользователя",
      name: "code",
      iconName: "hash",
      placeholder: "XX-XXXX",
      maxLength: 7,
      className: "code-input",
      value: "",
      hint: "Код из профиля. Не ID и не пароль.",
      onInput: (value) => {
        const formatted = formatCode(value);
        if (codeField.input.value !== formatted) codeField.input.value = formatted;
        codeField.clearError();
        updateContinue();
      },
    });

    const errorSlot = h("div");
    const continueBtn = btn({
      label: "Продолжить",
      variant: "primary",
      iconName: "arrowRight",
      block: true,
      disabled: true,
      onClick: () => {
        recoveryCode = codeField.input.value;
        renderPassword();
      },
    });

    function updateContinue() {
      const ready = codeField.input.value.replace(/[^A-Z0-9]/gi, "").length === 6;
      continueBtn.disabled = !ready;
    }

    const demoHint = h(
      "p",
      { class: "field__hint" },
      "Резервная копия ключей хранится на сервере в зашифрованном виде. Понадобятся только код и пароль.",
    );

    card.append(
      ...header(
        "Восстановление",
        "Верните доступ к аккаунту по коду и резервной копии. История сообщений не восстанавливается.",
      ),
      stepIndicator(1),
      h(
        "div",
        { class: "auth-card__form" },
        codeField.el,
        errorSlot,
        continueBtn,
        demoHint,
      ),
      h(
        "div",
        { class: "auth-card__alt" },
        btn({
          label: "Вернуться ко входу",
          variant: "ghost",
          size: "sm",
          iconName: "chevronLeft",
          onClick: () => navigate("/login"),
        }),
      ),
    );

    scan(card, { duration: 900 });
  }

  /* -------------------------------------------------------
     Step 2 — password + restore
     ------------------------------------------------------- */

  function renderPassword() {
    step = 2;
    clear(card);

    const passField = passwordField({
      label: "Пароль резервной копии",
      name: "password",
      iconName: "lock",
      placeholder: "минимум 12 символов",
      autocomplete: "current-password",
      required: true,
      onInput: () => passField.clearError(),
      onEnter: () => restore(),
    });

    const errorSlot = h("div");
    const restoreBtn = btn({
      label: "Восстановить доступ",
      variant: "primary",
      iconName: "unlock",
      block: true,
      onClick: () => restore(),
    });

    async function restore() {
      clear(errorSlot);
      passField.clearError();

      if (passField.input.value.length < 12) {
        passField.setError("Минимум 12 символов.");
        passField.input.focus();
        return;
      }

      setLoading(restoreBtn, true);
      try {
        const result = await api.recovery({
          code: formatCode(recoveryCode),
          password: passField.input.value,
        });
        renderProgress(result, passField.input.value);
      } catch (error) {
        const apiError = error instanceof ApiError ? error : null;
        clear(errorSlot);
        errorSlot.appendChild(
          alertBox({
            variant: "danger",
            title: "Не удалось восстановить",
            text: apiError?.message || "Проверьте код и пароль.",
            iconName: "alert",
          }),
        );
        passField.setError(apiError?.message || "Ошибка восстановления.");
        setLoading(restoreBtn, false);
      }
    }

    card.append(
      ...header(
        "Проверка бэкапа",
        "Введите пароль, которым зашифрована резервная копия ключей на сервере.",
      ),
      stepIndicator(2),
      h(
        "div",
        { class: "auth-card__form" },
        h(
          "div",
          { class: "auth-device" },
          h("div", { class: "auth-device__icon" }, icon("shield", 16)),
          h(
            "div",
            { class: "auth-device__body" },
            h("div", { class: "auth-device__name", text: "Резервная копия на сервере" }),
            h("div", {
              class: "auth-device__meta",
              text: "Argon2id · AES-256-GCM · только ключи",
            }),
          ),
          icon("check", 16),
        ),
        passField.el,
        alertBox({
          variant: "warning",
          title: "История не восстанавливается",
          text: "Бэкап содержит только identity-ключи и prekeys. Старые сообщения останутся недоступны — это свойство Forward Secrecy.",
          iconName: "shield",
        }),
        errorSlot,
        restoreBtn,
      ),
      h(
        "div",
        { class: "auth-card__alt" },
        btn({
          label: "Назад",
          variant: "ghost",
          size: "sm",
          iconName: "chevronLeft",
          onClick: () => renderIdentity(),
        }),
      ),
    );
  }

  /* -------------------------------------------------------
     Step 3 — progress + result
     ------------------------------------------------------- */

  function renderProgress(result, password) {
    clear(card);

    const steps = [
      "Проверка кода и пароля",
      "Расшифровка резервной копии",
      "Импорт identity-ключей",
      "Импорт prekeys",
      "Проверка отпечатка",
    ];

    const bar = h("div", { class: "progress__bar", attrs: { style: "width:0%" } });
    const stepEls = steps.map((label, index) => {
      const marker = h("span", { class: "step__marker", text: String(index + 1).padStart(2, "0") });
      return {
        el: h("div", { class: "step" }, marker, h("span", { text: label })),
        marker,
      };
    });

    card.append(
      ...header("Восстановление", "Проверяем целостность и импортируем ключи. Не закрывайте вкладку."),
      stepIndicator(2),
      h("div", { class: "progress" }, bar),
      h("div", { class: "steps", attrs: { style: "margin-top:20px" } }, stepEls.map((s) => s.el)),
      h("p", {
        class: "field__hint",
        attrs: { style: "margin-top:18px" },
        text: "Ключи расшифровываются локально. Сервер не видит пароль и содержимое резервной копии.",
      }),
    );

    (async () => {
      for (let i = 0; i < stepEls.length; i += 1) {
        if (destroyed) return;
        stepEls[i].el.classList.add("is-active");
        bar.style.width = `${Math.round(((i + 0.5) / stepEls.length) * 100)}%`;
        await sleep(420);
        if (destroyed) return;
        stepEls[i].el.classList.remove("is-active");
        stepEls[i].el.classList.add("is-done");
        clear(stepEls[i].marker);
        stepEls[i].marker.appendChild(icon("check", 11));
      }
      bar.style.width = "100%";
      await sleep(380);
      if (!destroyed) renderResult(result);
    })();
  }

  function renderResult(result) {
    clear(card);
    store.set({ user: result.user, locked: false });

    api.dialogs().then((list) => {
      store.set({
        dialogs: list,
        unreadTotal: list.reduce((sum, d) => sum + d.unread, 0),
      });
    });

    const doneBtn = btn({
      label: "Перейти к диалогам",
      variant: "primary",
      iconName: "arrowRight",
      block: true,
      onClick: () => navigate("/dialogs"),
    });

    const panel = h(
      "div",
      { class: "recovery-result" },
      h("div", { class: "recovery-result__icon" }, icon("shieldCheck", 26)),
      h("div", { class: "modal__title", attrs: { style: "font-size:30px" }, text: "Доступ восстановлен" }),
      h("p", {
        class: "field__hint",
        attrs: { style: "max-width:40ch" },
        text: "Identity-ключи и prekeys импортированы. Собеседники увидят прежний отпечаток. История сообщений недоступна.",
      }),
      h(
        "div",
        { class: "code-box", attrs: { style: "width:100%" } },
        h("div", { class: "code-box__value", text: result.user.code }),
      ),
      fingerprintBlock(result.user.fingerprint, { label: "Восстановленный ключ" }),
      h(
        "div",
        { class: "row gap-2", attrs: { style: "flex-wrap:wrap;justify-content:center" } },
        h("span", { class: "badge badge--green" }, icon("check", 11), h("span", { text: "identity · ок" })),
        h("span", { class: "badge" }, h("span", { text: `prekeys · ${result.restoredPrekeys ?? 0}` })),
        h("span", { class: "badge badge--red" }, h("span", { text: "история · недоступна" })),
      ),
      doneBtn,
    );

    card.append(...header("Готово", "Аккаунт восстановлен на этом устройстве."), panel);

    secureTransition(panel, { duration: 700 });
    toast({
      title: "Доступ восстановлен",
      text: "Проверьте отпечаток с собеседниками.",
      variant: "success",
    });
  }

  renderIdentity();

  const view = h("div", { class: "view", attrs: { style: "max-width:600px" } }, card);

  return {
    el: view,
    destroy() {
      destroyed = true;
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    },
  };
}
