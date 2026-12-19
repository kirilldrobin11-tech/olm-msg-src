import { api, on } from "../api/client.js";
import { store } from "../state.js";
import {
  alertBox,
  avatar,
  badge,
  btn,
  clear,
  emptyState,
  field,
  formatDayShort,
  h,
  screenHead,
  skeleton,
  toast,
} from "../components/ui.js";
import { navigate } from "../router.js";
import { icon } from "../components/icons.js";

export function dialogsView() {
  const view = h("div", { class: "view view--narrow" });
  const myId = store.get().user?.id ?? 0;
  let all = [];
  let loaded = false;
  let failed = false;
  let filter = "all";
  let query = "";
  let refreshTimer = 0;
  let destroyed = false;
  let loadInFlight = false;
  let reloadQueued = false;

  const list = h("div", { class: "dialog-list" });
  const summary = h("p", { class: "field__hint", attrs: { style: "margin-top:12px" } });

  const searchField = field({
    placeholder: "Поиск по имени, ID или коду",
    name: "search",
    iconName: "search",
    onInput: (value) => {
      query = value.trim().toLowerCase();
      renderList();
    },
  });

  const filters = h(
    "div",
    { class: "filters", attrs: { role: "group", "aria-label": "Фильтр диалогов" } },
    ...[
      ["all", "Все"],
      ["unread", "Непрочитанные"],
      ["verified", "Проверенные"],
    ].map(([key, label]) => {
      const chip = h("button", {
        class: "chip",
        type: "button",
        attrs: { "aria-pressed": key === filter ? "true" : "false" },
        on: {
          click: () => {
            filter = key;
            filters.querySelectorAll(".chip").forEach((el) => {
              el.setAttribute("aria-pressed", el.dataset.filter === key ? "true" : "false");
            });
            renderList();
          },
        },
        data: { filter: key },
      }, h("span", { text: label }));
      return chip;
    }),
  );

  function matches(dialog) {
    if (filter === "unread" && !dialog.unread) return false;
    if (filter === "verified" && !dialog.verified) return false;
    if (!query) return true;
    const haystack = [
      dialog.user.name,
      dialog.user.username,
      dialog.lastText,
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(query);
  }

  function row(dialog) {
    const unread = dialog.unread > 0;

    return h(
      "button",
      {
        class: `dialog-row${unread ? " dialog-row--new" : ""}`,
        type: "button",
        attrs: {
          "aria-label": `Диалог с ${dialog.user.name}${unread ? `, ${dialog.unread} непрочитанных` : ""}`,
        },
        on: { click: () => navigate(`/chat/${dialog.id}`) },
      },
      avatar(dialog.user.name, { online: dialog.user.online }),
      h(
        "div",
        { class: "dialog-row__body" },
        h(
          "div",
          { class: "dialog-row__top" },
          h(
            "div",
            { class: "dialog-row__name" },
            h("span", { text: dialog.user.name }),
            dialog.verified
              ? h("span", { attrs: { title: "Отпечаток сверен вручную", style: "color:var(--text);display:grid;place-items:center" } }, icon("shieldCheck", 12))
              : null,
            dialog.keyChanged
              ? (() => {
                  const mark = badge("ключ", "red", "alert");
                  mark.title = "Ключ безопасности изменился";
                  return mark;
                })()
              : null,
          ),
          h("span", { class: "dialog-row__time", text: formatDayShort(dialog.lastAt) }),
        ),
        h(
          "div",
          { class: "dialog-row__bottom" },
          h(
            "div",
            { class: "dialog-row__preview" },
            dialog.lastSenderId === myId ? h("span", { class: "self", text: "Вы: " }) : null,
            h("span", { text: dialog.lastText || "Диалог начат" }),
          ),
          h(
            "div",
            { class: "dialog-row__badges" },
            dialog.unread ? h("span", { class: "unread", text: String(dialog.unread) }) : null,
          ),
        ),
      ),
    );
  }

  function renderList() {
    clear(list);
    clear(summary);

    if (!loaded) {
      for (let i = 0; i < 4; i += 1) {
        list.appendChild(
          h(
            "div",
            { class: "dialog-skeleton" },
            h("div", { class: "skeleton dialog-skeleton__avatar" }),
            h(
              "div",
              { class: "dialog-skeleton__lines" },
              skeleton("42%", "11px"),
              skeleton("78%", "10px"),
            ),
            skeleton("34px", "10px"),
          ),
        );
      }
      return;
    }

    if (failed) {
      list.appendChild(
        h(
          "div",
          { attrs: { style: "padding:24px" } },
          alertBox({
            variant: "danger",
            title: "Не удалось загрузить диалоги",
            text: "Проверьте соединение и повторите попытку.",
            iconName: "wifiOff",
          }),
          h(
            "div",
            { attrs: { style: "margin-top:12px" } },
            btn({
              label: "Повторить",
              variant: "secondary",
              size: "sm",
              iconName: "refresh",
              onClick: () => load(),
            }),
          ),
        ),
      );
      return;
    }

    const visible = all.filter(matches);

    if (!visible.length) {
      const hasFilters = filter !== "all" || query;
      list.appendChild(
        emptyState({
          iconName: hasFilters ? "search" : "chat",
          title: hasFilters ? "Ничего не найдено" : "Пока нет диалогов",
          text: hasFilters
            ? "Измените запрос или сбросьте фильтры."
            : "Начните первый диалог по уникальному коду собеседника.",
          action: btn({
            label: hasFilters ? "Сбросить фильтры" : "Новый диалог",
            variant: "primary",
            size: "sm",
            iconName: hasFilters ? "refresh" : "plus",
            onClick: () => {
              if (hasFilters) {
                filter = "all";
                query = "";
                searchField.input.value = "";
                filters.querySelectorAll(".chip").forEach((el) => {
                  el.setAttribute("aria-pressed", el.dataset.filter === "all" ? "true" : "false");
                });
                renderList();
              } else {
                navigate("/new");
              }
            },
          }),
        }),
      );
      return;
    }

    visible.forEach((dialog) => list.appendChild(row(dialog)));

    const unread = all.reduce((sum, d) => sum + d.unread, 0);
    summary.textContent = `${all.length} диалогов · ${unread} непрочитанных · показано ${visible.length}`;
  }

  async function load({ initial = false } = {}) {
    if (loadInFlight) {
      reloadQueued = true;
      return;
    }
    loadInFlight = true;
    if (initial) {
      failed = false;
      renderList();
    }
    try {
      const next = await api.dialogs();
      all = next;
      loaded = true;
      failed = false;
      store.set({
        dialogs: all,
        unreadTotal: all.reduce((sum, d) => sum + d.unread, 0),
      });
      renderList();
    } catch (error) {
      if (!loaded) {
        loaded = true;
        failed = true;
        renderList();
      }
      toast({ title: "Ошибка загрузки", text: error.message, variant: "danger" });
    } finally {
      loadInFlight = false;
      if (reloadQueued && !destroyed) {
        reloadQueued = false;
        load();
      }
    }
  }

  view.append(
    screenHead({
      index: "05 / DIALOGS",
      title: "Диалоги",
      subtitle: "Только личные беседы 1:1. Сообщения хранятся на сервере в зашифрованном виде.",
      actions: btn({
        label: "Новый диалог",
        variant: "primary",
        size: "sm",
        iconName: "plus",
        onClick: () => navigate("/new"),
      }),
    }),
    h("div", { class: "dialogs-toolbar" }, searchField.el, filters),
    list,
    summary,
  );

  load({ initial: true });

  function scheduleReload() {
    if (destroyed) return;
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      refreshTimer = 0;
      if (!destroyed) load();
    }, 250);
  }

  const unsubscribers = [
    on("message", scheduleReload),
    on("receipt", scheduleReload),
    on("dialogs-changed", scheduleReload),
    on("resync", scheduleReload),
  ];

  return {
    el: view,
    destroy() {
      destroyed = true;
      clearTimeout(refreshTimer);
      unsubscribers.forEach((unsubscribe) => unsubscribe());
    },
  };
}
