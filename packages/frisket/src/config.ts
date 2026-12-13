import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { checkConfig } from "./claims.ts";
import { type CheckedConfig, listedStylesheets } from "./source.ts";

/* A TypeScript config loads through Node.js's type stripping, on by default from Node.js 23.6. */
export const CONFIG_FILES = ["frisket.config.js", "frisket.config.mjs", "frisket.config.ts", "frisket.config.mts"];

/* The config `given` names, as `--config` does, or the first of `CONFIG_FILES`
   in the working directory; `other` ends the message when there is none. It
   exports what the plugins take, and is checked here, so a mistake in it reads
   as one rather than as a call to a missing method. */
export async function loadConfig(given: string | undefined, cwd: string, other: string): Promise<CheckedConfig> {
  const { file, label } = configFileOf(given, cwd, other);
  let config: unknown;

  try {
    ({ default: config } = (await import(pathToFileURL(file).href)) as { default?: unknown });
  } catch (error) {
    throw new Error(`cannot load ${label}: ${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    });
  }

  if (typeof config !== "object" || config === null) {
    throw new Error(`${label} exports no default object; export default { sources: [...] }.`);
  }

  return checkConfig(config, label, "export default { sources: [...] }", listedStylesheets);
}

/** The config file `loadConfig` reads, as an absolute path, and its name for messages. */
export function configFileOf(given: string | undefined, cwd: string, other: string): { file: string; label: string } {
  let file: string;
  let label: string;

  if (given === undefined) {
    const name = CONFIG_FILES.find((candidate) => existsSync(path.join(cwd, candidate)));

    if (name === undefined) {
      throw new Error(
        `no ${CONFIG_FILES.slice(0, -1).join(", ")}, or ${CONFIG_FILES.at(-1)} in ${cwd}; write one that lists the sources, ${other}.`,
      );
    }
    file = path.join(cwd, name);
    label = name;
  } else {
    file = path.resolve(cwd, given);
    label = `--config ${given}`;
    if (!existsSync(file)) {
      throw new Error(`${label} names no file in ${cwd}.`);
    }
  }

  return { file, label };
}
