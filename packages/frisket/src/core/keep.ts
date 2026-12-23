/* The `keep` option, read as a file's `Shown`: each entry an element, a class,
   an id, an attribute, or a custom property name, with braces expanded, or a
   regular expression. */

import { type Inside, unescapeIdent } from "../trim.ts";
import type { Shown } from "./claims.ts";

/* One `keep` entry each: an element, a class, an id, or an attribute name, as
   a selector writes it. A class may hold `:`, `.`, and `/`, as `md:px-1.5` does,
   and its escapes are read as a selector's are: `.md\:flex` keeps `md:flex`. */
const KEEP_ELEMENT = /^[a-z][\w-]*$/i;
// A hex escape consumes one optional whitespace character, including a CRLF pair.
const ESCAPE = /\\(?:[\da-f]{1,6}(?:\r\n|[ \t\n\r\f])?|[^\s])/gi;
const KEEP_CLASS_OR_ID = /^[.#][^\s\\#[\]>+~,(){}"']+$/;
const KEEP_ATTRIBUTE = /^\[\s*([a-z_][\w:.-]*)\s*\]$/i;
const KEEP_PROPERTY = /^--[\w-]+$/;
// A name and a `*` after a space, as `.prose *`, which keeps everything inside the name too.
const KEEP_INSIDE = /^(.*[^\s\\])\s+\*$/s;
/** The most names the braces of one `keep` entry may give. */
const MAX_EXPANDED = 10_000;

// Whether `value` is a regular expression, from this realm or another, as a config loaded in a VM context holds.
function isPattern(value: unknown): value is RegExp {
  return Object.prototype.toString.call(value) === "[object RegExp]";
}

/* An entry's text read for braces: runs of text, each pair of braces a list of
   choices, and an integer range, as `{1..12}`, with a step if given, as
   `{100..900..100}`. A backslash and the character
   after it stay text, for the selector reader to unescape. */
type Part =
  | string
  | { readonly choices: readonly Part[][] }
  | { readonly from: bigint; readonly to: bigint; readonly step: bigint; readonly width: number };

// Its step's sign is ignored, as Tailwind CSS's `@source inline` ignores it: the ends give the direction.
const RANGE = /^(-?\d+)\.\.(-?\d+)(?:\.\.(.*))?$/;

/* Every choice in an entry's braces, each after the choices inside it, then the
   whole entry, read without deepening the call stack however deep the braces nest. */
function readBraces(text: string): Part[][] {
  const read: Part[][] = [];
  // The braces open around the choice being read, innermost last: where each opens, the parts before it, and its choices.
  const open: { at: number; before: Part[]; choices: Part[][] }[] = [];
  let parts: Part[] = [];
  let run = "";
  const endChoice = (): Part[] => {
    parts.push(run);
    const choice = parts.filter((part) => part !== "");

    read.push(choice);
    parts = [];
    run = "";

    return choice;
  };

  for (let at = 0; at < text.length; at++) {
    const char = text[at]!;

    if (char === "\\") {
      run += text.slice(at, at + 2);
      at++;
    } else if (char === "{") {
      parts.push(run);
      open.push({ at, before: parts, choices: [] });
      parts = [];
      run = "";
    } else if (char === "," && open.length > 0) {
      open.at(-1)!.choices.push(endChoice());
    } else if (char === "}" && open.length > 0) {
      const braces = open.pop()!;

      braces.choices.push(endChoice());
      parts = braces.before;
      parts.push(rangeOrChoices(text.slice(braces.at + 1, at), braces.choices));
    } else if (char === "}") {
      throw new Error("has a } that closes nothing");
    } else {
      run += char;
    }
  }
  if (open.length > 0) {
    throw new Error("has a { that is never closed");
  }
  endChoice();

  return read;
}

// A pair of braces with no comma holds a range, as `{1..12}` or `{0..100..25}`, or is a mistake.
function rangeOrChoices(inner: string, choices: Part[][]): Part {
  if (choices.length > 1) {
    return { choices };
  }

  const range = RANGE.exec(inner);

  if (range === null) {
    throw new Error(`has {${inner}}, which is neither choices, as {a,b}, nor a range of integers, as {1..12}`);
  }

  const [from, to, step] = [range[1]!, range[2]!, range[3] ?? "1"];

  if (!/^-?\d+$/.test(step) || BigInt(step) === 0n) {
    throw new Error(`has {${inner}}, whose step is not a whole number other than zero, as {0..100..25}`);
  }

  // A leading zero, as in `{01..10}`, pads every number to the longer end's width.
  const isPadded = /^-?0\d/.test(from) || /^-?0\d/.test(to);

  return {
    from: BigInt(from),
    to: BigInt(to),
    step: step.startsWith("-") ? -BigInt(step) : BigInt(step),
    width: isPadded ? Math.max(from.length, to.length) : 0,
  };
}

// How many names `parts` give, where `counts` holds how many each choice inside them gives.
function countOf(parts: readonly Part[], counts: ReadonlyMap<readonly Part[], bigint>): bigint {
  let count = 1n;

  for (const part of parts) {
    if (typeof part === "string") {
      continue;
    }
    count *=
      "choices" in part
        ? part.choices.reduce((sum, choice) => sum + counts.get(choice)!, 0n)
        : (part.to > part.from ? part.to - part.from : part.from - part.to) / part.step + 1n;
  }

  return count;
}

// The names `parts` give, in order, taking from `names` the names each choice inside them gives.
function expandParts(parts: readonly Part[], names: Map<readonly Part[], string[]>): string[] {
  let results = [""];

  for (const part of parts) {
    let options: string[];

    if (typeof part === "string") {
      options = [part];
    } else if ("choices" in part) {
      options = part.choices.flatMap((choice) => {
        const given = names.get(choice)!;

        names.delete(choice);

        return given;
      });
    } else {
      const step = part.to >= part.from ? part.step : -part.step;
      const isPast = (number: bigint) => (step > 0n ? number > part.to : number < part.to);

      options = [];
      for (let number = part.from; !isPast(number); number += step) {
        const digits = (number < 0n ? -number : number).toString().padStart(part.width - (number < 0n ? 1 : 0), "0");

        options.push(number < 0n ? `-${digits}` : digits);
      }
    }
    results = results.flatMap((head) => options.map((option) => head + option));
  }

  return results;
}

/* Every name an entry's braces give, in order, as `.btn-{primary,danger}` gives
   `.btn-primary` and `.btn-danger`, or an error saying what is wrong with them. */
function expandBraces(entry: string): string[] {
  const choices = readBraces(entry);
  const counts = new Map<readonly Part[], bigint>();

  for (const choice of choices) {
    counts.set(choice, countOf(choice, counts));
  }
  if (counts.get(choices.at(-1)!)! > BigInt(MAX_EXPANDED)) {
    throw new Error(`gives more than ${MAX_EXPANDED.toLocaleString("en-US")} names`);
  }

  const names = new Map<readonly Part[], string[]>();

  for (const choice of choices) {
    names.set(choice, expandParts(choice, names));
  }

  return names.get(choices.at(-1)!)!;
}

/**
 * What the `keep` option shows, as a file would show it, or an error naming the first entry
 * that is not one element, class, id, attribute, or custom property name, a name and a `*` after
 * it, or a regular expression, once its braces are expanded. An element also marks its word, as
 * {@link mentionsIn} marks one, for `dropUnreferenced`. `label` names the configuration;
 * `canHoldPatterns` is false where no regular expression can be written, as on a command line.
 */
export function shownByKeep(
  keep: readonly (string | RegExp)[],
  label: string,
  canHoldPatterns = true,
): Shown & { inside: Inside; entries: readonly (string | RegExp)[] } {
  const classes = new Set<string>();
  const names = new Set<string>();
  const inside = new Set<string>();
  const patterns: RegExp[] = [];
  const refuse = (entry: unknown, name?: string): Error =>
    new Error(
      `${label}: keep holds ${JSON.stringify(entry)}, ${name === undefined ? "which" : `whose ${JSON.stringify(name)}`} is not one element, class, id, attribute, or custom property name; write each as "table", ".prose", "#app", "[data-theme]", or "--brand", with " *" after it to keep everything inside it too, as ".prose *"${canHoldPatterns ? ", or as a pattern, as /^modal-/" : ""}.`,
    );

  for (const entry of keep) {
    if (isPattern(entry)) {
      // Without `g` and `y`, whose `test` starts where the last match ended, so a name would match every other time.
      patterns.push(new RegExp(entry.source, entry.flags.replaceAll(/[gy]/g, "")));
      continue;
    }
    if (typeof entry !== "string") {
      throw refuse(entry);
    }

    let expanded: string[];

    try {
      expanded = expandBraces(entry.trim());
    } catch (error) {
      throw new Error(`${label}: keep holds ${JSON.stringify(entry)}, which ${(error as Error).message}.`, {
        cause: error,
      });
    }

    for (const result of expanded) {
      const marked = markOf(result);

      if (marked === undefined) {
        throw refuse(entry, result === entry.trim() ? undefined : result);
      }
      if (marked.startsWith(".")) {
        classes.add(marked.slice(1));
      } else {
        names.add(marked);
      }
      // A plain word is also the word a file mentions, which keeps the keyframes and font family it names.
      if (marked.startsWith("<")) {
        names.add(`~${marked.slice(1)}`);
      }
      if (KEEP_INSIDE.test(result)) {
        inside.add(marked);
      }
    }
  }

  return { classes, names, patterns, inside, entries: keep };
}

/* A name as `Shown` marks it, `.` before a class, or nothing for a string that
   is not one name, or one and a `*` after it. */
function markOf(entry: string): string | undefined {
  const named = KEEP_INSIDE.exec(entry)?.[1] ?? entry;
  const attribute = KEEP_ATTRIBUTE.exec(named)?.[1];

  if (KEEP_PROPERTY.test(named)) {
    return named === entry ? named : undefined;
  }
  if (KEEP_ELEMENT.test(named)) {
    return `<${named.toLowerCase()}`;
  }
  if (KEEP_CLASS_OR_ID.test(named.replace(ESCAPE, "x"))) {
    return named[0]! + unescapeIdent(named.slice(1).replaceAll("\r\n", "\n"));
  }

  return attribute === undefined ? undefined : `[${attribute.toLowerCase()}`;
}
