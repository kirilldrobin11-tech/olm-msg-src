/* Olm account and session engine.

Private keys live in this module's memory only. The encrypted pickles are
persisted in IndexedDB through the vault; the AES-GCM key is derived from
the account password with Argon2id.
*/

import { toBase64 } from "./bytes.js";
import { KDF_PARAMS, deriveKek, newSalt } from "./kdf.js";
import * as vault from "./vault.js";
import { loadOlm } from "./wasm.js";

const ACCOUNT_ID = "account";
const ACCOUNT_AAD = "olm-account";
const MAX_TEXT = 4000;

export class CryptoError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "CryptoError";
    this.code = code;
  }
}

const state = {
  account: null,
  kek: null,
  kekBytes: null,
  salt: null,
  params: null,
  userId: null,
  username: null,
  deviceId: null,
  sessions: new Map(),
  pending: null,
};

const locks = new Map();

function withLock(key, task) {
  const previous = locks.get(key) || Promise.resolve();
  const next = previous.then(task, task);
  locks.set(
    key,
    next.catch(() => {}),
  );
  return next;
}

export function isUnlocked() {
  return Boolean(state.account && state.kek);
}

export function lock() {
  state.account = null;
  state.kek = null;
  state.kekBytes = null;
  state.salt = null;
  state.params = null;
  state.sessions.clear();
  state.pending = null;
}

function pickleKey() {
  return toBase64(state.kekBytes);
}

async function saveAccount() {
  if (!state.account) return;
  const pickle = state.account.pickle(pickleKey());
  const blob = await vault.encryptValue(state.kek, pickle, ACCOUNT_AAD);
  await vault.put("account", {
    id: ACCOUNT_ID,
    userId: state.userId,
    username: state.username,
    deviceId: state.deviceId,
    salt: state.salt,
    params: state.params,
    blob,
    updatedAt: Date.now(),
  });
}

async function resetForAccount(userId) {
  const record = await vault.get("account", ACCOUNT_ID);
  if (record && record.userId === userId) return;
  await vault.clear("sessions");
  await vault.clear("history");
  await vault.clear("pins");
}

function adoptAccount(account, kekBytes, kek, salt, params, identity) {
  state.account = account;
  state.kekBytes = kekBytes;
  state.kek = kek;
  state.salt = salt;
  state.params = params;
  state.userId = identity.userId;
  state.username = identity.username;
  state.deviceId = identity.deviceId;
  state.sessions.clear();
}

/* -------------------------------------------------------------------------
   Registration and unlock
   ------------------------------------------------------------------------- */

export async function prepareRegistration(password) {
  const olm = await loadOlm();
  const account = new olm.OlmAccount();
  account.generate_one_time_keys(20);
  const prekeys = JSON.parse(account.one_time_keys());
  account.mark_keys_as_published();

  const identity = JSON.parse(account.identity_keys());
  const salt = newSalt();
  const params = { ...KDF_PARAMS };
  const kekBytes = await deriveKek(password, salt, params);
  const kek = await vault.importAesKey(kekBytes);
  const pickle = account.pickle(toBase64(kekBytes));
  const blob = await vault.encryptValue(kek, pickle, ACCOUNT_AAD);

  state.pending = { account, kek, kekBytes, salt, params };
  return {
    identity,
    prekeys,
    encrypted_account: JSON.stringify(blob),
    kdf_salt: salt,
    kdf_params: params,
  };
}

export async function commitRegistration(user, accountBundle) {
  if (!state.pending) {
    throw new CryptoError("no_pending", "Регистрация не завершена.");
  }
  const { account, kek, kekBytes, salt, params } = state.pending;
  await resetForAccount(user.id);
  adoptAccount(account, kekBytes, kek, salt, params, {
    userId: user.id,
    username: user.username,
    deviceId: accountBundle?.deviceId || null,
  });
  state.pending = null;
  await saveAccount();
  return user;
}

export async function unlockFromBundle(accountBundle, password, user) {
  if (!accountBundle || !accountBundle.encryptedAccount) {
    throw new CryptoError("no_backup", "Сервер не вернул резервную копию ключей.");
  }
  const salt = accountBundle.kdfSalt;
  const params = accountBundle.kdfParams || { ...KDF_PARAMS };
  let kekBytes;
  let kek;
  let pickle;
  try {
    kekBytes = await deriveKek(password, salt, params);
    kek = await vault.importAesKey(kekBytes);
    const envelope = JSON.parse(accountBundle.encryptedAccount);
    pickle = await vault.decryptValue(kek, envelope, ACCOUNT_AAD);
  } catch {
    throw new CryptoError("bad_password", "Неверный пароль или повреждённая резервная копия.");
  }

  const olm = await loadOlm();
  let account;
  try {
    account = olm.OlmAccount.from_pickle(pickle, toBase64(kekBytes));
  } catch {
    throw new CryptoError("bad_pickle", "Не удалось прочитать резервную копию ключей.");
  }

  adoptAccount(account, kekBytes, kek, salt, params, {
    userId: user.id,
    username: user.username,
    deviceId: accountBundle.deviceId || null,
  });
  await resetForAccount(user.id);
  await saveAccount();
  return user;
}

export async function unlockLocal(password) {
  const record = await vault.get("account", ACCOUNT_ID);
  if (!record) throw new CryptoError("no_local", "На этом устройстве нет сохранённого аккаунта.");
  let kekBytes;
  let kek;
  let pickle;
  try {
    kekBytes = await deriveKek(password, record.salt, record.params);
    kek = await vault.importAesKey(kekBytes);
    pickle = await vault.decryptValue(kek, record.blob, ACCOUNT_AAD);
  } catch {
    throw new CryptoError("bad_password", "Неверный пароль.");
  }
  const olm = await loadOlm();
  let account;
  try {
    account = olm.OlmAccount.from_pickle(pickle, toBase64(kekBytes));
  } catch {
    throw new CryptoError("bad_pickle", "Ключи повреждены. Войдите с резервной копией.");
  }
  adoptAccount(account, kekBytes, kek, record.salt, record.params, {
    userId: record.userId,
    username: record.username,
    deviceId: record.deviceId,
  });
  return { userId: record.userId, username: record.username };
}

/* -------------------------------------------------------------------------
   Sessions and messages
   ------------------------------------------------------------------------- */

async function sessionFor(dialogId) {
  const key = Number(dialogId);
  if (state.sessions.has(key)) return state.sessions.get(key);
  const record = await vault.get("sessions", key);
  if (!record) return null;
  try {
    const pickle = await vault.decryptValue(state.kek, record.blob, `session:${key}`);
    const olm = await loadOlm();
    const session = olm.OlmSession.from_pickle(pickle, pickleKey());
    state.sessions.set(key, session);
    return session;
  } catch {
    return null;
  }
}

async function persistSession(dialogId, session, peer = {}) {
  if (!state.kek) return;
  const key = Number(dialogId);
  const pickle = session.pickle(pickleKey());
  const blob = await vault.encryptValue(state.kek, pickle, `session:${key}`);
  await vault.put("sessions", {
    dialogId: key,
    peerUserId: peer.peerUserId ?? null,
    peerEd25519: peer.peerEd25519 ?? null,
    blob,
    updatedAt: Date.now(),
  });
}

async function createOutbound(dialogId, bundle) {
  if (!bundle || !bundle.identity || !bundle.prekey) {
    throw new CryptoError("no_prekeys", "Нет доступного one-time key собеседника.");
  }
  const session = state.account.create_outbound_session(
    bundle.identity.curve25519,
    bundle.prekey.key,
  );
  state.sessions.set(Number(dialogId), session);
  await persistSession(dialogId, session, {
    peerUserId: bundle.userId ?? null,
    peerEd25519: bundle.identity.ed25519,
  });
  return session;
}

export async function ensureSession(dialogId, bundle = null) {
  const session = await sessionFor(dialogId);
  if (session) return session;
  return createOutbound(dialogId, bundle);
}

export async function hasSession(dialogId) {
  return Boolean(await sessionFor(dialogId));
}

export async function encryptText({ dialogId, text, bundle = null }) {
  if (!isUnlocked()) throw new CryptoError("locked", "Приложение заблокировано.");
  const body = String(text || "");
  if (!body.trim()) throw new CryptoError("empty", "Сообщение не может быть пустым.");
  if (body.length > MAX_TEXT) {
    throw new CryptoError("too_long", `Максимум ${MAX_TEXT} символов.`);
  }

  return withLock(`session:${Number(dialogId)}`, async () => {
    const session = await ensureSession(dialogId, bundle);
    const envelope = JSON.stringify({ t: "text", b: body, ts: Date.now() });
    const wire = JSON.parse(session.encrypt(envelope));
    await persistSession(dialogId, session, {
      peerEd25519: bundle?.identity?.ed25519,
      peerUserId: bundle?.userId,
    });
    return { type: wire.type, ciphertext: wire.body };
  });
}

function parseEnvelope(plaintext) {
  try {
    const parsed = JSON.parse(plaintext);
    if (parsed && parsed.t === "text" && typeof parsed.b === "string") {
      return parsed.b;
    }
  } catch {
    /* fall through */
  }
  return plaintext;
}

async function createInbound(dialogId, message) {
  const result = state.account.create_inbound_session(
    message.senderCurve25519,
    message.type,
    message.ciphertext,
  );
  const plaintext = result.plaintext();
  const session = result.take_session();
  state.sessions.set(Number(dialogId), session);
  await saveAccount();
  await persistSession(dialogId, session, {
    peerEd25519: message.senderEd25519,
    peerUserId: message.senderId,
  });
  return parseEnvelope(plaintext);
}

async function decryptUnlocked(message) {
  return withLock(`session:${Number(message.dialogId)}`, async () => {
    const cached = await readCached(message.id);
    if (cached !== null) return cached;

    const session = await sessionFor(message.dialogId);
    if (session) {
      try {
        const plaintext = session.decrypt(message.type, message.ciphertext);
        return parseEnvelope(plaintext);
      } catch (error) {
        if (message.type !== 0) throw error;
      }
    }

    if (message.type === 0) {
      return createInbound(message.dialogId, message);
    }

    throw new CryptoError(
      "no_session",
      "Нет сессии для этого сообщения. Ключи могли быть созданы на другом устройстве.",
    );
  });
}

export async function decryptMessage(message) {
  if (!isUnlocked()) throw new CryptoError("locked", "Приложение заблокировано.");
  if (message.mine) {
    const cached = await readCached(message.id);
    return cached;
  }
  try {
    const text = await decryptUnlocked(message);
    if (text !== null) await cacheHistory(message.id, message.dialogId, message.senderId, text, message.at);
    return text;
  } catch (error) {
    if (error instanceof CryptoError) throw error;
    throw new CryptoError("decrypt_failed", "Не удалось расшифровать сообщение.");
  }
}

/* -------------------------------------------------------------------------
   Local history cache (encrypted with the same KEK)
   ------------------------------------------------------------------------- */

export async function cacheHistory(messageId, dialogId, senderId, text, at) {
  if (!state.kek) return;
  const blob = await vault.encryptValue(
    state.kek,
    { text, dialogId: Number(dialogId), senderId, at },
    `history:${messageId}`,
  );
  await vault.put("history", {
    messageId: Number(messageId),
    dialogId: Number(dialogId),
    blob,
  });
}

export async function readCached(messageId) {
  if (!state.kek) return null;
  const record = await vault.get("history", Number(messageId));
  if (!record) return null;
  try {
    const value = await vault.decryptValue(state.kek, record.blob, `history:${messageId}`);
    return value.text;
  } catch {
    return null;
  }
}

/* -------------------------------------------------------------------------
   Fingerprint pinning
   ------------------------------------------------------------------------- */

export async function pinFor(peerUserId) {
  return vault.get("pins", Number(peerUserId));
}

export async function inspectPeer(peerUserId, ed25519, fingerprint) {
  const key = Number(peerUserId);
  const existing = await vault.get("pins", key);
  if (!existing) {
    await vault.put("pins", {
      peerUserId: key,
      ed25519,
      fingerprint,
      verified: false,
      firstSeen: Date.now(),
      lastSeen: Date.now(),
    });
    return { keyChanged: false, verified: false, previousFingerprint: null };
  }
  const changed = Boolean(ed25519) && existing.ed25519 !== ed25519;
  if (!changed) {
    existing.lastSeen = Date.now();
    await vault.put("pins", existing);
  }
  return {
    keyChanged: changed,
    verified: Boolean(existing.verified) && !changed,
    previousFingerprint: changed ? existing.fingerprint : null,
  };
}

export async function acceptPeerKey(peerUserId, ed25519, fingerprint) {
  const key = Number(peerUserId);
  const existing = (await vault.get("pins", key)) || { peerUserId: key, firstSeen: Date.now() };
  await vault.put("pins", {
    ...existing,
    ed25519,
    fingerprint,
    verified: true,
    lastSeen: Date.now(),
    acceptedAt: Date.now(),
  });
}

export async function setPeerVerified(peerUserId, value) {
  const key = Number(peerUserId);
  const existing = await vault.get("pins", key);
  if (!existing) return false;
  existing.verified = Boolean(value);
  await vault.put("pins", existing);
  return true;
}

/* -------------------------------------------------------------------------
   Prekeys
   ------------------------------------------------------------------------- */

export async function generatePrekeys(count = 10) {
  if (!isUnlocked()) throw new CryptoError("locked", "Приложение заблокировано.");
  const keys = JSON.parse(state.account.generate_one_time_keys(count));
  return keys;
}

export async function commitPrekeys() {
  if (!isUnlocked()) return;
  state.account.mark_keys_as_published();
  await saveAccount();
}

/* -------------------------------------------------------------------------
   Password change
   ------------------------------------------------------------------------- */

export async function preparePasswordChange(oldPassword, newPassword) {
  if (!isUnlocked()) throw new CryptoError("locked", "Приложение заблокировано.");
  const record = await vault.get("account", ACCOUNT_ID);
  if (!record) throw new CryptoError("no_local", "Локальная резервная копия не найдена.");

  let oldBytes;
  try {
    oldBytes = await deriveKek(oldPassword, record.salt, record.params);
    const oldKek = await vault.importAesKey(oldBytes);
    await vault.decryptValue(oldKek, record.blob, ACCOUNT_AAD);
  } catch {
    throw new CryptoError("bad_password", "Текущий пароль неверен.");
  }

  const salt = newSalt();
  const params = { ...KDF_PARAMS };
  const newBytes = await deriveKek(newPassword, salt, params);
  const newKek = await vault.importAesKey(newBytes);
  const pickle = state.account.pickle(toBase64(newBytes));
  const blob = await vault.encryptValue(newKek, pickle, ACCOUNT_AAD);

  return {
    payload: {
      encrypted_account: JSON.stringify(blob),
      kdf_salt: salt,
      kdf_params: params,
    },
    pending: { oldBytes, newBytes, newKek, salt, params, blob },
  };
}

export async function applyPasswordChange(pending) {
  const { oldBytes, newBytes, newKek, salt, params, blob } = pending;
  const olm = await loadOlm();
  const oldPickleKey = toBase64(oldBytes);

  const sessions = await vault.getAll("sessions");
  for (const record of sessions) {
    try {
      const pickle = await vault.decryptValue(state.kek, record.blob, `session:${record.dialogId}`);
      let session = state.sessions.get(record.dialogId);
      if (!session) session = olm.OlmSession.from_pickle(pickle, oldPickleKey);
      const nextPickle = session.pickle(toBase64(newBytes));
      record.blob = await vault.encryptValue(newKek, nextPickle, `session:${record.dialogId}`);
      await vault.put("sessions", record);
    } catch {
      /* leave unreadable session behind */
    }
  }

  const history = await vault.getAll("history");
  for (const record of history) {
    try {
      const value = await vault.decryptValue(state.kek, record.blob, `history:${record.messageId}`);
      record.blob = await vault.encryptValue(newKek, value, `history:${record.messageId}`);
      await vault.put("history", record);
    } catch {
      /* skip */
    }
  }

  state.kek = newKek;
  state.kekBytes = newBytes;
  state.salt = salt;
  state.params = params;
  const accountRecord = (await vault.get("account", ACCOUNT_ID)) || { id: ACCOUNT_ID };
  await vault.put("account", {
    ...accountRecord,
    userId: state.userId,
    username: state.username,
    deviceId: state.deviceId,
    salt,
    params,
    blob,
    updatedAt: Date.now(),
  });
  await saveAccount();
}

export async function wipeLocal() {
  lock();
  await vault.destroy();
}
