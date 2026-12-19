/* Argon2id key derivation using the vendored hash-wasm build.

The password never leaves this module: it is encoded as UTF-8 and passed
straight to the WebAssembly implementation.
*/

import { encoder, fromBase64, randomBytes, toBase64 } from "./bytes.js";

export const KDF_PARAMS = Object.freeze({
  memory: 65536,
  iterations: 3,
  parallelism: 1,
});

const MAX_WAIT_MS = 5000;

function hashwasmReady() {
  return Boolean(window.hashwasm && typeof window.hashwasm.argon2id === "function");
}

function waitForHashwasm() {
  if (hashwasmReady()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = [...document.scripts].find((el) =>
      /hash-wasm-argon2\.js(\?|$)/.test(el.src || ""),
    );
    const finish = (ok) => {
      clearTimeout(timer);
      if (script) {
        script.removeEventListener("load", onLoad);
        script.removeEventListener("error", onError);
      }
      if (ok && hashwasmReady()) resolve();
      else reject(new Error("Модуль Argon2id не загрузился."));
    };
    const onLoad = () => finish(true);
    const onError = () => finish(false);
    const timer = setTimeout(() => finish(true), MAX_WAIT_MS);
    if (script) {
      script.addEventListener("load", onLoad);
      script.addEventListener("error", onError);
    }
    if (hashwasmReady()) finish(true);
  });
}

async function argon2id() {
  await waitForHashwasm();
  return window.hashwasm.argon2id;
}

export function newSalt() {
  return toBase64(randomBytes(16));
}

export async function deriveKek(password, saltBase64, params = KDF_PARAMS) {
  const argon2idFn = await argon2id();
  const result = await argon2idFn({
    password: encoder.encode(password),
    salt: fromBase64(saltBase64),
    parallelism: Number(params.parallelism) || 1,
    iterations: Number(params.iterations) || 3,
    memorySize: Number(params.memory) || 65536,
    hashLength: 32,
    outputType: "binary",
  });
  return new Uint8Array(result);
}
