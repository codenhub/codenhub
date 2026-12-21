import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { slashed } from "./core/paths.ts";
import { checkConfig } from "./core/validate.ts";
import { realPathOf } from "./host.ts";
import { type CheckedConfig, type Config, listedStylesheets } from "./source.ts";

/* A TypeScript config loads through Node.js's type stripping, on by default from Node.js 23.6. */
export const CONFIG_FILES = ["frisket.config.js", "frisket.config.mjs", "frisket.config.ts", "frisket.config.mts"];

/* The config `given` names, as `--config` does, or the first of `CONFIG_FILES`
   in the working directory; `other` ends the message when there is none. It
   exports what the plugins take, and is checked here, so a mistake in it reads
   as one rather than as a call to a missing method. A plugin delivers each
   stylesheet a page imports on its own, so it takes one config: a list, which
   only the command builds, is refused. The config is returned as written, for
   the plugin to check as it checks one passed to it. */
export async function loadConfig(given: string | undefined, cwd: string, other: string): Promise<Config> {
  const { file, label } = configFileOf(given, cwd, other);
  const config = await importConfig(file, label, SHAPE);

  if (Array.isArray(config)) {
    throw new Error(
      `${label} exports a list of configs, which only the frisket command builds, each as its own output; a plugin takes one config, so export one object, ${other}.`,
    );
  }

  checkConfig(config, label, SHAPE, listedStylesheets, true);

  return config as Config;
}

/**
 * `loadConfig` for a plugin that must have its config before it returns, as Vite's: the file is
 * read as `require()` reads it, which a config that awaits at its top level cannot be.
 */
export function loadConfigSync(cwd: string, other: string): Config {
  const { file, label } = configFileOf(undefined, cwd, other);
  let config: unknown;

  try {
    ({ default: config } = createRequire(import.meta.url)(file) as { default?: unknown });
  } catch (error) {
    const reason =
      (error as { code?: string }).code === "ERR_REQUIRE_ASYNC_MODULE"
        ? "it awaits at its top level, so pass its config to the plugin instead"
        : error instanceof Error
          ? error.message
          : String(error);

    throw new Error(`cannot load ${label}: ${reason}`, { cause: error });
  }
  if (typeof config !== "object" || config === null) {
    throw new Error(`${label} exports no default object; ${SHAPE}.`);
  }
  if (Array.isArray(config)) {
    throw new Error(
      `${label} exports a list of configs, which only the frisket command builds, each as its own output; a plugin takes one config, so export one object, ${other}.`,
    );
  }

  checkConfig(config, label, SHAPE, listedStylesheets, true);

  return config as Config;
}

/** One config of the file, checked, with its name for messages. */
export interface ConfigEntry {
  readonly config: CheckedConfig;
  /** The file's name, with the entry's place in it when the file exports a list, as `frisket.config.js, config 2`. */
  readonly label: string;
}

/** What `loadConfigs` read: each config, and the file and its name. */
export interface LoadedConfigs {
  readonly entries: readonly ConfigEntry[];
  /** Whether the file exports a list, though it holds one config. */
  readonly isList: boolean;
  readonly file: string;
  readonly label: string;
}

/**
 * The configs the command builds: the one the file exports, or each of the list it exports, as
 * `loadConfig` finds the file. Each config of a list writes its own stylesheet, so each needs an
 * `output`, and no two write the same file.
 */
export async function loadConfigs(given: string | undefined, cwd: string, other: string): Promise<LoadedConfigs> {
  const { file, label } = configFileOf(given, cwd, other);
  const config = await importConfig(file, label, `${SHAPE}, or a list of them`);

  if (!Array.isArray(config)) {
    return {
      // The command finds a stylesheet to trim in its arguments, and says so when there is none.
      entries: [{ config: checkConfig(config, label, SHAPE, listedStylesheets, true), label }],
      isList: false,
      file,
      label,
    };
  }
  if (config.length === 0) {
    throw new Error(`${label} exports an empty list; ${LIST_SHAPE}, one config for each stylesheet to write.`);
  }

  const entries = config.map((entry: unknown, index) => {
    const entryLabel = `${label}, config ${index + 1}`;

    return { config: checkConfig(entry, entryLabel, LIST_SHAPE, listedStylesheets), label: entryLabel };
  });
  // Each file written, resolved as the system resolves it, with the config and the key that writes it.
  const written = new Map<string, { label: string; key: string; given: string }>();

  for (const [index, { config: entry, label: entryLabel }] of entries.entries()) {
    const output = entry.output?.trim();

    if (output === undefined) {
      throw new Error(
        `${entryLabel} has no output; each config of a list writes its own stylesheet, so name it, as in output: "dist/admin.css".`,
      );
    }
    for (const [key, name] of [
      ["output", output],
      ["report", entry.report?.trim()],
    ] as const) {
      if (name === undefined) {
        continue;
      }

      const resolved = realPathOf(path.resolve(cwd, name));
      const id = process.platform === "win32" ? resolved.toLowerCase() : resolved;
      const earlier = written.get(id);

      // The same config's report and output are refused as the build of one config refuses them.
      if (earlier !== undefined && earlier.label !== entryLabel) {
        const advice =
          earlier.key === "output" && key === "output"
            ? "give each its own output, or list their stylesheets in one config to write them as one"
            : "give each file its own name";

        throw new Error(
          `${earlier.label} and config ${index + 1} both write ${earlier.given}, as ${earlier.key === key ? `their ${key}` : `${earlier.key} and ${key}`}; ${advice}.`,
        );
      }
      written.set(id, { label: entryLabel, key, given: name });
    }
  }

  return { entries, isList: true, file, label };
}

const SHAPE = "export default { stylesheets: [...] }";
const LIST_SHAPE = 'export default [{ stylesheets: [...], output: "..." }, ...]';

async function importConfig(file: string, label: string, shape: string): Promise<object> {
  let config: unknown;

  try {
    ({ default: config } = (await import(pathToFileURL(file).href)) as { default?: unknown });
  } catch (error) {
    throw new Error(`cannot load ${label}: ${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    });
  }

  if (typeof config !== "object" || config === null) {
    throw new Error(`${label} exports no default object; ${shape}.`);
  }

  return config;
}

/** The config file `loadConfig` reads, as an absolute path, and its name for messages. */
export function configFileOf(given: string | undefined, cwd: string, other: string): { file: string; label: string } {
  let file: string;
  let label: string;

  if (given === undefined) {
    const name = CONFIG_FILES.find((candidate) => existsSync(path.join(cwd, candidate)));

    if (name === undefined) {
      throw new Error(
        `no ${CONFIG_FILES.slice(0, -1).join(", ")}, or ${CONFIG_FILES.at(-1)} in ${slashed(cwd, path.sep)}; write one that lists the stylesheets, ${other}.`,
      );
    }
    file = path.join(cwd, name);
    label = name;
  } else {
    file = path.resolve(cwd, given);
    label = `--config ${given}`;
    if (!existsSync(file)) {
      throw new Error(`${label} names no file in ${slashed(cwd, path.sep)}.`);
    }
  }

  return { file, label };
}
