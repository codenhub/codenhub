import path from "node:path";
import { fileURLToPath } from "node:url";

import type { Preset } from "frisket";

/** What every route of `frisket` asks of a preset once it compiles it: the words it claims, their CSS, and a composed class's rules. */
export interface Asked {
  isClass(word: string): boolean;
  css(found: ReadonlySet<string>, entry?: string): Promise<string>;
  compose(name: string): Promise<string | undefined>;
}

/* `frisket` compiles a preset to what its routes read and exports no way to
   run one alone, so the tests read the compiler from the workspace's frisket,
   which this package builds against until 0.8.0 is released. */
const { presetSource } = (await import(
  path.resolve(path.dirname(fileURLToPath(import.meta.resolve("frisket"))), "../src/core/preset.ts")
)) as { presetSource(preset: Preset): Asked };

/** `preset` as `frisket build` and its plugins ask it. */
export function asked(preset: Preset): Asked {
  return presetSource(preset);
}
