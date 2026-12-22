import { languagesOf } from "../readers.ts";
import { UNREFERENCED_KINDS } from "../unreferenced.ts";
import { shownByKeep } from "./keep.ts";
import { type Preset, presetSource } from "./preset.ts";
import { type Config, type CheckedConfig, type Source, stylesheetOf } from "./stylesheet.ts";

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

/* Every key a configuration may hold, in the order a message lists them. Typed by `Config`, so a
   key added there and not here, or here and not there, fails to compile. */
const CONFIG_KEYS: Readonly<Record<keyof Config, true>> = {
  stylesheets: true,
  presets: true,
  content: true,
  scan: true,
  keep: true,
  languages: true,
  dropUnreferenced: true,
  report: true,
  output: true,
  bundle: true,
  sourceMap: true,
  pages: true,
};

/* A key no configuration holds, which would otherwise be ignored: `keeps: [".show"]` would keep
   nothing, with no sign of it. The message names the key it likely meant, when one differs in case
   alone or by a few letters. */
function checkKeys(config: object, label: string): void {
  const known = Object.keys(CONFIG_KEYS);
  const unknown = Object.keys(config).find((key) => !Object.hasOwn(CONFIG_KEYS, key));

  if (unknown === undefined) {
    return;
  }
  // The key 0.8 split, which a config written before then still holds.
  if (unknown === "sources") {
    throw new Error(
      `${label}: sources was split in 0.8: list stylesheets in "stylesheets" and package presets such as styles() in "presets".`,
    );
  }
  // The Vite plugin's own option, the likeliest key to land in the shared config by mistake.
  if (unknown === "guard") {
    throw new Error(
      `${label}: unknown key "guard"; it is the Vite plugin's own option, so pass it as frisket(config, { guard: false }).`,
    );
  }

  const meant = closestKey(unknown, known);

  throw new Error(
    meant === undefined
      ? `${label}: unknown key ${JSON.stringify(unknown)}; a config holds ${inWords(known)}.`
      : `${label}: unknown key ${JSON.stringify(unknown)}; did you mean ${JSON.stringify(meant)}?`,
  );
}

/**
 * Fails on a key of `options`, given to the function `label` names, that `known` does not hold,
 * which would otherwise be ignored: `minfy: false` would still minify. The message names the
 * option it likely meant, as a configuration's does, or the options there are.
 */
export function checkOptions(options: object, known: Readonly<Record<string, true>>, label: string): void {
  const unknown = Object.keys(options).find((key) => !Object.hasOwn(known, key));

  if (unknown === undefined) {
    return;
  }

  const meant = closestKey(unknown, Object.keys(known));

  throw new TypeError(
    meant === undefined
      ? `${label}: unknown option ${JSON.stringify(unknown)}; ${label} takes ${inWords(Object.keys(known))}.`
      : `${label}: unknown option ${JSON.stringify(unknown)}; did you mean ${JSON.stringify(meant)}?`,
  );
}

// `words` as a sentence lists them: "a", "a and b", or "a, b, and c".
function inWords(words: readonly string[]): string {
  return words.length < 3 ? words.join(" and ") : `${words.slice(0, -1).join(", ")}, and ${words.at(-1)}`;
}

// The first of `known` closest to `key`, in any case, within a third of its letters, and at least one.
export function closestKey(key: string, known: readonly string[]): string | undefined {
  let closest: { key: string; distance: number } | undefined;

  for (const candidate of known) {
    const distance = editDistance(key.toLowerCase(), candidate.toLowerCase());

    if (distance <= Math.max(1, Math.floor(candidate.length / 3)) && distance < (closest?.distance ?? Infinity)) {
      closest = { key: candidate, distance };
    }
  }

  return closest?.key;
}

// The fewest letters to insert, delete, or replace to turn `first` into `second`.
function editDistance(first: string, second: string): number {
  let previous = Array.from({ length: second.length + 1 }, (_, index) => index);

  for (let row = 1; row <= first.length; row += 1) {
    const current = [row];

    for (let column = 1; column <= second.length; column += 1) {
      const replaced = previous[column - 1]! + (first[row - 1] === second[column - 1] ? 0 : 1);

      current.push(Math.min(current[column - 1]! + 1, previous[column]! + 1, replaced));
    }
    previous = current;
  }

  return previous[second.length]!;
}

// A `dropUnreferenced` list: each kind known, named once, and at least one.
function checkKinds(kinds: unknown, label: string): void {
  if (!Array.isArray(kinds)) {
    throw new Error(
      `${label}: dropUnreferenced is not true, false, or a list of kinds; write it as dropUnreferenced: ["property", "keyframes", "font-face"].`,
    );
  }
  if (kinds.length === 0) {
    throw new Error(
      `${label}: dropUnreferenced lists no kinds; name one, as in dropUnreferenced: ["keyframes"], or write false.`,
    );
  }
  kinds.forEach((kind: unknown, index) => {
    if (!(UNREFERENCED_KINDS as readonly unknown[]).includes(kind)) {
      throw new Error(
        `${label}: dropUnreferenced holds ${JSON.stringify(kind)}, which is not a kind; name "property", "keyframes", or "font-face".`,
      );
    }
    if (kinds.indexOf(kind) !== index) {
      throw new Error(`${label}: dropUnreferenced lists ${JSON.stringify(kind)} twice; name each kind once.`);
    }
  });
}

/* A `content` list: paths or globs, none empty, since an empty one, as a
   quoted variable left unset, would name the working directory. */
export function checkContent(content: unknown, label: string): void {
  if (!(Array.isArray(content) && content.every((entry) => typeof entry === "string"))) {
    throw new Error(`${label}: content is not a list of paths or globs.`);
  }
  if (content.some((entry) => entry.trim() === "")) {
    throw new Error(`${label}: content holds an empty entry; remove it or name a path or glob.`);
  }
}

/**
 * Checks a configuration, making each path in `stylesheets` the stylesheets `listed` lists for it,
 * which reads the file system where there is one, and returns its presets and stylesheets as one
 * list, presets first. Both may be missing or empty only when `isUnsourced` allows it, for a route
 * that finds the stylesheets to trim itself. With `base`, the folder the configuration's relative
 * paths start from, each `css()` stylesheet with a relative path is read from there, as `listed`
 * reads each path from there.
 */
export function checkConfig(
  config: unknown,
  label: string,
  shape: string,
  listed: (entry: string, label: string) => Source[],
  isUnsourced = false,
  base?: string,
): CheckedConfig {
  if (typeof config !== "object" || config === null) {
    throw new Error(`${label} is no object; ${shape}.`);
  }
  checkKeys(config, label);

  const {
    stylesheets: givenStylesheets,
    presets: givenPresets,
    content,
    output,
    pages,
    keep,
    languages,
    dropUnreferenced,
    report,
    bundle,
    sourceMap,
    scan,
  } = config as {
    stylesheets?: unknown;
    presets?: unknown;
    content?: unknown;
    output?: unknown;
    pages?: unknown;
    keep?: unknown;
    languages?: unknown;
    dropUnreferenced?: unknown;
    report?: unknown;
    bundle?: unknown;
    sourceMap?: unknown;
    scan?: unknown;
  };

  for (const [key, list] of [
    ["stylesheets", givenStylesheets],
    ["presets", givenPresets],
  ] as const) {
    if (list !== undefined && !Array.isArray(list)) {
      throw new Error(
        `${label}: ${key} is not a list; write it as ${key === "stylesheets" ? 'stylesheets: ["./app.css"]' : "presets: [styles()]"}.`,
      );
    }
  }

  const presets = ((givenPresets ?? []) as unknown[]).map((preset, index) => checkPreset(preset, index, label));
  const stylesheets = ((givenStylesheets ?? []) as unknown[]).flatMap((entry, index): Source[] => {
    if (typeof entry === "string") {
      if (entry.trim() === "") {
        throw new Error(`${label}: stylesheet ${index + 1} is an empty path; name a stylesheet, as in "./app.css".`);
      }

      return listed(entry, label);
    }
    const stylesheet = stylesheetOf(entry as Source);

    if (stylesheet !== undefined) {
      return [base === undefined ? stylesheet : stylesheet.placedAt(base)];
    }

    const { name } = (entry ?? {}) as Partial<Source>;

    throw new Error(
      typeof name === "string"
        ? `${label}: stylesheet ${index + 1}, ${name}, is a package's preset; list it in presets, as in presets: [styles()].`
        : `${label}: stylesheet ${index + 1} is neither a path nor css(); name a stylesheet, as in "./app.css" or css("./app.css", { text }).`,
    );
  });
  const sources = [...presets, ...stylesheets];

  if (sources.length === 0 && !isUnsourced) {
    throw new Error(`${label} lists no stylesheets or presets; ${shape}, as in stylesheets: ["./app.css"].`);
  }
  if (content !== undefined) {
    checkContent(content, label);
  }
  if (pages !== undefined && !(Array.isArray(pages) && pages.every((entry) => typeof entry === "string"))) {
    throw new Error(`${label}: pages is not a list of paths or globs.`);
  }
  if (Array.isArray(pages) && pages.length === 0) {
    throw new Error(
      `${label}: pages is empty; name the HTML your build wrote, as in pages: ["dist/**/*.html"], or leave it out for --pages.`,
    );
  }
  if (keep !== undefined) {
    if (!Array.isArray(keep)) {
      throw new Error(
        `${label}: keep is not a list; write it as keep: ["table", ".prose", "#app", "[data-theme]", /^modal-/].`,
      );
    }
    shownByKeep(keep, label);
  }
  if (languages !== undefined) {
    languagesOf(languages, label);
  }
  if (report !== undefined && (typeof report !== "string" || report.trim() === "" || report.trim() === "-")) {
    throw new Error(`${label}: report is not a file to write; name one, as in report: "frisket-report.json".`);
  }
  if (dropUnreferenced !== undefined && typeof dropUnreferenced !== "boolean") {
    checkKinds(dropUnreferenced, label);
  }
  if (bundle !== undefined && typeof bundle !== "boolean") {
    throw new Error(
      `${label}: bundle is not true or false; write bundle: true to write each stylesheet an @import reaches in its place.`,
    );
  }
  if (sourceMap !== undefined && typeof sourceMap !== "boolean") {
    throw new Error(
      `${label}: sourceMap is not true or false; write sourceMap: true to write a source map beside the output.`,
    );
  }
  if (scan !== undefined && typeof scan !== "boolean") {
    throw new Error(`${label}: scan is not true or false; write scan: false to read only the files content names.`);
  }
  // `-` would name a file `-`, as `--output -` would, so it is refused the same way.
  if (output !== undefined && (typeof output !== "string" || output.trim() === "" || output.trim() === "-")) {
    throw new Error(`${label}: output is not a file to write; name a stylesheet, as in output: "static/app.css".`);
  }

  // The two lists live on as `sources`, which every route reads.
  const rest = Object.fromEntries(Object.entries(config).filter(([key]) => key !== "stylesheets" && key !== "presets"));

  return { ...(rest as Omit<CheckedConfig, "sources">), sources };
}

/* A package's preset in `presets`, with its delivery and variants well formed,
   and not a stylesheet, which `stylesheets` lists, compiled to the source the
   engine asks. Its rules are checked the first time they are read. */
function checkPreset(preset: unknown, index: number, label: string): Source {
  if (typeof preset === "string") {
    throw new Error(
      `${label}: preset ${index + 1} is the path ${JSON.stringify(preset)}; a stylesheet to trim goes in stylesheets, as in stylesheets: [${JSON.stringify(preset)}].`,
    );
  }

  const { name } = (preset ?? {}) as Partial<Preset>;

  if (stylesheetOf(preset as Source) !== undefined) {
    throw new Error(`${label}: preset ${index + 1}, ${name!}, is a stylesheet from css(); list it in stylesheets.`);
  }
  if (typeof preset !== "object" || preset === null || typeof name !== "string") {
    throw new Error(`${label}: preset ${index + 1} is not a preset; it needs a name and rules.`);
  }

  /* A source as frisket 0.7 took it, with `isClass` and `css`, is still read
     as one until 1.0, so a package built for 0.7 works until it moves to a
     preset (docs/internal/design.md, "Presets"). */
  const isSource = "isClass" in preset;

  if (
    isSource &&
    (typeof (preset as Source).isClass !== "function" || typeof (preset as Partial<Source>).css !== "function")
  ) {
    throw new Error(`${label}: preset ${index + 1}, ${name}, is not a preset; it needs a delivery and rules.`);
  }
  /* A preset may leave its delivery out, and is then written with the first
     stylesheet; `{ replaces: [] }` means the same, since it replaces nothing.
     A 0.7 source still names one. */
  const { delivery } = preset as Partial<Preset>;

  if (isSource && delivery === undefined) {
    throw new Error(
      `${label}: preset ${index + 1}, ${name}, has no delivery; give it { replaces: ["…"] } or { module: "…", after: "…" }.`,
    );
  }
  if (delivery !== undefined && !isDelivery(delivery)) {
    throw new Error(
      `${label}: preset ${index + 1}, ${name}, has a delivery that is neither { replaces: ["…"] } nor { module: "…", after: "…" }; give it one of those, or leave it out to write the preset with the first stylesheet.`,
    );
  }

  const { variants, layers } = preset as Preset;

  if (
    variants !== undefined &&
    (typeof variants !== "object" ||
      variants === null ||
      Array.isArray(variants) ||
      !Object.values(variants).every((css) => typeof css === "string"))
  ) {
    throw new Error(
      `${label}: preset ${index + 1}, ${name}, has variants that are not CSS by name; give it { md: "@media (width >= 48rem){$s{$b}}" }.`,
    );
  }
  // A class is written under a variant as `md:btn-save`, which no name with a colon or a space can be.
  const unnamed = Object.keys(variants ?? {}).find((key) => key === "" || /[:\s]/.test(key));

  if (unnamed !== undefined) {
    throw new Error(
      `${label}: preset ${index + 1}, ${name}, has the variant ${JSON.stringify(unnamed)}, which no class can be written under; name it without a colon or a space, as "md".`,
    );
  }
  if (
    layers !== undefined &&
    !(Array.isArray(layers) && layers.every((layer) => /^[\w-]+(?:\.[\w-]+)*$/.test(layer)))
  ) {
    throw new Error(
      `${label}: preset ${index + 1}, ${name}, has layers that are not layer names; give it ["base", "utilities"].`,
    );
  }

  return isSource ? (preset as Source) : presetSource(preset as Preset);
}
