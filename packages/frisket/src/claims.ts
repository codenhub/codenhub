import { findClasses } from "./classes.ts";
import { readByLanguage } from "./readers.ts";
import type { Config, Source } from "./source.ts";
import { type Found, parse, serialize, trimFound, unescapeIdent } from "./tree.ts";

/** What every stylesheet the command writes starts with. */
export const HEAD = "/*! frisket */";
/** How much of a file is read to tell whether this package wrote it. */
export const HEAD_BYTES = 1024;
/** A file the command wrote, which names every class an earlier build kept. */
export const OWN_HEAD = /^\s*\/\*! frisket[\s*]/;

/**
 * What a project file shows: the classes sources claimed in it, and the elements, ids, and
 * attributes it names, each marked with its role, as `<table`, `#main`, and `[data-state`.
 */
export interface Shown {
  readonly classes: ReadonlySet<string>;
  readonly names: ReadonlySet<string>;
}

export const NOTHING: Shown = { classes: new Set(), names: new Set() };
/** The lowest Node.js line the command and the plugins run on, as `engines.node` states it. */
export const MIN_NODE_MAJOR = 24;

/* Which sources claim each word a project's files hold, asked of every source
   once. A word no source claims is read again by its parts, which
   `findClasses` does, and a word two sources claim goes to both. */
export class Claims {
  readonly sources: readonly Source[];
  readonly #claims = new Map<string, Source[]>();
  /** The words any source claims, as `findClasses` asks. */
  readonly known = { has: (word: string) => this.claimants(word).length > 0 };

  constructor(sources: readonly Source[]) {
    this.sources = sources;
  }

  /** Forgets which sources claim which words, after a source's classes changed. */
  forget(): void {
    this.#claims.clear();
  }

  /** The sources that claim `word`. */
  claimants(word: string): Source[] {
    let claimed = this.#claims.get(word);

    if (claimed === undefined) {
      claimed = this.sources.filter((source) => ask(source, () => source.isClass(word)));
      this.#claims.set(word, claimed);
    }

    return claimed;
  }

  /**
   * What `text`, the file `file`'s, shows, read by its language, or nothing for a file this
   * package wrote or a source takes for a copy of its own.
   */
  async read(file: string, text: string): Promise<Shown> {
    if (OWN_HEAD.test(text.slice(0, HEAD_BYTES)) || (await this.#isCopy(text))) {
      return NOTHING;
    }

    const reading = readByLanguage(file, text);
    const names = new Set<string>();

    for (const element of reading.elements) {
      names.add(`<${element}`);
    }
    for (const id of reading.ids) {
      names.add(`#${id}`);
    }
    // HTML matches attribute names without regard to case: JSX's `readOnly` is the attribute `readonly`.
    for (const attribute of reading.attributes) {
      names.add(`[${attribute.toLowerCase()}`);
    }

    return { classes: new Set(findClasses(reading.classText.join("\n"), this.known)), names };
  }

  /** The classes each source claimed among `words`. */
  split(words: Iterable<string>): Map<Source, Set<string>> {
    const found = new Map(this.sources.map((source) => [source, new Set<string>()]));

    for (const word of words) {
      for (const source of this.claimants(word)) {
        found.get(source)!.add(word);
      }
    }

    return found;
  }

  async #isCopy(text: string): Promise<boolean> {
    for (const source of this.sources) {
      // oxlint-disable-next-line no-await-in-loop -- the first source that claims the file is enough
      if (source.isCopy !== undefined && (await askAsync(source, () => source.isCopy!(text)))) {
        return true;
      }
    }

    return false;
  }
}

/* A source's failure, named after it, so a project with several sees which one failed. */
export function ask<T>(source: Source, call: () => T): T {
  try {
    return call();
  } catch (error) {
    throw failureOf(source, error);
  }
}

export async function askAsync<T>(source: Source, call: () => T | Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    throw failureOf(source, error);
  }
}

/* One `keep` entry each: an element, a class, an id, or an attribute name, as
   a selector writes it. A class may hold `:`, `.`, and `/`, as `md:px-1.5` does,
   and its escapes are read as a selector's are: `.md\:flex` keeps `md:flex`. */
const KEEP_ELEMENT = /^[a-z][\w-]*$/i;
const KEEP_CLASS_OR_ID = /^([.#])([^\s#[\]>+~,(){}"']+)$/;
const KEEP_ATTRIBUTE = /^\[\s*([a-z_][\w:.-]*)\s*\]$/i;

/**
 * What the `keep` option shows, as a file would show it, or an error naming the first entry
 * that is not one element, class, id, or attribute name. `label` names the configuration.
 */
export function shownByKeep(keep: readonly string[], label: string): Shown {
  const classes = new Set<string>();
  const names = new Set<string>();

  for (const entry of keep) {
    const trimmed = typeof entry === "string" ? entry.trim() : "";
    const marked = KEEP_CLASS_OR_ID.exec(trimmed);
    const attribute = KEEP_ATTRIBUTE.exec(trimmed)?.[1];

    if (KEEP_ELEMENT.test(trimmed)) {
      names.add(`<${trimmed.toLowerCase()}`);
    } else if (marked?.[1] === ".") {
      classes.add(unescapeIdent(marked[2]!));
    } else if (marked?.[1] === "#") {
      names.add(`#${unescapeIdent(marked[2]!)}`);
    } else if (attribute !== undefined) {
      names.add(`[${attribute.toLowerCase()}`);
    } else {
      throw new Error(
        `${label}: keep holds ${JSON.stringify(entry)}, which is not one element, class, id, or attribute name; write each as "table", ".prose", "#app", or "[data-theme]".`,
      );
    }
  }

  return { classes, names };
}

/** The elements, ids, and attributes the project's files name, from their names marked as {@link Shown} marks them. */
export function foundIn(names: ReadonlySet<string>): Found {
  return {
    elements: { has: (name) => names.has(`<${name}`) },
    ids: { has: (name) => names.has(`#${name}`) },
    attributes: { has: (name) => names.has(`[${name}`) },
  };
}

/**
 * A source's CSS for the classes it claimed, checked to be a string, without the rules whose
 * elements, ids, or attributes the project does not show.
 */
export async function cssOf(
  source: Source,
  classes: ReadonlySet<string>,
  found: Found,
  entry?: string,
): Promise<string> {
  const css = await askAsync(source, () => source.css(classes, entry));

  if (typeof css !== "string") {
    throw new Error(`${source.name}: its CSS is ${css === null ? "null" : typeof css}, not a string.`);
  }

  return serialize(trimFound(parse(css), found));
}

function failureOf(source: Source, error: unknown): Error {
  return new Error(`${source.name}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
}

/* What a configuration holds, checked, so a mistake in it reads as one rather
   than as a call to a missing method. `label` names it, and `shape` shows how
   to write one. */
// Whether `delivery` is one of the two shapes a source's may take.
function isDelivery(delivery: unknown): boolean {
  if (typeof delivery !== "object" || delivery === null) {
    return false;
  }

  const { replaces, module, after } = delivery as { replaces?: unknown; module?: unknown; after?: unknown };

  return (
    (Array.isArray(replaces) && replaces.every((entry) => typeof entry === "string")) ||
    (typeof module === "string" && typeof after === "string")
  );
}

export function checkConfig(config: unknown, label: string, shape: string): Config {
  if (typeof config !== "object" || config === null) {
    throw new Error(`${label} is no object; ${shape}.`);
  }

  const { sources, content, output, keep } = config as {
    sources?: unknown;
    content?: unknown;
    output?: unknown;
    keep?: unknown;
  };

  if (!Array.isArray(sources) || sources.length === 0) {
    throw new Error(`${label} lists no sources; ${shape}, as in sources: [css("./app.css")].`);
  }
  sources.forEach((source: unknown, index) => {
    const { name, isClass, css } = (source ?? {}) as Partial<Source>;

    if (typeof name !== "string" || typeof isClass !== "function" || typeof css !== "function") {
      throw new Error(`${label}: source ${index + 1} is not a source; it needs a name, isClass, and css.`);
    }
    if (!isDelivery((source as Source).delivery)) {
      throw new Error(
        `${label}: source ${index + 1}, ${name}, has no delivery; give it { replaces: ["…"] } or { module: "…", after: "…" }.`,
      );
    }
  });
  if (content !== undefined && !(Array.isArray(content) && content.every((entry) => typeof entry === "string"))) {
    throw new Error(`${label}: content is not a list of paths or globs.`);
  }
  if (keep !== undefined) {
    if (!Array.isArray(keep)) {
      throw new Error(`${label}: keep is not a list; write it as keep: ["table", ".prose", "#app", "[data-theme]"].`);
    }
    shownByKeep(keep, label);
  }
  // `-` would name a file `-`, as `--output -` would, so it is refused the same way.
  if (output !== undefined && (typeof output !== "string" || output.trim() === "" || output.trim() === "-")) {
    throw new Error(`${label}: output is not a file to write; name a stylesheet, as in output: "static/app.css".`);
  }

  return config as Config;
}
