import { isEqual } from "./equal";
import { invalidTargetError, RouterError } from "./errors";
import { isThenable } from "./internal";
import type { Level } from "./match";
import type { SearchValue, StandardResult } from "./types";

/** Search values as a link or navigation gives them. */
export type SearchInputValues = Readonly<Record<string, SearchValue>>;

/** Writes one search value to a query: arrays as repeated keys, `undefined` and `null` left out. */
export const appendSearch = (params: URLSearchParams, key: string, value: SearchValue, pattern: string): void => {
  if (value === undefined || value === null) {
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      appendSearch(params, key, item, pattern);
    }
    return;
  }
  if (typeof value === "object") {
    // Such as a `Date`, written as its ISO string, or a Temporal value.
    const { toJSON } = value as { toJSON?: unknown };
    const written: unknown = typeof toJSON === "function" ? toJSON.call(value) : value;
    if (written === null) {
      return;
    }
    if (typeof written !== "string") {
      throw invalidTargetError(
        `Cannot build a URL for "${pattern}": the search value "${key}" is an object without a toJSON() that returns a string.`,
      );
    }
    params.append(key, written);
    return;
  }
  params.append(key, String(value));
};

/** The values of each key of a query, in the order keys first appear, read in one pass. */
export const groupQuery = (query: URLSearchParams): Map<string, string[]> => {
  const groups = new Map<string, string[]>();
  for (const [key, value] of query) {
    const values = groups.get(key);
    if (values === undefined) {
      groups.set(key, [value]);
    } else {
      values.push(value);
    }
  }
  return groups;
};

const invalidSearch = (pattern: string, reason: string): RouterError =>
  new RouterError("router.invalid_search", `The search values of "${pattern}" cannot be read: ${reason}.`);

// How many times a schema validates a query, counting each retry as a list of one, before it gets an empty query
// instead. A schema that reports one rejected key per run, such as Valibot's `strictObject` for unknown keys, would
// otherwise validate a query of n bad keys about 2n times, each over up to n keys: 2,000 such keys, a 13 KB URL,
// held a server for about 8 seconds.
const MAX_SEARCH_ROUNDS = 8;

// The search values a level reads from a query, through its search function or its schema. A schema gets the
// query as an object, a repeated key as an array. A key given once that it rejects is tried again as a list of
// one, since a query cannot tell a list of one from a single value; each key it still rejects is left out and the
// rest validated again, so the schema's default applies, as a search function falls back to one. An issue that
// names no key, such as a strict schema's for an unknown key, has the schema read an empty query instead, as does
// a query still rejected after `MAX_SEARCH_ROUNDS` runs.
const validateSearch = (level: Level, query: URLSearchParams): object => {
  const search = level.route.options.search;
  if (search === undefined) {
    return {};
  }
  if (typeof search === "function") {
    return search(new URLSearchParams(query));
  }
  let input: Record<string, unknown> = Object.fromEntries(
    [...groupQuery(query)].map(([key, values]) => [key, values.length === 1 ? values[0] : values]),
  );
  // The keys given once that were tried again as a list of one.
  const listed = new Set<string>();
  for (let round = 1; ; round++) {
    const result = search["~standard"].validate(input);
    if (isThenable(result)) {
      throw invalidSearch(level.pattern, "its schema validates asynchronously");
    }
    const { issues, value } = result as StandardResult<object>;
    if (issues === undefined) {
      return value;
    }
    const rejected = new Set(
      issues.map((issue) => {
        const key = issue.path?.[0];
        return typeof key === "object" ? key.key : key;
      }),
    );
    // An issue on the query as a whole, such as a strict schema's unknown key, names no key to leave out, so the
    // schema gets an empty query once, where its defaults apply. So does a query that used up its rounds.
    if (rejected.has(undefined) || round >= MAX_SEARCH_ROUNDS) {
      if (Object.keys(input).length === 0) {
        throw invalidSearch(level.pattern, "its schema rejects them, even with every rejected key left out");
      }
      input = {};
      continue;
    }
    let changed = false;
    const next: [string, unknown][] = [];
    for (const [key, value] of Object.entries(input)) {
      if (!rejected.has(key)) {
        next.push([key, value]);
      } else if (typeof value === "string" && !listed.has(key)) {
        listed.add(key);
        next.push([key, [value]]);
        changed = true;
      } else {
        changed = true;
      }
    }
    if (!changed) {
      throw invalidSearch(level.pattern, "its schema rejects them, even with every rejected key left out");
    }
    input = Object.fromEntries(next);
  }
};

type ReadOutcome = { readonly query: string } & ({ readonly value: object } | { readonly error: unknown });

// What each level read from a query, kept while the query lives, so the guards, loads, and matches of one location
// share one validation, and the limit above holds per URL rather than per reader. The query's text is compared too,
// since a reader can change the `URLSearchParams` it was given.
const reads = new WeakMap<URLSearchParams, Map<Level, ReadOutcome>>();

// The search values a level reads from a query, as `validateSearch` gives them, or its error, read once per query.
export const readSearch = (level: Level, query: URLSearchParams): object => {
  const text = query.toString();
  let levels = reads.get(query);
  if (levels === undefined) {
    levels = new Map();
    reads.set(query, levels);
  }
  let outcome = levels.get(level);
  if (outcome?.query !== text) {
    try {
      outcome = { query: text, value: validateSearch(level, query) };
    } catch (error) {
      outcome = { query: text, error };
    }
    levels.set(level, outcome);
  }
  if ("error" in outcome) {
    throw outcome.error;
  }
  return outcome.value;
};

// The search values each level of a route chain reads from a query, each merged over its parents'.
const parseLevels = (levels: readonly Level[], query: URLSearchParams): Readonly<Record<string, unknown>>[] => {
  let search = {};
  return levels.map((level) => {
    if (level.route.options.search !== undefined) {
      search = { ...search, ...readSearch(level, query) };
    }
    return search;
  });
};

/** The search values a route chain reads from a query. */
export const parseSearch = (levels: readonly Level[], query: URLSearchParams): Readonly<Record<string, unknown>> =>
  parseLevels(levels, query).at(-1) ?? {};

/**
 * Leaves out each key the route's search functions read the same without, such as a default value, so a page
 * has one URL whether or not a link names its defaults. Every level is compared, so a value a parent reads
 * differently from a child that overrides it stays.
 */
export const omitDefaults = (query: URLSearchParams, levels: readonly Level[]): URLSearchParams => {
  if (!levels.some((level) => level.route.options.search !== undefined)) {
    return query;
  }
  try {
    const parsed = parseLevels(levels, query);
    const last = parsed.at(-1) ?? {};
    // Only a key read with no query at all has a default, so only those are parsed again, each once, instead of
    // every key of a query that can hold thousands. A default that depends on another key is still a value then.
    const defaults = parseLevels(levels, new URLSearchParams()).at(-1) ?? {};
    const kept = new URLSearchParams(query);
    for (const key of groupQuery(query).keys()) {
      if (!Object.hasOwn(defaults, key) || !Object.hasOwn(last, key)) {
        continue;
      }
      const without = new URLSearchParams(kept);
      without.delete(key);
      if (isEqual(parseLevels(levels, without), parsed)) {
        kept.delete(key);
      }
    }
    return kept;
  } catch {
    // A search function that throws keeps every value; the page reading them shows the error.
    return query;
  }
};
