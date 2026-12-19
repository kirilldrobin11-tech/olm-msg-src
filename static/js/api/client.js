/* Browser client for the OLM MSG JSON API.

This module is the only place where transport, crypto engine and UI-shaped
view models meet. It never puts passwords or private keys in storage.
*/

import * as engine from "../crypto/engine.js";
import { CryptoError } from "../crypto/engine.js";
import { http, ApiError } from "./http.js";

export { ApiError };

const listeners = new Map();

export function on(event, handler) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(handler);
  return () => listeners.get(event)?.delete(handler);
}

function emit(event, payload) {
  listeners.get(event)?.forEach((handler) => {
    try {
      handler(payload);
    } catch (error) {
      console.error("realtime handler failed", error);
    }
  });
}

let stream = null;
let authInFlight = false;
let accountDeleting = false;

function disconnectStream() {
  if (stream) {
    stream.close();
    stream = null;
  }
}

async function handleMessage(payload) {
  let text = null;
  let error = null;
  try {
    text = await engine.decryptMessage(payload);
  } catch (cause) {
    error = cause?.message || "Не удалось расшифровать сообщение.";
  }
  if (payload.id && !payload.mine) {
    http(`/messages/${payload.id}/ack`, {
      method: "POST",
      body: { status: "delivered" },
    }).catch(() => {});
  }
  emit("message", { ...payload, text, decryptionError: error });
  emit("dialogs-changed", { dialogId: payload.dialogId });
  syncPrekeys();
}

function connectStream() {
  if (stream || !engine.isUnlocked()) return;
  if (typeof EventSource !== "function") return;
  let streamErrors = 0;
  stream = new EventSource("/api/stream");
  stream.onopen = () => {
    streamErrors = 0;
  };
  stream.addEventListener("ready", () => {
    streamErrors = 0;
    emit("stream-ready", {});
    syncPrekeys();
  });
  stream.addEventListener("message", (event) => {
    try {
      const payload = JSON.parse(event.data);
      handleMessage(payload);
    } catch {
      /* ignore malformed frame */
    }
  });
  stream.addEventListener("receipt", (event) => {
    try {
      emit("receipt", JSON.parse(event.data));
    } catch {
      /* ignore */
    }
  });
  stream.addEventListener("resync", () => emit("resync", {}));
  stream.addEventListener("session_revoked", (event) => {
    if (authInFlight || accountDeleting) return;
    let reason = "Сессия завершена.";
    try {
      reason = JSON.parse(event.data).reason || reason;
    } catch {
      /* ignore */
    }
    disconnectStream();
    engine.lock();
    emit("session-revoked", { reason });
  });
  stream.onerror = () => {
    emit("stream-error", {});
    streamErrors += 1;
    if (streamErrors < 3) return;
    http("/me")
      .then(() => {
        streamErrors = 0;
      })
      .catch((error) => {
        if (error?.status === 401) {
          disconnectStream();
          engine.lock();
          emit("session-revoked", { reason: "Сессия истекла. Войдите снова." });
        }
      });
  };
}

/* -------------------------------------------------------------------------
   Shape helpers
   ------------------------------------------------------------------------- */

function deviceLabel() {
  const ua = navigator.userAgent;
  const platform = /Windows/i.test(ua)
    ? "Windows"
    : /Mac/i.test(ua)
      ? "macOS"
      : /Android/i.test(ua)
        ? "Android"
        : /iPhone|iPad/i.test(ua)
          ? "iOS"
          : "Linux";
  const browser = /Edg\//i.test(ua)
    ? "Edge"
    : /Firefox\//i.test(ua)
      ? "Firefox"
      : /Chrome\//i.test(ua)
        ? "Chrome"
        : /Safari\//i.test(ua)
          ? "Safari"
          : "Браузер";
  return `${platform} · ${browser}`;
}

function statusFor(message) {
  if (!message.mine) return message.readAt ? "read" : "delivered";
  if (message.readAt) return "read";
  if (message.deliveredAt) return "delivered";
  return "sent";
}

async function enrichDialog(dialog) {
  const peer = dialog.user;
  let pin = { keyChanged: false, verified: false, previousFingerprint: null };
  if (peer?.ed25519) {
    pin = await engine.inspectPeer(peer.id, peer.ed25519, peer.fingerprint);
  }
  const last = dialog.lastMessage;
  let lastText = "";
  if (last) {
    const cached = await engine.readCached(last.id);
    lastText = cached ?? (last.mine ? "—" : "Зашифрованное сообщение");
  }
  return {
    id: dialog.id,
    user: peer,
    keyChanged: pin.keyChanged,
    verified: pin.verified,
    previousFingerprint: pin.previousFingerprint,
    unread: dialog.unread || 0,
    lastText,
    lastAt: last?.at || dialog.createdAt,
    lastSenderId: last?.senderId || 0,
    createdAt: dialog.createdAt,
  };
}

function messageView(message, text) {
  return {
    id: message.id,
    dialogId: message.dialogId,
    senderId: message.senderId,
    text: text ?? "[сообщение не расшифровано]",
    at: message.at,
    status: statusFor(message),
    type: "text",
    undecrypted: text === null,
  };
}

function asApiError(error) {
  if (error instanceof ApiError) return error;
  if (error instanceof CryptoError) {
    return new ApiError(error.code, error.message, error.code === "locked" ? 401 : 422);
  }
  return new ApiError("unknown", error?.message || "Неизвестная ошибка.", 500);
}

async function syncPrekeys() {
  if (!engine.isUnlocked()) return;
  try {
    const status = await http("/prekeys/count");
    if (status.available >= 5) return;
    const count = Math.max(0, Math.min(status.target, status.max) - status.available);
    if (!count) return;
    const prekeys = await engine.generatePrekeys(count);
    if (!prekeys.length) return;
    await http("/prekeys", { method: "POST", body: { prekeys } });
    await engine.commitPrekeys();
  } catch {
    /* top-up is best effort */
  }
}

function lastUsername() {
  return localStorage.getItem("olm.lastId") || "";
}

/* -------------------------------------------------------------------------
   Public API (view-compatible surface)
   ------------------------------------------------------------------------- */

export const api = {
  async login(username, password) {
    disconnectStream();
    authInFlight = true;
    try {
      const data = await http("/login", {
        method: "POST",
        body: { username, password },
      });
      await engine.unlockFromBundle(data.account, password, data.user);
      connectStream();
      syncPrekeys();
      return data.user;
    } catch (error) {
      throw asApiError(error);
    } finally {
      authInFlight = false;
    }
  },

  async register({ username, password }) {
    try {
      const prepared = await engine.prepareRegistration(password);
      const data = await http("/register", {
        method: "POST",
        body: {
          username,
          password,
          device_name: deviceLabel(),
          identity: prepared.identity,
          prekeys: prepared.prekeys,
          encrypted_account: prepared.encrypted_account,
          kdf_salt: prepared.kdf_salt,
          kdf_params: prepared.kdf_params,
        },
      });
      await engine.commitRegistration(data.user, data.account);
      connectStream();
      return {
        user: data.user,
        code: data.code,
        fingerprint: data.fingerprint,
        restoredPrekeys: prepared.prekeys.length,
      };
    } catch (error) {
      throw asApiError(error);
    }
  },

  async recovery({ code, password }) {
    disconnectStream();
    authInFlight = true;
    try {
      const data = await http("/recovery", {
        method: "POST",
        body: { code, password },
      });
      await engine.unlockFromBundle(data.account, password, data.user);
      connectStream();
      syncPrekeys();
      return {
        user: data.user,
        restoredKeys: 1,
        restoredPrekeys: data.restoredPrekeys || 0,
        historyRestored: false,
      };
    } catch (error) {
      throw asApiError(error);
    } finally {
      authInFlight = false;
    }
  },

  async unlock(password) {
    try {
      const local = await engine.unlockLocal(password);
      const data = await http("/me");
      if (local.userId && data.user.id !== local.userId) {
        throw new ApiError("mismatch", "Локальные ключи принадлежат другому аккаунту.", 409);
      }
      connectStream();
      syncPrekeys();
      return data.user;
    } catch (error) {
      const mapped = asApiError(error);
      if (mapped.code === "no_local") {
        const username = lastUsername();
        if (!username) {
          throw new ApiError(
            "no_local",
            "На этом устройстве нет ключей. Войдите по ID и паролю или восстановите аккаунт.",
            409,
          );
        }
        return api.login(username, password);
      }
      if (mapped.status === 401) engine.lock();
      throw mapped;
    }
  },

  async logout() {
    try {
      await http("/logout", { method: "POST" });
    } catch {
      /* local lock must succeed even if the network dropped */
    }
    disconnectStream();
    engine.lock();
    return { ok: true };
  },

  lock() {
    disconnectStream();
    engine.lock();
    return { ok: true };
  },

  async me() {
    const data = await http("/me");
    return data.user;
  },

  async session() {
    return http("/session");
  },

  async usernameAvailable(username) {
    const data = await http(
      `/username-available?username=${encodeURIComponent(username)}`,
    );
    return Boolean(data.available);
  },

  async updateProfile(patch) {
    const data = await http("/profile", {
      method: "POST",
      body: { name: patch.name },
    });
    return data.user;
  },

  async regenerateCode() {
    const data = await http("/code/regenerate", { method: "POST" });
    return data.code;
  },

  async dialogs() {
    const data = await http("/dialogs");
    const result = [];
    for (const dialog of data.dialogs) {
      result.push(await enrichDialog(dialog));
    }
    return result;
  },

  async dialog(id) {
    const data = await http(`/dialogs/${id}`);
    return enrichDialog(data.dialog);
  },

  async messages(dialogId) {
    const data = await http(`/dialogs/${dialogId}/messages?limit=100`);
    const views = [];
    for (const message of data.messages) {
      let text = await engine.readCached(message.id);
      if (text === null && !message.mine) {
        try {
          text = await engine.decryptMessage(message);
        } catch {
          text = null;
        }
      }
      if (text === null && message.mine) {
        text = await engine.readCached(message.id);
      }
      views.push(messageView(message, text));
    }
    return views;
  },

  async send(dialogId, text) {
    let bundle = null;
    if (!(await engine.hasSession(dialogId))) {
      const data = await http(`/dialogs/${dialogId}/bundle`, { method: "POST" });
      bundle = { ...data.bundle, userId: data.bundle?.userId ?? null };
      if (bundle.prekey) {
        const peer = await api.dialog(dialogId);
        bundle.userId = peer.user.id;
      }
    }
    const wire = await engine.encryptText({ dialogId, text, bundle });
    const clientMsgId =
      typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const data = await http(`/dialogs/${dialogId}/messages`, {
      method: "POST",
      body: { client_msg_id: clientMsgId, ...wire },
    });
    const message = data.message;
    await engine.cacheHistory(message.id, message.dialogId, message.senderId, text, message.at);
    return messageView(message, text);
  },

  async ack(dialogId, messageId, status = "read") {
    await http(`/messages/${messageId}/ack`, {
      method: "POST",
      body: { status },
    });
    return { ok: true };
  },

  async markRead(dialogId) {
    return http(`/dialogs/${dialogId}/read`, { method: "POST" });
  },

  async lookup(code) {
    const data = await http(`/lookup/${encodeURIComponent(code)}`);
    return data.user;
  },

  async startDialog(userId) {
    const data = await http("/dialogs/start", {
      method: "POST",
      body: { user_id: userId, include_bundle: true },
    });
    if (data.bundle && data.bundle.prekey) {
      try {
        await engine.ensureSession(data.dialog.id, {
          ...data.bundle,
          userId: data.dialog.user.id,
        });
      } catch {
        /* the first send can retry with a fresh bundle */
      }
    }
    return enrichDialog(data.dialog);
  },

  async acceptKeyChange(dialogId) {
    const current = await api.dialog(dialogId);
    await engine.acceptPeerKey(
      current.user.id,
      current.user.ed25519,
      current.user.fingerprint,
    );
    return api.dialog(dialogId);
  },

  async setVerified(dialogId, value) {
    const current = await api.dialog(dialogId);
    await engine.setPeerVerified(current.user.id, value);
    return api.dialog(dialogId);
  },

  async sessions() {
    const data = await http("/sessions");
    return data.sessions;
  },

  async revokeOtherSessions() {
    await http("/sessions/revoke-all", { method: "POST" });
    return this.sessions();
  },

  async changePassword(oldPassword, newPassword) {
    try {
      const prepared = await engine.preparePasswordChange(oldPassword, newPassword);
      await http("/password/change", {
        method: "POST",
        body: {
          old_password: oldPassword,
          new_password: newPassword,
          ...prepared.payload,
        },
      });
      await engine.applyPasswordChange(prepared.pending);
      return { ok: true };
    } catch (error) {
      throw asApiError(error);
    }
  },

  async deleteAccount() {
    accountDeleting = true;
    try {
      await http("/account", { method: "DELETE" });
      disconnectStream();
      await engine.wipeLocal();
      return { ok: true };
    } finally {
      accountDeleting = false;
    }
  },

  async version() {
    return http("/version");
  },

  async exportBackup() {
    return http("/account/backup");
  },

  async connection() {
    return { online: navigator.onLine };
  },

  on,
  connectStream,
  disconnectStream,
  isUnlocked: engine.isUnlocked,
};
