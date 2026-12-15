import { describe, expect, it } from "vitest";

import { createRouter, route } from "./router";
import type { StandardSchema } from "./types";

type Issue = { readonly message: string; readonly path?: readonly PropertyKey[] };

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
