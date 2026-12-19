import { api, ApiError, on } from "../api/client.js";
import { store } from "../state.js";
import {
  alertBox,
  avatar,
  badge,
  btn,
  checkbox,
  clear,
  copyText,
  emptyState,
  formatDay,
  formatTime,
  h,
  iconBtn,
  openModal,
  setLoading,
  toast,
} from "../components/ui.js";
import { fingerprintBlock } from "../components/security.js";
import {
  cipherBurst,
  dangerFlash,
  dangerWave,
  pulse,
  scan,
  secureTransition,
} from "../motion/effects.js";
import { navigate } from "../router.js";
import { icon } from "../components/icons.js";

const MAX_LENGTH = 4000;

function dayLabel(ts) {
  const date = new Date(ts);
  const today = new Date();
  const startToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const startDate = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diff = Math.round((startToday - startDate) / 86400000);
  if (diff === 0) return "Сегодня";
  if (diff === 1) return "Вчера";
  return formatDay(ts);
}

export function chatView({ dialogId, focusKeyInfo = false } = {}) {
  const myId = store.get().user?.id ?? 0;
  const id =
    dialogId === "first"
      ? Number(store.get().dialogs?.[0]?.id || 0)
      : Number(dialogId);
  const timers = new Set();
  let destroyed = false;
  let dialog = null;
  let messages = [];
  let loaded = false;
  let failed = false;
  let sending = false;

  function later(fn, ms) {
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (!destroyed) fn();
    }, ms);
    timers.add(timer);
    return timer;
  }

  const headAvatar = h("div", { class: "chat-head__avatar" });
  const headName = h("div", { class: "chat-head__name" });
  const headMeta = h("div", { class: "chat-head__meta" });
  const banners = h("div", { class: "chat-banners" });
  const scroll = h("div", {
    class: "chat-scroll",
    attrs: { role: "log", "aria-live": "polite", "aria-relevant": "additions" },
  });
  const inner = h("div", { class: "chat-scroll__inner" });
  scroll.appendChild(inner);

  const scrollBtn = h(
    "button",
    {
      class: "chat-scroll-btn",
      type: "button",
      attrs: { "aria-label": "Прокрутить вниз" },
      on: { click: () => scrollToBottom() },
    },
    icon("chevronDown", 16),
  );

  const scrollWrap = h("div", { class: "chat-scroll-wrap" }, scroll, scrollBtn);

  const composerField = h("textarea", {
    class: "composer__field",
    rows: 1,
    placeholder: "Написать сообщение…",
    attrs: {
      maxlength: String(MAX_LENGTH),
      "aria-label": "Текст сообщения",
      enterkeyhint: "send",
    },
    on: {
      input: () => {
        autoGrow();
        updateComposer();
      },
      keydown: (event) => {
        if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
          event.preventDefault();
          send();
        }
      },
    },
  });

  const counter = h("span", { class: "composer__counter" });

  const sendBtn = h(
    "button",
    {
      class: "composer__send",
      type: "button",
      disabled: true,
      attrs: { "aria-label": "Отправить сообщение" },
      on: { click: () => send() },
    },
    icon("send", 17),
  );

  const composer = h(
    "div",
    { class: "composer" },
    h(
      "div",
      { class: "composer__inner" },
      composerField,
      counter,
      sendBtn,
    ),
    h(
      "div",
      { class: "composer__hint" },
      h("span", { text: "Enter — отправить · Shift+Enter — новая строка" }),
      h("span", { text: "Только текст · лимит 4000" }),
    ),
  );

  const chat = h("div", { class: "chat" });

  function updateHead() {
    clear(headAvatar);
    clear(headName);
    clear(headMeta);
    if (!dialog) return;

    const av = avatar(dialog.user.name, { online: dialog.user.online });
    av.classList.add("msg__avatar");
    headAvatar.appendChild(av);

    headName.append(
      h("span", { text: dialog.user.name }),
      dialog.verified
        ? h(
            "span",
            { attrs: { title: "Отпечаток сверен вручную", style: "display:grid;place-items:center;color:var(--text)" } },
            icon("shieldCheck", 13),
          )
        : badge("не проверен", ""),
    );

    headMeta.append(
      h("span", {
        class: `status-dot${dialog.user.online ? " status-dot--online" : ""}`,
        attrs: { style: "width:6px;height:6px" },
      }),
      h("span", { text: dialog.user.online ? "в сети" : "не в сети" }),
      h("span", { text: "·" }),
      h("span", { text: `@${dialog.user.username}` }),
      h("span", { text: "·" }),
      h("span", { attrs: { style: "color:var(--text-2)" }, text: "E2E · Olm" }),
    );
  }

  function renderBanners() {
    clear(banners);
    if (!dialog) return;

    if (dialog.keyChanged) {
      banners.appendChild(
        h(
          "div",
          { class: "alert alert--danger" },
          h("span", { class: "alert__icon" }, icon("alert", 15)),
          h(
            "div",
            { class: "alert__body" },
            h("div", { class: "alert__title", text: "Ключ безопасности изменился" }),
            h("div", {
              class: "alert__text",
              text: "Новый отпечаток не совпадает с сохранённым. Не отправляйте секреты, пока не сверите ключ.",
            }),
          ),
          btn({
            label: "Проверить",
            variant: "danger",
            size: "sm",
            iconName: "fingerprint",
            onClick: () => openKeyChange({ force: false }),
          }),
        ),
      );
    }

    if (!navigator.onLine) {
      banners.appendChild(
        alertBox({
          variant: "warning",
          title: "Нет соединения",
          text: "Сообщения не отправляются. Черновик сохранится в поле ввода.",
          iconName: "wifiOff",
        }),
      );
    }
  }

  function statusIcon(status) {
    if (status === "sending") return icon("clock", 12);
    if (status === "sent") return icon("check", 12);
    if (status === "delivered") return icon("checkDouble", 12);
    return icon("checkDouble", 12);
  }

  function messageMeta(message) {
    const status = h(
      "span",
      { class: `msg__status${message.status === "sending" ? " msg__status--sending" : ""}`, data: { status: message.status } },
      statusIcon(message.status),
    );
    if (message.senderId !== myId) status.classList.add("hidden");

    return h(
      "div",
      { class: "msg__meta" },
      h("span", { text: formatTime(message.at) }),
      status,
    );
  }

  function messageEl(message, previous) {
    const out = message.senderId === myId;
    const grouped =
      previous &&
      previous.type === "text" &&
      previous.senderId === message.senderId &&
      message.at - previous.at < 5 * 60000;

    const bubble = h("div", { class: "msg__bubble", text: message.text });
    const content = h("div", { class: "msg__content" }, bubble, messageMeta(message));

    const el = h(
      "div",
      {
        class: `msg msg--${out ? "out" : "in"}${grouped ? " msg--grouped" : " msg--first"}`,
        data: { id: String(message.id) },
      },
      !out && !grouped
        ? (() => {
            const av = avatar(dialog?.user.name || "?", { size: "sm" });
            av.classList.add("msg__avatar");
            return av;
          })()
        : null,
      content,
    );

    return el;
  }

  function renderMessages() {
    clear(inner);

    if (!loaded) {
      for (let i = 0; i < 5; i += 1) {
        inner.appendChild(
          h(
            "div",
            {
              class: `msg msg--${i % 2 ? "out" : "in"} msg--first`,
              attrs: { style: "width:min(72%,420px)" },
            },
            h("div", {
              class: "skeleton",
              attrs: { style: `height:${36 + (i % 3) * 8}px;border-radius:16px` },
            }),
          ),
        );
      }
      return;
    }

    if (failed) {
      inner.appendChild(
        emptyState({
          iconName: "alert",
          title: "Сообщения не загрузились",
          text: "Проверьте соединение и попробуйте снова.",
          action: btn({
            label: "Повторить",
            variant: "secondary",
            size: "sm",
            iconName: "refresh",
            onClick: load,
          }),
        }),
      );
      return;
    }

    if (!messages.length) {
      inner.appendChild(
        emptyState({
          iconName: "chat",
          title: "Начните разговор",
          text: "Первое сообщение установит Olm-сессию. До сверки отпечатка не отправляйте чувствительные данные.",
        }),
      );
      return;
    }

    let lastDay = null;
    let firstUnreadShown = false;

    messages.forEach((message, index) => {
      const day = new Date(message.at).toDateString();
      if (day !== lastDay) {
        inner.appendChild(h("div", { class: "chat-date", text: dayLabel(message.at) }));
        lastDay = day;
      }

      if (!firstUnreadShown && message.senderId !== myId && message.status !== "read") {
        inner.appendChild(h("div", { class: "chat-new", text: "Новые сообщения" }));
        firstUnreadShown = true;
      }

      if (message.type === "system") {
        inner.appendChild(h("div", { class: "msg-system", text: message.text }));
      } else {
        inner.appendChild(messageEl(message, messages[index - 1]));
      }
    });
  }

  function updateComposer() {
    const length = composerField.value.length;
    counter.textContent = `${length}/${MAX_LENGTH}`;
    counter.classList.toggle("is-visible", length > MAX_LENGTH * 0.8);
    counter.classList.toggle("is-over", length >= MAX_LENGTH);
    sendBtn.disabled = sending || composerField.value.trim().length === 0;
  }

  function autoGrow() {
    composerField.style.height = "auto";
    composerField.style.height = `${Math.min(composerField.scrollHeight, 132)}px`;
  }

  function atBottom() {
    return scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 90;
  }

  function scrollToBottom(behavior = "smooth") {
    scroll.scrollTo({ top: scroll.scrollHeight, behavior });
  }

  scroll.addEventListener("scroll", () => {
    scrollBtn.classList.toggle("is-visible", !atBottom());
  });

  function setMessageStatus(message, status) {
    message.status = status;
    const el = inner.querySelector(`[data-id="${message.id}"]`);
    if (!el) return;
    const statusEl = el.querySelector(".msg__status");
    if (!statusEl) return;
    statusEl.dataset.status = status;
    statusEl.classList.toggle("msg__status--sending", status === "sending");
    clear(statusEl);
    statusEl.appendChild(statusIcon(status));
  }

  async function send() {
    const text = composerField.value.trim();
    if (!text || sending || !dialog) return;

    sending = true;
    updateComposer();

    const temp = {
      id: `tmp-${Date.now()}`,
      senderId: myId,
      text,
      at: Date.now(),
      status: "sending",
      type: "text",
    };

    messages.push(temp);
    const previous = messages[messages.length - 2];
    const el = messageEl(temp, previous);
    el.classList.add("msg--sent");
    inner.querySelector(".empty")?.remove();
    inner.appendChild(el);

    composerField.value = "";
    autoGrow();
    scrollToBottom();
    cipherBurst(el);
    sending = false;
    updateComposer();

    try {
      const saved = await api.send(id, text);
      temp.id = saved.id;
      temp.at = saved.at;
      temp.status = saved.status;
      el.dataset.id = String(saved.id);
      setMessageStatus(temp, saved.status);
    } catch (error) {
      setMessageStatus(temp, "sending");
      const statusEl = el.querySelector(".msg__status");
      if (statusEl) {
        statusEl.classList.remove("msg__status--sending");
        clear(statusEl);
        statusEl.appendChild(icon("alert", 12));
        statusEl.style.color = "var(--red-text)";
      }
      toast({
        title: "Сообщение не отправлено",
        text: error.message,
        variant: "danger",
      });
      if (!composerField.value) {
        composerField.value = text;
        autoGrow();
        updateComposer();
      }
    }
  }

  function appendIncoming(message) {
    if (!loaded || failed) return;
    if (messages.some((item) => String(item.id) === String(message.id))) return;
    if (message.dialogId !== id) return;

    const el = messageEl(message, messages[messages.length - 1]);
    messages.push(message);
    if (!messages.length) inner.querySelector(".empty")?.remove();
    el.classList.add("msg--pulse");
    inner.appendChild(el);

    const mine = message.senderId === myId;
    if (!mine) {
      api.ack(id, message.id, "read").catch(() => {});
      message.status = "read";
      setMessageStatus(message, "read");
    }

    if (atBottom()) {
      scrollToBottom();
    } else if (!mine) {
      toast({
        title: `Новое сообщение · ${dialog?.user.name || "диалог"}`,
        text: message.text,
        variant: "info",
        iconName: "chat",
      });
      scrollBtn.classList.add("is-visible");
    }
    if (!mine) pulse(el);
  }

  function applyReceipt(payload) {
    if (!payload || payload.dialogId !== id) return;
    const message = messages.find((item) => String(item.id) === String(payload.messageId));
    if (!message) return;
    if (message.status === "read") return;
    if (payload.status === "delivered" && message.status !== "sent") return;
    message.status = payload.status;
    setMessageStatus(message, payload.status);
  }

  const unsubscribeMessage = on("message", (payload) => {
    if (destroyed) return;
    appendIncoming(payload);
  });

  const unsubscribeReceipt = on("receipt", (payload) => {
    if (destroyed) return;
    applyReceipt(payload);
  });

  const unsubscribeResync = on("resync", () => {
    if (destroyed) return;
    load();
  });

  function openKeyChange({ force = false } = {}) {
    if (!dialog) return;
    if (!dialog.keyChanged) {
      openKeyInfo();
      return;
    }

    const oldValue = dialog.previousFingerprint || "не сохранён";
    const newValue = dialog.user.fingerprint;

    const agree = checkbox({
      label: "Я сверил новый отпечаток с собеседником по независимому каналу.",
      name: "key_confirm",
    });

    const confirmBtn = btn({
      label: "Подтвердить ключ",
      variant: "danger",
      disabled: true,
    });

    agree.input.addEventListener("change", () => {
      confirmBtn.disabled = !agree.input.checked;
    });

    const modal = openModal({
      title: "Ключ изменился",
      subtitle: "Проверьте отпечаток до отправки новых сообщений",
      iconName: "alert",
      wide: true,
      body: h(
        "div",
        { class: "stack gap-4" },
        alertBox({
          variant: "danger",
          title: "Возможна подмена ключа",
          text: "Собеседник мог переустановить приложение — или соединение пытается перехватить посредник. Отличить эти случаи можно только сверкой по второму каналу.",
          iconName: "alert",
        }),
        fingerprintBlock(oldValue, { label: "Сохранённый отпечаток", tone: "old" }),
        h(
          "div",
          { class: "row gap-2", attrs: { style: "justify-content:center;color:var(--text-3)" } },
          h("span", { attrs: { style: "height:1px;flex:1;background:var(--border)" } }),
          h("span", { class: "mono", text: "заменён на" }),
          h("span", { attrs: { style: "height:1px;flex:1;background:var(--border)" } }),
        ),
        fingerprintBlock(newValue, { label: "Новый отпечаток", tone: "new" }),
        agree.el,
      ),
      actions: [
        btn({
          label: "Отмена",
          variant: "ghost",
          onClick: () => modal.close("cancel"),
        }),
        confirmBtn,
      ],
    });

    dangerWave(modal.el);
    dangerFlash();

    confirmBtn.addEventListener("click", async () => {
      if (!agree.input.checked) return;
      setLoading(confirmBtn, true);
      try {
        const updated = await api.acceptKeyChange(id);
        dialog = { ...dialog, ...updated };
        dialog.keyChanged = false;
        dialog.verified = true;
        modal.close("confirmed");
        renderBanners();
        updateHead();
        secureTransition(chat, { duration: 600 });
        toast({
          title: "Ключ подтверждён",
          text: "Отпечаток сохранён. Сессия продолжена.",
          variant: "success",
        });
      } catch (error) {
        toast({ title: "Не удалось подтвердить ключ", text: error.message, variant: "danger" });
        dangerWave(modal.el);
      } finally {
        setLoading(confirmBtn, false);
      }
    });
  }

  function openKeyInfo() {
    if (!dialog) return;

    const body = h(
      "div",
      { class: "stack gap-4" },
      fingerprintBlock(dialog.user.fingerprint, { label: `Ключ ${dialog.user.name}` }),
      alertBox({
        variant: dialog.verified ? "success" : "info",
        title: dialog.verified ? "Отпечаток сверен" : "Отпечаток не сверен",
        text: dialog.verified
          ? "Вы подтвердили этот ключ вручную. При изменении появится предупреждение."
          : "Сравните 8 групп символов с отпечатком на устройстве собеседника. Не сверяйте по тому же каналу, который проверяете.",
        iconName: dialog.verified ? "shieldCheck" : "shield",
      }),
    );

    const verifyBtn = btn({
      label: dialog.verified ? "Снять отметку" : "Я сверил отпечаток",
      variant: dialog.verified ? "ghost" : "primary",
      onClick: async () => {
        setLoading(verifyBtn, true);
        try {
          const updated = await api.setVerified(id, !dialog.verified);
          dialog = { ...dialog, ...updated };
          updateHead();
          modal.close("verified");
          toast({
            title: dialog.verified ? "Ключ отмечен как проверенный" : "Отметка снята",
            variant: dialog.verified ? "success" : "info",
          });
        } catch (error) {
          toast({ title: "Ошибка", text: error.message, variant: "danger" });
        } finally {
          setLoading(verifyBtn, false);
        }
      },
    });

    const copyBtn = btn({
      label: "Копировать",
      variant: "secondary",
      onClick: async () => {
        const ok = await copyText(dialog.user.fingerprint);
        toast({ title: ok ? "Отпечаток скопирован" : "Не удалось скопировать", variant: ok ? "success" : "danger" });
      },
    });

    const modal = openModal({
      title: "Проверка ключа",
      subtitle: "Сверка отпечатка вручную",
      iconName: "fingerprint",
      wide: true,
      body,
      actions: [
        copyBtn,
        verifyBtn,
      ],
    });

    scan(modal.el, { duration: 1000 });
  }

  async function load() {
    loaded = false;
    failed = false;
    renderMessages();
    try {
      dialog = await api.dialog(id);
      messages = await api.messages(id);
      updateHead();
      renderBanners();
      loaded = true;
      renderMessages();
      scrollToBottom("auto");

      const wasUnread = dialog.unread || 0;
      if (wasUnread) {
        await api.markRead(id);
        const state = store.get();
        store.set({
          unreadTotal: Math.max(0, state.unreadTotal - wasUnread),
          dialogs: state.dialogs.map((d) =>
            d.id === id ? { ...d, unread: 0 } : d,
          ),
        });
      }

      if (focusKeyInfo) {
        later(() => openKeyInfo(), 450);
      }
    } catch (error) {
      loaded = true;
      failed = true;
      renderMessages();
      if (error instanceof ApiError && error.status === 401) {
        navigate("/error/session");
      }
    }
  }

  const backBtn = iconBtn("chevronLeft", "Назад к диалогам", () => navigate("/dialogs"), {});
  backBtn.classList.add("chat-head__back");

  const head = h(
    "header",
    { class: "chat-head" },
    backBtn,
    headAvatar,
    h("div", { class: "chat-head__body" }, headName, headMeta),
    h(
      "div",
      { class: "chat-head__actions" },
      iconBtn("fingerprint", "Проверить ключ", openKeyInfo, { bordered: true }),
      iconBtn("info", "О диалоге", () => {
        toast({
          title: "Личный диалог 1:1",
          text: "Только текст. Вложения не поддерживаются в v1.",
          variant: "info",
        });
      }),
    ),
  );

  chat.append(head, banners, scrollWrap, composer);

  const view = h("div", { class: "view view--wide", attrs: { style: "display:flex;flex:1;min-height:0;max-width:none;margin:0" } }, chat);

  load();

  return {
    el: view,
    destroy() {
      destroyed = true;
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
      unsubscribeMessage();
      unsubscribeReceipt();
      unsubscribeResync();
    },
  };
}
