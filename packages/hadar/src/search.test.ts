import { describe, expect, it } from "vitest";

import { createRouter, route } from "./router";
import type { StandardSchema } from "./types";

type Issue = { readonly message: string; readonly path?: readonly (PropertyKey | { readonly key: PropertyKey })[] };

// A Standard Schema built from a function returning the value or issues.
const schema = <T>(
  validate: (input: Record<string, unknown>) => { value: T } | { issues: readonly Issue[] },
): StandardSchema<T> => ({
  "~standard": { version: 1, vendor: "test", validate: (input) => validate(input as Record<string, unknown>) },
});

describe("search schemas reporting an issue that names no key", () => {
  // As `z.strictObject({ page: z.coerce.number().default(1) })`: an unknown key is an issue on the object itself,
  // with an empty path, or with none, as an object-level refinement reports it.
  const strict = (path: readonly PropertyKey[] | undefined) =>
    schema((input) => {
      const unknown = Object.keys(input).filter((key) => key !== "page");
      if (unknown.length > 0) {
        return { issues: [{ message: `Unrecognized keys: ${unknown.join(", ")}`, ...(path ? { path } : {}) }] };
      }
      return { value: { page: input.page === undefined ? 1 : Number(input.page) } };
    });

  it.each([
    ["an empty path", []],
    ["no path", undefined],
  ] as const)("reads the schema's defaults for an issue with %s", (_, path) => {
    const router = createRouter({ routes: [route("/list", { search: strict(path) })] });
    expect(router.match("/list?page=2")[0]?.search).toEqual({ page: 2 });
    expect(router.match("/list?page=2&utm_source=x")[0]?.search).toEqual({ page: 1 });
  });

  it("throws router.invalid_search when the schema rejects an empty query too", () => {
    const required = schema((input) =>
      input.id === undefined ? { issues: [{ message: "Required" }] } : { value: { id: input.id } },
    );
    const [match] = createRouter({ routes: [route("/item", { search: required })] }).match("/item?x=1");
    expect(() => match?.search).toThrow(expect.objectContaining({ code: "router.invalid_search" }));
  });
});

describe("search schemas reporting one rejected key per run", () => {
  type Check = (key: string, value: unknown) => string | null;

  // Reports only the first rejected key of the query, with a keyed path, as Valibot does. Every input it is called
  // with is recorded.
  const firstIssue = (check: Check) => {
    const inputs: Record<string, unknown>[] = [];
    const search = schema((input) => {
      inputs.push(input);
      for (const [key, value] of Object.entries(input)) {
        const message = check(key, value);
        if (message !== null) {
          return { issues: [{ message, path: [{ key }] }] };
        }
      }
      return { value: { page: typeof input.page === "string" ? input.page : "1" } };
    });
    return { search, inputs };
  };

  // As `v.strictObject({ page: v.optional(v.string(), "1") })`: an unknown key is an issue on that key.
  const strictPage: Check = (key, value) =>
    key !== "page" ? `Invalid key: ${key}` : typeof value === "string" ? null : "Invalid type";
  // As a record of digit strings run with `abortEarly`: the first bad value is the only issue.
  const digitsOnly: Check = (key, value) =>
    typeof value === "string" && /^\d+$/.test(value) ? null : `Invalid value of ${key}`;

  const members = [
    { name: "an unknown key", check: strictPage, good: "page=2", bad: (index: number) => `k${index}=` },
    { name: "a bad value", check: digitsOnly, good: "page=2", bad: (index: number) => `k${index}=x` },
  ];

  const read = (check: Check, query: string) => {
    const { search, inputs } = firstIssue(check);
    const [match] = createRouter({ routes: [route("/s", { search })] }).match(`/s?${query}`);
    return { value: match?.search, inputs };
  };

  const badKeys = (bad: (index: number) => string, count: number): string[] =>
    Array.from({ length: count }, (_, index) => bad(index));

  it.each(members)(
    "validates a query with thousands of keys rejected for $name 9 times, the last an empty query",
    ({ check, good, bad }) => {
      const { value, inputs } = read(check, [good, ...badKeys(bad, 5000)].join("&"));
      expect(value).toEqual({ page: "1" });
      expect(inputs).toHaveLength(9);
      expect(inputs.at(-1)).toEqual({});
    },
  );

  it.each(members)("keeps the good values of a query with two keys rejected for $name", ({ check, good, bad }) => {
    const { value } = read(check, [bad(0), good, bad(1)].join("&"));
    expect(value).toEqual({ page: "2" });
  });

  // Each rejected key given once is validated as itself, then as a list of one, before it is left out; the run
  // after the last one passes. So three take 7 runs and four would take 9, past the 8 allowed.
  it.each(
    members.flatMap((member) => [
      { ...member, keys: "three keys", query: [member.good, ...badKeys(member.bad, 3)], runs: 7, page: "2" },
      {
        ...member,
        keys: "three keys and a repeated one",
        query: [member.good, ...badKeys(member.bad, 3), "r=x", "r=y"],
        runs: 8,
        page: "2",
      },
      { ...member, keys: "four keys", query: [member.good, ...badKeys(member.bad, 4)], runs: 9, page: "1" },
    ]),
  )("reads page $page for $keys rejected for $name, in $runs runs", ({ check, query, runs, page }) => {
    const { value, inputs } = read(check, query.join("&"));
    expect(value).toEqual({ page });
    expect(inputs).toHaveLength(runs);
  });
});

describe("search schemas read by many hooks", () => {
  // Reports the first key other than `page` as rejected, as Valibot's `v.strictObject` does, and counts its runs.
  const counted = () => {
    let runs = 0;
    const search = schema((input) => {
      runs += 1;
      const unknown = Object.keys(input).find((key) => key !== "page");
      return unknown === undefined
        ? { value: { page: typeof input.page === "string" ? input.page : "1" } }
        : { issues: [{ message: `Invalid key: ${unknown}`, path: [{ key: unknown }] }] };
    });
    return { search, runs: () => runs };
  };

  it("validates each level's query at most 9 times per URL, however many guards, loads, and matches read it", async () => {
    const levels = [counted(), counted(), counted()];
    const read = ({ search }: { search: object }): void => void Object.keys(search);
    const options = (index: number) => ({ search: levels[index]!.search, guard: read, load: read });
    const router = createRouter({
      routes: [
        route("/a", options(0), (child) => [child("/b", options(1), (grandchild) => [grandchild("/c", options(2))])]),
      ],
    });
    const query = ["page=2", ...Array.from({ length: 2000 }, (_, index) => `k${index}=`)].join("&");
    const { state } = await router.load(`/a/b/c?${query}`);
    for (const match of state.matches) {
      expect(match.search).toEqual({ page: "1" });
    }
    expect(levels.map((level) => level.runs())).toEqual([9, 9, 9]);
  });
});
