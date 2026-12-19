import { api, ApiError } from "../api/client.js";
import { store } from "../state.js";
import { brandMark } from "../components/brand.js";
import {
  alertBox,
  btn,
  checkbox,
  clear,
  copyText,
  field,
  h,
  passwordField,
  setLoading,
  sleep,
  toast,
} from "../components/ui.js";
import { glyphCurtain, scan } from "../motion/effects.js";
import { navigate } from "../router.js";
import { icon } from "../components/icons.js";

function strengthScore(password) {
  let score = 0;
  if (password.length >= 12) score += 1;
  if (password.length >= 16) score += 1;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score += 1;
  if (/\d/.test(password)) score += 1;
  if (/[^A-Za-z0-9]/.test(password)) score += 1;
  return Math.min(score, 4);
}

function strengthLabel(score) {
  return ["слишком слабый", "слабый", "средний", "хороший", "надёжный"][score] || "";
}

export function registerView() {
  const timers = new Set();
  let availabilityTimer = 0;
  let destroyed = false;

  function later(fn, ms) {
    const id = setTimeout(() => {
      timers.delete(id);
      if (!destroyed) fn();
    }, ms);
    timers.add(id);
    return id;
  }

  const card = h("section", { class: "auth-card auth-card--wide" });

  function header(index, title, subtitle) {
    return [
      h(
        "div",
        { class: "auth-card__brand" },
        brandMark({ className: "auth-brand", href: null }),
        h("span", { class: "auth-card__index", text: index }),
      ),
      h("h1", { class: "auth-card__title", text: title }),
      h("p", { class: "auth-card__subtitle", text: subtitle }),
    ];
  }

  /* -------------------------------------------------------
     Step 1 — credentials
     ------------------------------------------------------- */

  function renderCredentials() {
    clear(card);

    const idField = field({
      label: "ID пользователя",
      name: "username",
      iconName: "user",
      placeholder: "3–24 символа, латиница",
      autocomplete: "username",
      required: true,
      maxLength: 24,
      onInput: (value) => {
        idField.clearError();
        checkAvailability(value);
      },
    });

    const availability = h("div", { class: "field__hint" });

    const passField = passwordField({
      label: "Пароль",
      name: "password",
      iconName: "lock",
      placeholder: "минимум 12 символов",
      autocomplete: "new-password",
      required: true,
      onInput: (value) => updateStrength(value),
    });

    const bars = h(
      "div",
      { class: "strength__bars" },
      [0, 1, 2, 3].map(() => h("span", { class: "strength__bar" })),
    );

    const strengthText = h("span", { text: "не задан" });

    const strength = h(
      "div",
      { class: "strength" },
      bars,
      h(
        "div",
        { class: "strength__label" },
        h("span", { text: "Стойкость пароля" }),
        strengthText,
      ),
    );

    const requirements = [
      ["12+ символов", (v) => v.length >= 12],
      ["строчные и заглавные", (v) => /[a-z]/.test(v) && /[A-Z]/.test(v)],
      ["хотя бы одна цифра", (v) => /\d/.test(v)],
      ["спецсимвол", (v) => /[^A-Za-z0-9]/.test(v)],
    ].map(([label, test]) => {
      const marker = h("span", { class: "step__marker" }, "·");
      const el = h(
        "div",
        { class: "step" },
        marker,
        h("span", { text: label }),
      );
      return { el, marker, test };
    });

    const requirementsList = h(
      "div",
      { class: "steps" },
      requirements.map((r) => r.el),
    );

    const confirmField = passwordField({
      label: "Повторите пароль",
      name: "password_confirm",
      iconName: "lock",
      placeholder: "ещё раз",
      autocomplete: "new-password",
      required: true,
      onInput: () => confirmField.clearError(),
    });

    const terms = checkbox({
      label: [
        "Понимаю, что потеря пароля и резервной копии означает потерю доступа к аккаунту.",
      ],
      name: "terms",
    });

    const errorSlot = h("div");

    const submitBtn = btn({
      label: "Создать аккаунт",
      variant: "primary",
      iconName: "arrowRight",
      block: true,
      type: "submit",
    });

    function updateStrength(value) {
      const score = strengthScore(value);
      bars.querySelectorAll(".strength__bar").forEach((bar, index) => {
        bar.classList.toggle("is-on", index < score);
        bar.dataset.level = String(Math.max(score, 1));
      });
      strengthText.textContent = value ? strengthLabel(score) : "не задан";
      strengthText.style.color =
        score >= 3 ? "var(--text)" : score === 2 ? "var(--text-2)" : "var(--text-3)";

      requirements.forEach((r) => {
        const ok = r.test(value);
        r.el.classList.toggle("is-done", ok);
        clear(r.marker);
        r.marker.appendChild(ok ? icon("check", 11) : document.createTextNode("·"));
      });
    }

    function checkAvailability(value) {
      clearTimeout(availabilityTimer);
      clear(availability);
      const name = value.trim();
      if (name.length < 3) return;

      availability.style.color = "var(--text-3)";
      availability.textContent = "Проверяем ID…";

      availabilityTimer = later(async () => {
        if (!/^[a-zA-Z0-9_]{3,24}$/.test(name)) {
          clear(availability);
          availability.style.color = "var(--red-text)";
          availability.textContent = "Только латиница, цифры и подчёркивание.";
          return;
        }
        try {
          const free = await api.usernameAvailable(name);
          if (destroyed) return;
          clear(availability);
          availability.style.color = free ? "var(--text)" : "var(--red-text)";
          availability.textContent = free ? "ID свободен." : "Этот ID уже занят.";
        } catch {
          clear(availability);
          availability.style.color = "var(--red-text)";
          availability.textContent = "Не удалось проверить ID.";
        }
      }, 420);
    }

    function showError(title, text) {
      clear(errorSlot);
      errorSlot.appendChild(alertBox({ variant: "danger", title, text, iconName: "alert" }));
    }

    async function submit() {
      clear(errorSlot);
      idField.clearError();
      passField.clearError();
      confirmField.clearError();

      const username = idField.input.value.trim();
      const password = passField.input.value;

      if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) {
        idField.setError("ID: 3–24 символа, латиница, цифры, подчёркивание.");
        idField.input.focus();
        return;
      }
      if (password.length < 12) {
        passField.setError("Минимум 12 символов.");
        passField.input.focus();
        return;
      }
      if (strengthScore(password) < 2) {
        passField.setError("Добавьте заглавные буквы, цифры или символы.");
        passField.input.focus();
        return;
      }
      if (password !== confirmField.input.value) {
        confirmField.setError("Пароли не совпадают.");
        confirmField.input.focus();
        return;
      }
      if (!terms.input.checked) {
        showError("Нужно подтверждение", "Отметьте пункт о резервной копии и пароле.");
        terms.input.focus();
        return;
      }

      setLoading(submitBtn, true);
      try {
        const result = await api.register({ username, password });
        store.set({ user: result.user, locked: false });
        renderProgress(result);
      } catch (error) {
        const apiError = error instanceof ApiError ? error : null;
        showError("Не удалось создать аккаунт", apiError?.message || "Попробуйте ещё раз.");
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
      idField.el,
      availability,
      passField.el,
      strength,
      requirementsList,
      confirmField.el,
      terms.el,
      errorSlot,
      submitBtn,
    );

    card.appendChild(
      h(
        "div",
        { class: "auth-card__brand" },
        brandMark({ className: "auth-brand", href: null }),
        h("span", { class: "auth-card__index", text: "02 / AUTH" }),
      ),
    );
    card.appendChild(h("h1", { class: "auth-card__title", text: "Регистрация" }));
    card.appendChild(
      h("p", {
        class: "auth-card__subtitle",
        text: "Аккаунт создаётся на этом устройстве. Приватные ключи шифруются паролем и не покидают браузер.",
      }),
    );
    card.appendChild(form);
    card.appendChild(
      h(
        "div",
        { class: "auth-card__alt" },
        h("span", { text: "Уже есть аккаунт?" }),
        btn({
          label: "Войти",
          variant: "secondary",
          size: "sm",
          onClick: () => navigate("/login"),
        }),
      ),
    );
  }

  /* -------------------------------------------------------
     Step 2 — key generation
     ------------------------------------------------------- */

  function renderProgress(result) {
    clear(card);

    const steps = [
      "Argon2id · вывод ключа",
      "Olm-аккаунт · Curve25519",
      "Ed25519 · отпечаток",
      "Prekeys · подпись",
      "Шифрование резервной копии",
    ];

    const progressBar = h("div", { class: "progress__bar", attrs: { style: "width:0%" } });

    const stepEls = steps.map((label, index) => {
      const marker = h("span", { class: "step__marker", text: String(index + 1).padStart(2, "0") });
      const el = h("div", { class: "step" }, marker, h("span", { text: label }));
      return { el, marker, label };
    });

    const keygen = h(
      "div",
      { class: "keygen is-spinning" },
      icon("key", 28),
    );

    card.append(
      ...header(
        "02 / AUTH",
        "Ключи созданы",
        "Olm-аккаунт и one-time keys сгенерированы локально. Приватные ключи не покидают браузер.",
      ),
      h(
        "div",
        { class: "stack gap-5", attrs: { style: "align-items:center;margin:8px 0 24px" } },
        keygen,
        h("div", { class: "mono dim", text: "Локальная операция" }),
      ),
      h("div", { class: "progress" }, progressBar),
      h("div", { class: "steps", attrs: { style: "margin-top:20px" } }, stepEls.map((s) => s.el)),
      h("p", {
        class: "field__hint",
        attrs: { style: "margin-top:18px" },
        text: "Ключи зашифрованы паролем через Argon2id и сохранены в IndexedDB. Сервер получил только публичные ключи и шифротекст.",
      }),
    );

    (async () => {
      for (let i = 0; i < stepEls.length; i += 1) {
        if (destroyed) return;
        const step = stepEls[i];
        step.el.classList.add("is-active");
        progressBar.style.width = `${Math.round(((i + 0.6) / stepEls.length) * 100)}%`;
        await sleep(380);
        if (destroyed) return;
        step.el.classList.remove("is-active");
        step.el.classList.add("is-done");
        clear(step.marker);
        step.marker.appendChild(icon("check", 11));
      }
      progressBar.style.width = "100%";
      await sleep(320);
      if (!destroyed) renderResult(result);
    })();
  }

  /* -------------------------------------------------------
     Step 3 — recovery kit
     ------------------------------------------------------- */

  function renderResult(result) {
    clear(card);
    const { user, code, fingerprint } = result;

    const codeValue = h(
      "div",
      { class: "code-box__value", attrs: { "aria-label": `Код пользователя ${code}` } },
      ...code.split("").map((ch) =>
        ch === "-"
          ? h("span", { class: "code-sep", text: "—" })
          : h("span", { text: ch }),
      ),
    );

    const copyBtn = btn({
      label: "Копировать",
      variant: "secondary",
      size: "sm",
      iconName: "copy",
      onClick: async () => {
        const ok = await copyText(code);
        toast({
          title: ok ? "Код скопирован" : "Не удалось скопировать",
          text: ok ? "Передайте его собеседнику." : "Выделите код вручную.",
          variant: ok ? "success" : "danger",
        });
      },
    });

    const fingerprintValue = h(
      "div",
      { class: "fingerprint__value" },
      ...fingerprint.split(" ").map((group) => h("span", { text: group })),
    );

    const fingerprintCard = h(
      "div",
      { attrs: { style: "padding:16px;border:1px solid var(--border-soft);border-radius:14px;background:var(--bg)" } },
      h(
        "div",
        { class: "fingerprint" },
        h(
          "div",
          { class: "fingerprint__label" },
          h("span", { text: "Отпечаток ключа Ed25519" }),
          h("span", { text: "SHA-256 · 8 групп" }),
        ),
        fingerprintValue,
      ),
    );

    const continueBtn = btn({
      label: "Перейти к диалогам",
      variant: "primary",
      iconName: "arrowRight",
      block: true,
      onClick: () =>
        glyphCurtain({ origin: continueBtn, onMid: () => navigate("/dialogs") }),
    });

    card.append(
      ...header(
        "02 / AUTH",
        "Готово",
        "Аккаунт создан. Сохраните код и отпечаток — они понадобятся для связи.",
      ),
      h(
        "div",
        { class: "stack gap-4" },
        h(
          "div",
          { class: "panel", attrs: { style: "padding:16px" } },
          h("div", { class: "field__label", attrs: { style: "margin-bottom:8px" } }, "Ваш код"),
          h("div", { class: "code-box" }, codeValue, copyBtn),
          h("p", {
            class: "field__hint",
            attrs: { style: "margin-top:8px" },
            text: "По этому коду вас найдёт собеседник. Код можно перегенерировать в профиле.",
          }),
        ),
        fingerprintCard,
        h(
          "div",
          { class: "panel", attrs: { style: "padding:16px" } },
          h("div", { class: "field__label", attrs: { style: "margin-bottom:6px" } }, "Резервная копия"),
          h("p", {
            class: "field__hint",
            text: "Зашифрованная копия ключей уже сохранена на сервере. Она восстанавливает только аккаунт и prekeys — история сообщений в неё не входит и не восстанавливается.",
          }),
        ),
      ),
      h("div", { attrs: { style: "height:16px" } }),
      continueBtn,
    );

    scan(fingerprintCard, { duration: 1200 });
  }

  renderCredentials();

  const view = h("div", { class: "view", attrs: { style: "max-width:560px" } }, card);

  return {
    el: view,
    destroy() {
      destroyed = true;
      timers.forEach((id) => clearTimeout(id));
      timers.clear();
      clearTimeout(availabilityTimer);
    },
  };
}
