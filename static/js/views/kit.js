import {
  alertBox,
  avatar,
  badge,
  btn,
  checkbox,
  divider,
  emptyState,
  field,
  h,
  iconBtn,
  openModal,
  passwordField,
  screenHead,
  setLoading,
  skeleton,
  toast,
  toggle,
} from "../components/ui.js";
import { fingerprintBlock } from "../components/security.js";
import {
  cipherBurst,
  dangerFlash,
  dangerWave,
  decryptGlyphs,
  glyphCurtain,
  glyphSweep,
  lockRings,
  playIgnition,
} from "../motion/effects.js";
import { prefersReducedMotion } from "../state.js";
import { icon } from "../components/icons.js";

export function kitView() {
  const motionStage = h(
    "div",
    { class: "motion-lab__stage" },
    h("span", { class: "motion-lab__label", text: "GlyphStage · один canvas" }),
  );

  function block(title, ...children) {
    return h(
      "section",
      { class: "kit-block" },
      h("div", { class: "kit-block__title", text: title }),
      ...children,
    );
  }

  const loadingBtn = btn({ label: "Загрузка", variant: "secondary" });
  loadingBtn.addEventListener("click", () => {
    setLoading(loadingBtn, true);
    setTimeout(() => setLoading(loadingBtn, false), 1200);
  });

  const errorField = field({
    label: "Поле с ошибкой",
    name: "kit_error",
    iconName: "hash",
    value: "A3-8XK2",
    hint: "Подсказка под полем",
  });
  errorField.setError("Пользователь не найден.");

  const t1 = toggle({ checked: true, label: "Toggle" });
  const t2 = toggle({ checked: false, label: "Toggle off" });
  const c1 = checkbox({ label: "Чекбокс включён", checked: true });
  const c2 = checkbox({ label: "Чекбокс выключен" });

  const kit = h(
    "div",
    { class: "view" },
    screenHead({
      index: "00 / KIT",
      title: "UI-кит",
      subtitle:
        "Компоненты, состояния и сцены GlyphStage. Открывается без входа и не использует реальные данные.",
      actions: badge(
        prefersReducedMotion() ? "reduced motion" : "motion on",
        prefersReducedMotion() ? "purple" : "teal",
        "sparkle",
      ),
    }),
    h(
      "div",
      { class: "kit-grid" },
      block(
        "Кнопки",
        h(
          "div",
          { class: "kit-stack" },
          h(
            "div",
            { class: "kit-row" },
            btn({ label: "Primary", variant: "primary" }),
            btn({ label: "Secondary", variant: "secondary" }),
            btn({ label: "Danger", variant: "danger" }),
            btn({ label: "Ghost", variant: "ghost" }),
          ),
          h(
            "div",
            { class: "kit-row" },
            btn({ label: "Small", variant: "primary", size: "sm", iconName: "plus" }),
            iconBtn("settings", "Настройки"),
            loadingBtn,
          ),
        ),
      ),
      block(
        "Поля",
        h(
          "div",
          { class: "kit-stack" },
          field({ label: "ID пользователя", iconName: "user", placeholder: "kirill" }).el,
          passwordField({ label: "Пароль", iconName: "lock", placeholder: "минимум 12 символов" }).el,
          errorField.el,
        ),
      ),
      block(
        "Флаги",
        h(
          "div",
          { class: "kit-stack" },
          h("div", { class: "kit-row" }, c1.el, c2.el),
          h("div", { class: "kit-row" }, t1.el, t2.el),
        ),
      ),
      block(
        "Бейджи и аватары",
        h(
          "div",
          { class: "kit-stack" },
          h(
            "div",
            { class: "kit-row" },
            badge("default"),
            badge("green", "green", "check"),
            badge("red", "red", "alert"),
            badge("blue", "blue"),
            badge("teal", "teal"),
            badge("purple", "purple"),
          ),
          h(
            "div",
            { class: "kit-row" },
            avatar("Кирилл"),
            avatar("Анна Волкова", { online: true }),
            avatar("Марк Соколов", { size: "lg" }),
            avatar("София", { size: "sm", online: true }),
          ),
        ),
      ),
      block(
        "Алерты",
        h(
          "div",
          { class: "kit-stack" },
          alertBox({ variant: "info", title: "Информация", text: "Сервер хранит только шифротекст.", iconName: "info" }),
          alertBox({ variant: "warning", title: "Внимание", text: "Сверьте отпечаток по второму каналу.", iconName: "shield" }),
          alertBox({ variant: "danger", title: "Опасность", text: "Ключ безопасности изменился.", iconName: "alert" }),
          alertBox({ variant: "success", title: "Готово", text: "Ключ подтверждён.", iconName: "check" }),
        ),
      ),
      block(
        "Ключи",
        h(
          "div",
          { class: "kit-stack" },
          fingerprintBlock("9F2C A1D7 44B0 8E36 5C92 0D1F 7A48 B3E5"),
          h(
            "div",
            { class: "code-box" },
            h("div", { class: "code-box__value", text: "K7-2M9Q" }),
            btn({ label: "Копировать", variant: "ghost", size: "sm", iconName: "copy" }),
          ),
        ),
      ),
      block(
        "Прогресс",
        h(
          "div",
          { class: "kit-stack" },
          h("div", { class: "progress" }, h("div", { class: "progress__bar", attrs: { style: "width:64%" } })),
          h(
            "div",
            { class: "steps" },
            h("div", { class: "step is-done" }, h("span", { class: "step__marker" }, icon("check", 11)), h("span", { text: "Ключ получен" })),
            h("div", { class: "step is-active" }, h("span", { class: "step__marker" }, "02"), h("span", { text: "Проверка отпечатка" })),
            h("div", { class: "step" }, h("span", { class: "step__marker" }, "03"), h("span", { text: "Сессия установлена" })),
          ),
        ),
      ),
      block(
        "Пустое состояние",
        emptyState({
          iconName: "chat",
          title: "Пока тихо",
          text: "Здесь появятся сообщения.",
          action: btn({ label: "Новый диалог", variant: "primary", size: "sm", iconName: "plus" }),
        }),
      ),
      block(
        "Скелетоны",
        h(
          "div",
          { class: "kit-stack" },
          skeleton("100%", "14px"),
          skeleton("72%", "14px"),
          skeleton("88%", "14px"),
        ),
      ),
      block(
        "Обратная связь",
        h(
          "div",
          { class: "kit-row" },
          btn({
            label: "Тост",
            variant: "secondary",
            size: "sm",
            onClick: () => toast({ title: "Сообщение отправлено", text: "Доставлено на устройство.", variant: "success" }),
          }),
          btn({
            label: "Ошибка",
            variant: "secondary",
            size: "sm",
            onClick: () => toast({ title: "Ошибка отправки", text: "Проверьте соединение.", variant: "danger" }),
          }),
          btn({
            label: "Модалка",
            variant: "secondary",
            size: "sm",
            onClick: () =>
              openModal({
                title: "Проверка ключа",
                subtitle: "Пример модального окна",
                iconName: "fingerprint",
                body: fingerprintBlock("9F2C A1D7 44B0 8E36 5C92 0D1F 7A48 B3E5"),
                actions: [btn({ label: "Закрыть", variant: "primary", onClick: () => document.querySelector(".modal-backdrop")?.click() })],
              }),
          }),
        ),
      ),
      block(
        "Motion · GlyphStage",
        h(
          "div",
          { class: "motion-lab" },
          h(
            "div",
            { class: "motion-lab__grid" },
            btn({
              label: "Ignition",
              variant: "secondary",
              size: "sm",
              onClick: () => playIgnition({ force: true }),
            }),
            btn({
              label: "Decrypt",
              variant: "secondary",
              size: "sm",
              onClick: () =>
                decryptGlyphs(motionStage, { text: "OLM MSG", duration: 800 }),
            }),
            btn({
              label: "Glyph Curtain",
              variant: "secondary",
              size: "sm",
              onClick: () => glyphCurtain({ origin: motionStage }),
            }),
            btn({
              label: "Glyph Sweep",
              variant: "secondary",
              size: "sm",
              onClick: () => glyphSweep(motionStage),
            }),
            btn({
              label: "Glyph Rings",
              variant: "secondary",
              size: "sm",
              onClick: () => lockRings(motionStage, true),
            }),
            btn({
              label: "Cipher Burst",
              variant: "secondary",
              size: "sm",
              onClick: () => cipherBurst(motionStage),
            }),
            btn({
              label: "Red Fault",
              variant: "secondary",
              size: "sm",
              onClick: () => {
                dangerWave(motionStage);
                dangerFlash();
              },
            }),
          ),
          motionStage,
          h(
            "div",
            { class: "kit-row", attrs: { style: "gap:12px;align-items:center" } },
            h(
              "div",
              { class: "typing", attrs: { "aria-label": "Индикатор набора" } },
              h("i"),
              h("i"),
              h("i"),
            ),
            h("span", { class: "field__hint", text: "pixel typing · square steps" }),
          ),
          h("p", {
            class: "motion-lab__note",
            text: "Одна низкорезреженная dot-matrix сцена за раз: rAF работает только пока сцена активна, любой ввод пропускает сцену. При reduced motion эффекты отключаются, состояние остаётся доступным.",
          }),
        ),
      ),
    ),
    divider("только тёмная тема · без вложений"),
  );

  return {
    el: kit,
    destroy() {
      /* GlyphStage scenes are cancelled centrally on route change. */
    },
  };
}
