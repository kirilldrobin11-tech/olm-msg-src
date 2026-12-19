import { api, on } from "./api/client.js";
import { store } from "./state.js";
import { applyPrefs, loadPrefs } from "./preferences.js";
import { GlyphStage } from "./motion/glyph-stage.js";
import { glyphCurtain, glyphSweep, playIgnition } from "./motion/effects.js";
import { brandMark } from "./components/brand.js";
import {
  avatar,
  btn,
  closeAllModals,
  confirmModal,
  h,
  toast,
} from "./components/ui.js";
import { icon } from "./components/icons.js";
import { matchPath, navigate, startRouter } from "./router.js";
import { loginView } from "./views/login.js";
import { registerView } from "./views/register.js";
import { unlockView } from "./views/unlock.js";
import { profileView } from "./views/profile.js";
import { dialogsView } from "./views/dialogs.js";
import { newDialogView } from "./views/newDialog.js";
import { chatView } from "./views/chat.js";
import { settingsView } from "./views/settings.js";
import { errorView } from "./views/errors.js";
import { recoveryView } from "./views/recovery.js";
import { aboutView } from "./views/about.js";
import { kitView } from "./views/kit.js";

const routes = [
  { path: "/login", view: loginView, layout: "auth", title: "Вход", index: "01" },
  { path: "/register", view: registerView, layout: "auth", title: "Регистрация", index: "02" },
  { path: "/unlock", view: unlockView, layout: "auth", title: "Разблокировка", index: "03", public: true },
  { path: "/profile", view: profileView, layout: "app", title: "Профиль", index: "04" },
  { path: "/dialogs", view: dialogsView, layout: "app", title: "Диалоги", index: "05" },
  { path: "/new", view: newDialogView, layout: "app", title: "Новый диалог", index: "06" },
  {
    path: "/chat/:id",
    view: (ctx) => chatView({ dialogId: ctx.params.id }),
    layout: "app",
    flush: true,
    title: "Чат",
    index: "07",
  },
  {
    path: "/key-change",
    view: () => chatView({ dialogId: "first", focusKeyInfo: true }),
    layout: "app",
    flush: true,
    title: "Проверка ключа",
    index: "08",
  },
  { path: "/settings", view: settingsView, layout: "app", title: "Настройки", index: "09" },
  { path: "/error/:code", view: (ctx) => errorView({ code: ctx.params.code }), layout: "auth", title: "Ошибка", index: "10", public: true },
  { path: "/recovery", view: recoveryView, layout: "auth", title: "Восстановление", index: "11", public: true },
  { path: "/about", view: aboutView, layout: "app", title: "О приложении", index: "12" },
  { path: "/kit", view: kitView, layout: "auth", title: "UI-кит", index: "00", public: true },
];

const root = document.getElementById("app");

function connectionPill() {
  return h(
    "span",
    { class: "conn-pill", data: { state: navigator.onLine ? "online" : "offline" } },
    h("span", { class: "conn-dot" }),
    h("span", { class: "conn-label", text: navigator.onLine ? "online" : "offline" }),
  );
}

function syncConnection() {
  document.querySelectorAll(".conn-pill").forEach((el) => {
    const online = navigator.onLine;
    el.dataset.state = online ? "online" : "offline";
    const label = el.querySelector(".conn-label");
    if (label) label.textContent = online ? "online" : "offline";
  });
}

window.addEventListener("online", syncConnection);
window.addEventListener("offline", syncConnection);

on("session-revoked", ({ reason } = {}) => {
  store.set({ user: null, locked: false, dialogs: [], unreadTotal: 0 });
  glyphCurtain({
    onMid: () => {
      navigate("/login", { replace: true });
      toast({
        title: "Сессия завершена",
        text: reason || "Войдите снова, чтобы продолжить.",
        variant: "danger",
      });
    },
  });
});

function navItem({ iconName, label, path, active, badgeCount = 0, onClick }) {
  const el = h(
    "button",
    {
      class: "rail-btn",
      type: "button",
      attrs: {
        "aria-label": label,
        title: label,
        ...(active ? { "aria-current": "page" } : {}),
      },
      on: { click: onClick || (() => navigate(path)) },
    },
    icon(iconName, 20),
  );

  if (badgeCount) {
    el.appendChild(h("span", { class: "rail-btn__badge", text: String(badgeCount) }));
  }

  return el;
}

async function logoutFlow() {
  confirmModal({
    title: "Заблокировать и выйти?",
    subtitle: "Ключи будут удалены из памяти",
    text: "Для повторного входа понадобится пароль и резервная копия. История сообщений на этом устройстве останется в IndexedDB до очистки данных браузера.",
    confirmLabel: "Выйти",
    iconName: "logout",
    onConfirm: async () => {
      await api.logout();
      store.set({ user: null, locked: false, dialogs: [], unreadTotal: 0 });
      glyphCurtain({
        onMid: () => {
          navigate("/login");
          toast({ title: "Вы вышли", variant: "info" });
        },
      });
    },
  });
}

function appShell(content, meta) {
  const state = store.get();
  const path = window.location.hash.replace(/^#/, "").split("?")[0];

  const unreadBadge = h("span", {
    class: `rail-btn__badge${state.unreadTotal ? "" : " hidden"}`,
    text: String(state.unreadTotal || ""),
  });

  const dialogsBtn = navItem({
    iconName: "chat",
    label: "Диалоги",
    path: "/dialogs",
    active: path === "/dialogs" || path.startsWith("/chat/") || path === "/key-change",
  });
  dialogsBtn.appendChild(unreadBadge);

  const rail = h(
    "aside",
    { class: "rail", attrs: { "aria-label": "Основная навигация" } },
    h(
      "div",
      { class: "rail__group" },
      dialogsBtn,
      navItem({ iconName: "plus", label: "Новый диалог", path: "/new", active: path === "/new" }),
      navItem({ iconName: "user", label: "Профиль", path: "/profile", active: path === "/profile" }),
      navItem({ iconName: "settings", label: "Настройки", path: "/settings", active: path === "/settings" }),
    ),
    h("div", { class: "rail__spacer" }),
    h(
      "div",
      { class: "rail__group rail__group--secondary" },
      navItem({ iconName: "info", label: "О приложении", path: "/about", active: path === "/about" }),
      navItem({ iconName: "logout", label: "Выйти", onClick: logoutFlow }),
    ),
  );

  const topbar = h(
    "header",
    { class: "topbar" },
    brandMark({ href: "#/dialogs" }),
    h(
      "div",
      { class: "topbar__center" },
      h("span", { class: "topbar__route" }, h("b", { text: meta.index }), ` / ${meta.title}`),
    ),
    h("div", { class: "topbar__spacer" }),
    h(
      "div",
      { class: "topbar__actions" },
      connectionPill(),
      h("span", { class: "version-tag", text: "v1.0.0 · E2E" }),
      h(
        "button",
        {
          class: "btn btn--icon topbar__avatar",
          type: "button",
          attrs: { "aria-label": "Открыть профиль", title: "Профиль" },
          on: { click: () => navigate("/profile") },
        },
        avatar(state.user?.name || "?", { size: "sm" }),
      ),
    ),
  );

  const main = h(
    "main",
    { class: `main${meta.flush ? " main--flush" : ""}`, id: "main" },
    content,
  );

  const statusbar = h(
    "footer",
    { class: "statusbar" },
    h(
      "span",
      { class: "statusbar__item" },
      h("span", { class: "status-dot", attrs: { style: "background:var(--text)" } }),
      h("span", { text: "Крипто · Vodozemac" }),
    ),
    h("span", { class: "statusbar__sep" }),
    h("span", { class: "statusbar__item" }, icon("database", 11), h("span", { text: "SQLite WAL" })),
    h("span", { class: "statusbar__sep" }),
    h("span", { class: "statusbar__item", attrs: { style: "color:var(--text-2)" } }, h("span", { text: "SSE" })),
    h("span", { class: "statusbar__spacer" }),
    h("span", { class: "statusbar__item" }, icon("shield", 11), h("span", { text: "e2e · olm · aes-256" })),
    h("span", { class: "statusbar__sep" }),
    h("span", { class: "statusbar__item", text: "ui 1.0.0 · 2026.12.02" }),
  );

  const shell = h("div", { class: "app-shell" }, topbar, rail, main, statusbar);

  const unsubscribe = store.subscribe((s) => {
    unreadBadge.textContent = String(s.unreadTotal || "");
    unreadBadge.classList.toggle("hidden", !s.unreadTotal);
  });

  return { el: shell, cleanup: unsubscribe };
}

function authShell(content) {
  return h(
    "div",
    { class: "auth-shell" },
    h(
      "header",
      { class: "auth-shell__top" },
      brandMark({ href: "#/login" }),
      h("span", { class: "topbar__spacer" }),
      connectionPill(),
      h("span", { class: "version-tag", text: "v1.0.0 · E2E" }),
    ),
    h("main", { class: "auth-shell__body", id: "main" }, content),
    h(
      "footer",
      { class: "auth-shell__footer" },
      h("span", { text: "E2E · OLM · AES-256" }),
      h("span", { text: "vodozemac 0.11.2" }),
      h("span", { text: "Argon2id" }),
      h("span", { text: "© 2026" }),
    ),
  );
}

function normalizeView(result) {
  if (!result) return { el: h("div"), cleanup: null };
  if (result instanceof Node) return { el: result, cleanup: null };
  return {
    el: result.el,
    cleanup: typeof result.destroy === "function" ? result.destroy.bind(result) : null,
  };
}

function render(route) {
  const matched = routes
    .map((r) => ({ route: r, params: matchPath(r.path, route.path) }))
    .find((m) => m.params !== null);

  if (!matched) {
    const view = normalizeView(errorView({ code: "notfound" }));
    const shell = authShell(view.el);
    document.title = "OLM MSG — 404";
    return { el: shell, cleanup: view.cleanup };
  }

  const { route: meta, params } = matched;
  const state = store.get();

  if (meta.layout === "app") {
    if (!state.user) {
      navigate("/login", { replace: true });
      return null;
    }
    if (state.locked) {
      navigate("/unlock", { replace: true });
      return null;
    }
  }

  if ((route.path === "/login" || route.path === "/register") && state.user) {
    navigate(state.locked ? "/unlock" : "/dialogs", { replace: true });
    return null;
  }

  if (route.path === "/unlock" && !state.user) {
    navigate("/login", { replace: true });
    return null;
  }

  const ctx = { params, query: route.query };
  let view;
  try {
    view = normalizeView(meta.view(ctx));
  } catch (error) {
    view = normalizeView(errorView({ code: "server" }));
  }

  let shellEl;
  let shellCleanup = null;

  if (meta.layout === "app") {
    const shell = appShell(view.el, meta);
    shellEl = shell.el;
    shellCleanup = shell.cleanup;
  } else {
    shellEl = authShell(view.el);
  }

  document.title = `OLM MSG — ${meta.title}`;

  return {
    el: shellEl,
    cleanup: () => {
      view.cleanup?.();
      shellCleanup?.();
    },
  };
}

function commit(result) {
  window.scrollTo({ top: 0, behavior: "auto" });
  root.replaceChildren(result.el);
  syncConnection();
}

function handleRoute(route) {
  closeAllModals();
  // Cancel any transient scene from the previous page; persistent
  // ceremonies (curtain / ignition) deliberately survive the swap.
  GlyphStage.cancelTransient();
  const result = render(route);
  if (!result) return null;

  commit(result);

  const path = route.path || "";
  const ownScene = path === "/about" || path.startsWith("/error");
  if (!ownScene) {
    const content = result.el.querySelector("#main") || result.el;
    glyphSweep(content);
  }
  return result.cleanup;
}

/* ---------------------------------------------------------
   Auto-lock (real idle timer)
   --------------------------------------------------------- */

let lastActivity = Date.now();

function markActivity() {
  lastActivity = Date.now();
}

["pointerdown", "keydown", "touchstart", "wheel"].forEach((event) => {
  window.addEventListener(event, markActivity, { passive: true });
});

function setupAutoLock() {
  setInterval(() => {
    const state = store.get();
    if (!state.user || state.locked) return;
    const prefs = loadPrefs();
    if (!prefs.autoLock) return;
    if (Date.now() - lastActivity > prefs.autoLock * 60000) {
      api.lock();
      store.set({ locked: true });
      glyphCurtain({
        onMid: () => {
          navigate("/unlock");
          toast({
            title: "Приложение заблокировано",
            text: "Ключи удалены из памяти после бездействия.",
            variant: "info",
          });
        },
      });
    }
  }, 15000);
}

/* ---------------------------------------------------------
   Bootstrap
   --------------------------------------------------------- */

async function bootstrap() {
  applyPrefs(loadPrefs());
  // Boot "IGNITION" plays once per session, over the boot markup,
  // while the session request is already in flight.
  playIgnition();

  try {
    const session = await api.session();
    if (session.authenticated) {
      const list = await api.dialogs();
      store.set({
        user: session.user,
        locked: true,
        dialogs: list,
        unreadTotal: list.reduce((sum, d) => sum + d.unread, 0),
      });
    } else {
      store.set({ user: null, locked: false });
    }
  } catch {
    store.set({ user: null, locked: false });
  }

  if (!window.location.hash) {
    const target = store.get().user ? "/dialogs" : "/login";
    window.history.replaceState(null, "", `#${target}`);
  }

  startRouter(handleRoute);
  setupAutoLock();
}

bootstrap();
