import { CORE_BASE64 } from "./core-base64";
import { bytesFromBase64, createWasmArgon2id } from "./engine";

/** Argon2id on the WebAssembly core compiled from the bytes this module carries. */
export const embeddedArgon2id = /* @__PURE__ */ createWasmArgon2id(async () => {
  const { instance } = await WebAssembly.instantiate(bytesFromBase64(CORE_BASE64), {});
  return instance;
});
