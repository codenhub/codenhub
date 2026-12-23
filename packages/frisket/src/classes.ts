import { splitWords } from "@codenhub/file-scanner/words";

import type { ClassSet } from "./trim.ts";

/**
 * Yields each class `known` holds that the content names, as often as it names it.
 *
 * Content is read as text and never run, as Tailwind reads it. Each run of text between spaces
 * counts first, whole, without the quotes, commas, semicolons, and braces around it, as a `class`
 * attribute separates its classes, so `w-[calc(100%-2rem)]`, `!mt-0`, `@lg:flex`, and `café` are
 * found. Otherwise every run of characters a class name commonly holds is a word, and a word counts
 * when it is a known class. A word that is not one is
 * read again by its parts around each colon, so Svelte's `class:primary={isPrimary}` and a Ruby
 * `btn: true` are found. A word may hold a dot or a slash, for a class such as `px-1.5` or `w-1/2`;
 * one that is not a class is read again by its parts around each, so `styles.btn` finds `btn`. No
 * class starts or ends with either, so one at an end is punctuation, as the full stop in
 * `// keeps px-1.5.`, and is left off first.
 *
 * @yields Each known class the content names, in the order it appears.
 */
export function* findClasses(content: string, known: ClassSet): Generator<string, void, undefined> {
  for (const token of tokensOf(content)) {
    yield* findTokenClasses(token, known);
  }
}

/* Each run of text between spaces, which `findTokenClasses` reads alone, as
   `findClasses` reads text. An array, as a set of a file's runs is made faster
   from one than from an iterator. */
export function tokensOf(content: string): readonly string[] {
  return content.match(/\S+/g) ?? [];
}

// The known classes one run of text between spaces names, whole or by its parts, as `findClasses` reads it.
export function* findTokenClasses(token: string, known: ClassSet): Generator<string, void, undefined> {
  const whole = trimEdges(token);

  if (whole !== "" && known.has(whole)) {
    yield whole;
  } else {
    yield* findWordClasses(token, known);
  }
}

// What separates classes around a run of text, as the quotes and braces of `class={"btn"}`.
const EDGES = new Set(['"', "'", "`", ",", ";", "{", "}"]);

/* `token` without the separators at its ends. A loop rather than a regular expression, whose
   `[…]+$` would backtrack over every run of separators inside a long token. */
function trimEdges(token: string): string {
  let start = 0;
  let end = token.length;

  while (start < end && EDGES.has(token[start]!)) {
    start += 1;
  }
  while (end > start && EDGES.has(token[end - 1]!)) {
    end -= 1;
  }

  return token.slice(start, end);
}

// The known classes in a run of text between spaces that is not one whole, read word by word.
function* findWordClasses(content: string, known: ClassSet): Generator<string, void, undefined> {
  for (const raw of splitWords(content, String.raw`\w:\-./`)) {
    const word = trimDotsAndSlashes(raw);

    if (known.has(word)) {
      yield word;
    } else if (!/[./]/.test(word)) {
      yield* findInWord(word, known);
    } else {
      // `class:px-1.5`: a part around a colon that is a class only with its dot, and is not read again.
      const parts = word.split(":");
      const dotted = parts.filter((part) => /[./]/.test(part) && known.has(part));
      const rest = parts.map((part) => (dotted.includes(part) ? "" : part)).join(":");

      yield* dotted;

      for (const part of rest.split(/[./]/)) {
        yield* findInWord(part, known);
      }
    }
  }
}

/* The DOM properties that set an attribute of another name than theirs in lowercase, as Chromium,
   Firefox, and WebKit reflect them, without the `aria*` ones. */
const REFLECTED = new Map([
  ["acceptCharset", "accept-charset"],
  ["ch", "char"],
  ["chOff", "charoff"],
  ["className", "class"],
  ["classList", "class"],
  ["commandForElement", "commandfor"],
  ["defaultChecked", "checked"],
  ["defaultMuted", "muted"],
  ["defaultSelected", "selected"],
  ["defaultValue", "value"],
  ["encoding", "enctype"],
  ["htmlFor", "for"],
  ["httpEquiv", "http-equiv"],
  ["interestForElement", "interestfor"],
  ["popoverTargetElement", "popovertarget"],
  ["relList", "rel"],
]);

/**
 * The attribute a DOM property of an element sets: its name in lowercase, as `el.dir` sets `dir`
 * and `el.readOnly` sets `readonly`, or the name HTML gives it, as `el.htmlFor` sets `for` and
 * `el.ariaValueNow` sets `aria-valuenow`. A property that takes elements names the attribute without
 * its `Element` or `Elements` suffix, as `el.ariaActiveDescendantElement` sets
 * `aria-activedescendant`. A property that sets none names one no stylesheet matches.
 */
export function reflectedAttribute(property: string): string {
  const aria = /^aria([A-Z][A-Za-z]*?)(?:Elements?)?$/.exec(property);

  return aria === null ? (REFLECTED.get(property) ?? property.toLowerCase()) : `aria-${aria[1]!.toLowerCase()}`;
}

/* The elements a table's method makes: `insertRow()` a `<tr>`, in a `<tbody>` it makes for a table
   with none, and so on. */
const MADE_BY_METHOD = new Map([
  ["insertRow", ["tr", "tbody"]],
  ["insertCell", ["td"]],
  ["createTHead", ["thead"]],
  ["createTBody", ["tbody"]],
  ["createTFoot", ["tfoot"]],
  ["createCaption", ["caption"]],
]);
// The constructors HTML gives an element under a name of its own.
const MADE_BY_CONSTRUCTOR = new Map([
  ["Image", ["img"]],
  ["Option", ["option"]],
  ["Audio", ["audio"]],
]);

/** The elements a script makes with `word`, which follows `previous`, as `row.insertCell` and `new Image` do. */
export function madeElements(word: string, previous: string): readonly string[] {
  const made = previous === "." ? MADE_BY_METHOD : previous === "new" ? MADE_BY_CONSTRUCTOR : undefined;

  return made?.get(word) ?? [];
}

/**
 * Yields each word the content holds, and each part of one around a colon, dot, or slash, as an
 * element, id, or attribute name may be: `table.data` shows `table`, and `#main` shows `main`.
 * `dataset.motionLevel` also shows the attribute it sets, `data-motion-level`, as the DOM names it,
 * and `el.ariaValueNow` shows `aria-valuenow`, and `table.insertRow` the elements it makes.
 *
 * @yields Each word and part, as often as the content holds it.
 */
export function* findWords(content: string): Generator<string, void, undefined> {
  for (const raw of splitWords(content, String.raw`\w:\-./`)) {
    const word = trimDotsAndSlashes(raw);

    yield word;
    if (/[:./]/.test(word)) {
      const parts = word.split(/[:./]/);

      yield* parts.filter(Boolean);
      for (const [index, part] of parts.entries()) {
        if (part === "dataset" && parts[index + 1]) {
          yield `data-${parts[index + 1]!.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
        } else if (index > 0 && parts[index - 1] !== "dataset") {
          const reflected = reflectedAttribute(part);

          if (reflected !== part) {
            yield reflected;
          }
          yield* madeElements(part, ".");
        }
      }
    }
  }
}

// A loop rather than `/[./]+$/`, which backtracks from every dot and takes quadratic time on a long run of them.
function trimDotsAndSlashes(word: string): string {
  let start = 0;
  let end = word.length;

  while (start < end && (word[start] === "." || word[start] === "/")) {
    start++;
  }
  while (end > start && (word[end - 1] === "." || word[end - 1] === "/")) {
    end--;
  }

  return word.slice(start, end);
}

function* findInWord(word: string, known: ClassSet): Generator<string, void, undefined> {
  if (known.has(word)) {
    yield word;
  } else if (word.includes(":")) {
    yield* word.split(":").filter((part) => known.has(part));
  }
}
