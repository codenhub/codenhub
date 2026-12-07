import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { readOptions } from "../options";
import type { StoreDriver } from "../types";
import { settleAll } from "./settle";

/** What {@link fileSystemDriver} takes. */
export interface FileSystemDriverOptions {
  /**
   * The directory that holds one file per key. It is created on the first write. Give each driver a
   * directory of its own: `clear()` with no prefix removes every value file in it.
   */
  readonly directory: string;
}

const OPTIONS = ["directory"];
const EXTENSION = ".json";
/** The longest file name the common file systems accept, in bytes. */
const MAX_NAME_BYTES = 255;
/** Names Windows reserves for devices, with any extension. */
const RESERVED_NAME = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/;
const SAFE_CHARACTER = /[a-z0-9_-]/;
const HEX_BYTE = /^[0-9a-f]{2}$/;
const encoder = new TextEncoder();
/** Tries of a rename on Windows after the first, waiting 1, 2, 4 ... 128 ms between them: under a second in all. */
const RENAME_ATTEMPTS = 12;

/**
 * Creates a driver that keeps each key in its own JSON file in a directory, on Node.js and other
 * runtimes with `node:fs`.
 *
 * @remarks
 * A write goes to a temporary file, is flushed to disk, and is renamed over the key's file, so a crash
 * leaves the old value or the new one, never part of either. File names encode the key so that keys
 * differing only in case, or holding characters a file system refuses, get files of their own; a key
 * whose encoded name, with its `.json` extension, is longer than 255 bytes is refused: a read rejects
 * with `store.read_failed` and a write with `store.write_failed`. That keeps keys of plain lowercase
 * ASCII, prefix included, to 250 characters, and other keys shorter. Calls on one key
 * through one driver object run in order, but nothing coordinates two driver objects or two processes
 * on one directory: the last write wins.
 *
 * @example
 * ```ts
 * import { createStore } from "@codenhub/store";
 * import { fileSystemDriver } from "@codenhub/store/node";
 *
 * const jobs = createStore<{ state: string }>({ driver: fileSystemDriver({ directory: "./data/jobs" }) });
 * ```
 *
 * @param options - The directory.
 * @returns The driver.
 * @throws TypeError when an option is unknown or the directory is not a non-empty string.
 */
export function fileSystemDriver(options: FileSystemDriverOptions): StoreDriver {
  const directory = readOptions(options, OPTIONS, "fileSystemDriver").directory;
  if (typeof directory !== "string" || directory === "") {
    throw new TypeError("fileSystemDriver: options.directory must be a non-empty string.");
  }
  const pathOf = (key: string): string => join(directory, fileName(key));

  const list = async (prefix: string): Promise<string[]> => {
    let names: string[];
    try {
      names = await readdir(directory);
    } catch (error) {
      if (isMissing(error)) {
        return [];
      }
      throw error;
    }
    const keys: string[] = [];
    for (const name of names) {
      const key = keyOf(name);
      if (key !== undefined && key.startsWith(prefix)) {
        keys.push(key);
      }
    }
    return keys;
  };

  return {
    get: async (key) => {
      try {
        return await readFile(pathOf(key), "utf8");
      } catch (error) {
        if (isMissing(error)) {
          return undefined;
        }
        throw error;
      }
    },
    set: async (key, value) => {
      const target = pathOf(key);
      // Named apart from value files, so a listing never sees it, and short, so any key's name fits.
      const temporary = join(directory, `.${randomUUID()}.tmp`);
      await mkdir(directory, { recursive: true });
      try {
        await writeFile(temporary, value, { encoding: "utf8", flag: "wx", flush: true });
        await replace(temporary, target);
      } finally {
        await rm(temporary, { force: true });
      }
    },
    delete: async (key) => {
      await rm(pathOf(key), { force: true });
    },
    keys: list,
    clear: async (prefix) => {
      await settleAll((await list(prefix)).map(async (key) => rm(pathOf(key), { force: true })));
    },
  };
}

/**
 * Renames `from` over `to`. On Windows a rename fails with `EPERM`, `EACCES` or `EBUSY` while another
 * rename or a reader holds the target, as when two driver objects or processes write one key at once,
 * so it is tried again for about a second before the failure counts.
 */
async function replace(from: string, to: string, attempt = 0): Promise<void> {
  try {
    await rename(from, to);
  } catch (error) {
    if (process.platform !== "win32" || attempt >= RENAME_ATTEMPTS || !isBusy(error)) {
      throw error;
    }
    await delay(2 ** Math.min(attempt, 7));
    await replace(from, to, attempt + 1);
  }
}

function isBusy(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === "EPERM" || code === "EACCES" || code === "EBUSY";
}

function isMissing(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === "ENOENT";
}

/**
 * Encodes a key as a file name that every common file system stores as written: lowercase letters,
 * digits, `_` and `-` stay; an uppercase letter becomes `^` and the lowercase letter, so case-insensitive
 * file systems keep `A` and `a` apart; every other character becomes `%` and the hex of each UTF-8 byte.
 *
 * @throws RangeError when the name is longer than file systems accept.
 */
export function fileName(key: string): string {
  let name = "";
  for (const character of key) {
    if (SAFE_CHARACTER.test(character)) {
      name += character;
    } else if (character >= "A" && character <= "Z") {
      name += `^${character.toLowerCase()}`;
    } else {
      for (const byte of encoder.encode(character)) {
        name += `%${byte.toString(16).padStart(2, "0")}`;
      }
    }
  }
  if (RESERVED_NAME.test(name)) {
    // `con.json` is a device on Windows, so the first letter is escaped like any other character.
    name = `%${name.charCodeAt(0).toString(16)}${name.slice(1)}`;
  }
  name += EXTENSION;
  if (name.length > MAX_NAME_BYTES) {
    throw new RangeError(`fileSystemDriver: the key's file name is longer than ${MAX_NAME_BYTES} bytes.`);
  }
  return name;
}

/** Decodes a file name {@link fileName} writes back to its key, or `undefined` for any other file. */
export function keyOf(name: string): string | undefined {
  if (!name.endsWith(EXTENSION)) {
    return undefined;
  }
  const encoded = name.slice(0, -EXTENSION.length);
  if (encoded.length === 0) {
    // No key is empty, so a bare `.json` is not a value file.
    return undefined;
  }
  const bytes: number[] = [];
  for (let index = 0; index < encoded.length; index++) {
    const character = encoded[index] as string;
    if (character === "%") {
      const hex = encoded.slice(index + 1, index + 3);
      if (!HEX_BYTE.test(hex)) {
        return undefined;
      }
      bytes.push(Number.parseInt(hex, 16));
      index += 2;
    } else if (character === "^") {
      const next = encoded[index + 1];
      if (next === undefined || next < "a" || next > "z") {
        return undefined;
      }
      bytes.push(next.toUpperCase().charCodeAt(0));
      index += 1;
    } else if (SAFE_CHARACTER.test(character)) {
      bytes.push(character.charCodeAt(0));
    } else {
      return undefined;
    }
  }
  try {
    const key = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(new Uint8Array(bytes));
    // Only the one name this driver writes for a key counts, so a stray `%61.json` is not listed as `a`.
    return fileName(key) === name ? key : undefined;
  } catch {
    return undefined;
  }
}
