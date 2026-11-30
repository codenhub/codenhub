// The entry for runtimes that answer to the `node` condition: Node.js, Bun and Deno. It uses `node:crypto`'s
// Argon2id where the runtime has one that computes it correctly, and the embedded WebAssembly otherwise.
// Its declarations are the default entry's (`index.ts`), which documents every export.

import { embeddedArgon2id } from "./embedded";
import { createHasher } from "./hasher";
import { createNativeOrFallback } from "./native";
import type { PasswordHasher, PasswordHasherOptions } from "./types";

export type * from "./index";

const argon2id = /* @__PURE__ */ createNativeOrFallback(embeddedArgon2id);

/** Creates an Argon2id password hasher; `index.ts` documents it. */
export function createPasswordHasher(options?: PasswordHasherOptions): PasswordHasher {
  return createHasher(argon2id, options);
}
