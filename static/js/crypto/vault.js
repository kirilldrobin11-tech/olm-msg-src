/* IndexedDB vault for encrypted account state, sessions and message cache.

Only ciphertext and public key material are written to disk. The AES-GCM
key is derived from the password with Argon2id and lives in memory only.
*/

import { fromBase64, toBase64 } from "./bytes.js";

const DB_NAME = "olm-msg-vault";
const DB_VERSION = 1;

let dbPromise = null;

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains("account")) {
          database.createObjectStore("account", { keyPath: "id" });
        }
        if (!database.objectStoreNames.contains("sessions")) {
          database.createObjectStore("sessions", { keyPath: "dialogId" });
        }
        if (!database.objectStoreNames.contains("pins")) {
          database.createObjectStore("pins", { keyPath: "peerUserId" });
        }
        if (!database.objectStoreNames.contains("history")) {
          const store = database.createObjectStore("history", { keyPath: "messageId" });
          store.createIndex("dialogId", "dialogId", { unique: false });
        }
        if (!database.objectStoreNames.contains("meta")) {
          database.createObjectStore("meta", { keyPath: "key" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  return dbPromise;
}

function run(storeName, mode, operation) {
  return openDb().then(
    (database) =>
      new Promise((resolve, reject) => {
        const transaction = database.transaction(storeName, mode);
        const store = transaction.objectStore(storeName);
        let result;
        try {
          result = operation(store);
        } catch (error) {
          reject(error);
          return;
        }
        transaction.oncomplete = () => resolve(result);
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error);
      }),
  );
}

export function get(storeName, key) {
  return openDb().then((database) =>
    new Promise((resolve, reject) => {
      const transaction = database.transaction(storeName, "readonly");
      const request = transaction.objectStore(storeName).get(key);
      request.onsuccess = () => resolve(request.result ?? null);
      request.onerror = () => reject(request.error);
    }),
  );
}

export function getAll(storeName) {
  return openDb().then((database) =>
    new Promise((resolve, reject) => {
      const transaction = database.transaction(storeName, "readonly");
      const request = transaction.objectStore(storeName).getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    }),
  );
}

export function put(storeName, value) {
  return run(storeName, "readwrite", (store) => store.put(value));
}

export function remove(storeName, key) {
  return run(storeName, "readwrite", (store) => store.delete(key));
}

export function clear(storeName) {
  return run(storeName, "readwrite", (store) => store.clear());
}

export async function destroy() {
  if (dbPromise) {
    const database = await dbPromise.catch(() => null);
    database?.close();
    dbPromise = null;
  }
  await new Promise((resolve) => {
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
    request.onblocked = () => resolve();
  });
}

export async function importAesKey(rawBytes) {
  return crypto.subtle.importKey(
    "raw",
    rawBytes,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function encryptValue(key, value, aad = "") {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(JSON.stringify(value));
  const ciphertext = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv,
      additionalData: new TextEncoder().encode(aad),
    },
    key,
    plaintext,
  );
  return {
    iv: toBase64(iv),
    ct: toBase64(new Uint8Array(ciphertext)),
  };
}

export async function decryptValue(key, envelope, aad = "") {
  if (!envelope || !envelope.iv || !envelope.ct) {
    throw new Error("Повреждённая запись хранилища.");
  }
  const plaintext = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: fromBase64(envelope.iv),
      additionalData: new TextEncoder().encode(aad),
    },
    key,
    fromBase64(envelope.ct),
  );
  return JSON.parse(new TextDecoder().decode(plaintext));
}
