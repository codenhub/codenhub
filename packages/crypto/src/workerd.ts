// The entry for Cloudflare Workers, which compiles no WebAssembly from bytes: the core arrives as a module
// the Worker's bundler loads from `argon2.wasm`. Its declarations are the default entry's (`index.ts`).

import core from "./argon2.wasm";
import { createWasmArgon2id } from "./engine";
import { createHasher } from "./hasher";
import type { PasswordHasher, PasswordHasherOptions } from "./types";

export type * from "./index";

const argon2id = /* @__PURE__ */ createWasmArgon2id(() => WebAssembly.instantiate(core, {}));

/** Creates an Argon2id password hasher; `index.ts` documents it. */
export function createPasswordHasher(options?: PasswordHasherOptions): PasswordHasher {
  return createHasher(argon2id, options);
}
