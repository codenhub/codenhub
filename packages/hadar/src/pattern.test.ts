import { describe, expect, it } from "vitest";

import { RouterError } from "./errors";
import { buildPathname, joinPatterns, parsePattern } from "./pattern";

const errorOf = (run: () => unknown): RouterError => {
  try {
    run();
  } catch (error) {
    if (error instanceof RouterError) {
      return error;
    }
    throw error;
  }
  throw new Error("Expected a RouterError.");
};

describe("parsePattern", () => {
  it("parses static segments, params, optional params, and a trailing splat", () => {
    expect(parsePattern("/users/:id/:tab?/*")).toEqual([
      { kind: "static", value: "users" },
      { kind: "param", name: "id", isOptional: false },
      { kind: "param", name: "tab", isOptional: true },
      { kind: "splat" },
    ]);
  });

  it("parses the root pattern as no segments", () => {
    expect(parsePattern("/")).toEqual([]);
  });

  it.each([
    ["users", 'it must start with "/"'],
    ["", 'it must start with "/"'],
    ["/users/", 'only the root pattern "/" may end with "/"'],
    ["/users//posts", "it has an empty segment"],
    ["/*/posts", '"*" may only be the last segment'],
    ["/files*", '"files*" contains one of ? # * % \\'],
    ["/:", '":" is not a param name made of letters, digits, and "_"'],
    ["/:1st", '":1st" is not a param name made of letters, digits, and "_"'],
    ["/:user-id", '":user-id" is not a param name made of letters, digits, and "_"'],
    ["/:id??", '":id??" is not a param name made of letters, digits, and "_"'],
    ["/:__proto__", '"__proto__" is a reserved param name'],
    ["/:constructor", '"constructor" is a reserved param name'],
    ["/:prototype", '"prototype" is a reserved param name'],
    ["/:id/x/:id", 'the param "id" appears twice'],
    ["/.", '"." is a dot segment'],
    ["/..", '".." is a dot segment'],
    ["/search?q", '"search?q" contains one of ? # * % \\'],
    ["/a#b", '"a#b" contains one of ? # * % \\'],
    ["/caf%C3%A9", '"caf%C3%A9" contains one of ? # * % \\'],
    ["/a\\b", '"a\\b" contains one of ? # * % \\'],
  ])("rejects %j: %s", (pattern, reason) => {
    const error = errorOf(() => parsePattern(pattern));
    expect(error.code).toBe("router.invalid_route");
    expect(error.message).toBe(`Route pattern "${pattern}" is not valid: ${reason}.`);
  });
});

describe("joinPatterns", () => {
  it.each([
    ["/users", "/:id", "/users/:id"],
    ["/users", "/", "/users"],
    ["/", "/about", "/about"],
    ["/", "/", "/"],
  ])("joins %j and %j as %j", (parent, child, full) => {
    expect(joinPatterns(parent, child)).toBe(full);
  });
});

describe("buildPathname", () => {
  const build = (pattern: string, params: Record<string, unknown> = {}): string =>
    buildPathname(pattern, parsePattern(pattern), params);

  it("fills params, encoding what a path segment cannot hold", () => {
    expect(build("/users/:id", { id: "a b/c?d#é" })).toBe("/users/a%20b%2Fc%3Fd%23%C3%A9");
  });

  it("keeps characters a path segment may hold readable", () => {
    expect(build("/users/:id", { id: "@me:1+2,3;x=y!$&'()*" })).toBe("/users/@me:1+2,3;x=y!$&'()*");
  });

  it("encodes static segments", () => {
    expect(build("/café")).toBe("/caf%C3%A9");
  });

  it("leaves out an optional param that is undefined or empty", () => {
    expect(build("/:lang?/about", {})).toBe("/about");
    expect(build("/:lang?/about", { lang: "" })).toBe("/about");
    expect(build("/:lang?/about", { lang: "pt" })).toBe("/pt/about");
  });

  it("builds the root pathname when every segment is left out", () => {
    expect(build("/:lang?")).toBe("/");
    expect(build("/")).toBe("/");
  });

  it("inserts a splat value as the path it already is", () => {
    expect(build("/files/*", { "*": "docs/a%20b.txt" })).toBe("/files/docs/a%20b.txt");
    expect(build("/files/*", {})).toBe("/files");
  });

  it("writes a number param as its decimal string", () => {
    expect(build("/users/:id/:page?", { id: 42, page: -1.5 })).toBe("/users/42/-1.5");
    expect(build("/users/:id", { id: 0 })).toBe("/users/0");
    expect(build("/users/:id", { id: true })).toBe("/users/true");
    expect(build("/users/:id", { id: 10n })).toBe("/users/10");
    expect(build("/days/:day", { day: new Date("2026-01-02T00:00:00Z") })).toBe("/days/2026-01-02T00:00:00.000Z");
  });

  it("ignores params the pattern does not name, including inherited keys", () => {
    expect(build("/users/:id", { id: "1", other: "2" })).toBe("/users/1");
    expect(() => build("/:toString")).toThrow(RouterError);
  });

  it.each([
    ["/users/:id", {}, 'the param "id" is empty'],
    ["/users/:id", { id: "" }, 'the param "id" is empty'],
    ["/users/:id", { id: Number.NaN }, 'the param "id" is not a string, a finite number, or a value with toJSON()'],
    [
      "/users/:id",
      { id: Number.POSITIVE_INFINITY },
      'the param "id" is not a string, a finite number, or a value with toJSON()',
    ],
    ["/users/:id", { id: null }, 'the param "id" is not a string, a finite number, or a value with toJSON()'],
    ["/users/:id", { id: "." }, 'the param "id" is a dot segment'],
    ["/users/:id", { id: ".." }, 'the param "id" is a dot segment'],
  ])("rejects %j with %j: %s", (pattern, params, reason) => {
    const error = errorOf(() => build(pattern, params));
    expect(error.code).toBe("router.invalid_target");
    expect(error.message).toBe(`Cannot build a path for "${pattern}": ${reason}.`);
  });

  it.each(["/a", "a/", "a//b", ".", "..", "a/../b", "%2e", "%2E%2e", ".%2E", "%2e.", "a?b", "a#b", "a\\b"])(
    "rejects the splat value %j",
    (value) => {
      const error = errorOf(() => build("/files/*", { "*": value }));
      expect(error.code).toBe("router.invalid_target");
    },
  );

  // A splat value is an encoded path, so a "%" that starts no escape is text the caller forgot to encode.
  it.each(["100% done.md", "%", "a%", "a%2", "a%2/b", "a%zz", "%g0", "a/%/b"])(
    "rejects the splat value %j, whose % starts no escape",
    (value) => {
      const error = errorOf(() => build("/files/*", { "*": value }));
      expect(error.code).toBe("router.invalid_target");
      expect(error.message).toBe(
        'Cannot build a path for "/files/*": the "*" param holds a "%" not followed by two hex digits; encode each part with encodeURIComponent.',
      );
    },
  );

  it.each(["a%2Fb", "%E2%9C%93.txt", "%aF", "100%25%20done.md"])(
    "accepts the escapes in the splat value %j",
    (value) => {
      expect(build("/files/*", { "*": value })).toBe(`/files/${value}`);
    },
  );

  // The URL parser strips spaces and C0 controls from the end of a URL, so these would end in a dot segment.
  it.each([
    ["..\u0000", "..%00"],
    ["..\u0001", "..%01"],
    ["..\u000b", "..%0B"],
    ["..\u001f", "..%1F"],
    [".. ", "..%20"],
    [". ", ".%20"],
    ["a/.. ", "a/..%20"],
    [".. /b", "..%20/b"],
    ["a b", "a%20b"],
  ])("percent-encodes spaces and C0 controls in the splat value %j", (value, encoded) => {
    const pathname = build("/files/*", { "*": value });
    expect(pathname).toBe(`/files/${encoded}`);
    expect(new URL(pathname, "https://app.test").pathname).toBe(`/files/${encoded}`);
    expect(decodeURIComponent(encoded)).toBe(value);
  });

  it("builds splat values no URL parser reads as another path", () => {
    // The rejected dot-segment spellings above are the ones the URL parser resolves; check that it does.
    for (const value of ["%2e", "%2E%2e", ".%2E", "%2e."]) {
      expect(new URL(`/files/${value}/x`, "https://app.test").pathname).not.toBe(`/files/${value}/x`);
    }
    expect(new URL(`${build("/files/*", { "*": "a.b/%2ex" })}`, "https://app.test").pathname).toBe("/files/a.b/%2ex");
  });
});
