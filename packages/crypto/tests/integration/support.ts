import { existsSync } from "node:fs";

import type { CryptoResult } from "../../src/index";
import type { CryptoModule } from "../scenarios";

export const packageRoot = new URL("../../", import.meta.url);
export const dist = new URL("dist/", packageRoot);

/** Imports one built entry, after checking the build exists. */
export async function importEntry(entry: "index" | "node"): Promise<CryptoModule> {
  const url = new URL(`${entry}.js`, dist);
  if (!existsSync(url)) {
    throw new Error("run `pnpm build crypto` first: this test reads dist/");
  }
  return (await import(/* @vite-ignore */ url.href)) as CryptoModule;
}

/** The value of a successful result; throws with the issues of a failed one. */
export function unwrap<T>(result: CryptoResult<T>): T {
  if (!result.ok) {
    throw new Error(`expected success, received ${JSON.stringify(result.error)}`);
  }
  return result.value;
}
