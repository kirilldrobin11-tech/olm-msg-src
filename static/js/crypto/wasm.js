/* Thin loader for the Vodozemac WebAssembly module. */

let modulePromise = null;

export function loadOlm() {
  if (!modulePromise) {
    modulePromise = import("/static/wasm/olm_wasm.js")
      .then(async (module) => {
        await module.default("/static/wasm/olm_wasm_bg.wasm");
        return module;
      })
      .catch((error) => {
        modulePromise = null;
        throw error;
      });
  }
  return modulePromise;
}
