import { RouterError } from "./errors";

export type Segment =
  | { readonly kind: "static"; readonly value: string }
  | { readonly kind: "param"; readonly name: string; readonly isOptional: boolean }
  | { readonly kind: "splat" };

const PARAM_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const RESERVED_PARAM_NAMES = new Set(["__proto__", "constructor", "prototype"]);
// Characters with a meaning in a URL or in pattern syntax; a static segment holding one could never match
// the decoded segment it is compared with, or would read as syntax this grammar does not have.
const STATIC_FORBIDDEN = /[?#*%\\]/;
const DOT_SEGMENT = /^\.{1,2}$/;
// Characters `encodeURIComponent` escapes that a path segment may hold as they are, so hrefs stay readable.
const SEGMENT_SAFE_ESCAPES = /%(?:21|24|26|27|28|29|2A|2B|2C|3A|3B|3D|40)/g;

const invalid = (pattern: string, reason: string): RouterError =>
  new RouterError("router.invalid_route", `Route pattern "${pattern}" is not valid: ${reason}.`);

/** Parses a full route pattern, such as `/users/:id`, into segments, rejecting any syntax it does not support. */
export function parsePattern(pattern: string): Segment[] {
  if (!pattern.startsWith("/")) {
    throw invalid(pattern, 'it must start with "/"');
  }
  if (pattern === "/") {
    return [];
  }
  if (pattern.endsWith("/")) {
    throw invalid(pattern, 'only the root pattern "/" may end with "/"');
  }

  const names = new Set<string>();
  const parts = pattern.slice(1).split("/");
  return parts.map((part, index) => {
    if (part === "") {
      throw invalid(pattern, "it has an empty segment");
    }
    if (part === "*") {
      if (index !== parts.length - 1) {
        throw invalid(pattern, '"*" may only be the last segment');
      }
      return { kind: "splat" };
    }
    if (part.startsWith(":")) {
      const isOptional = part.endsWith("?");
      const name = part.slice(1, isOptional ? -1 : undefined);
      if (!PARAM_NAME.test(name)) {
        throw invalid(pattern, `"${part}" is not a param name made of letters, digits, and "_"`);
      }
      if (RESERVED_PARAM_NAMES.has(name)) {
        throw invalid(pattern, `"${name}" is a reserved param name`);
      }
      if (names.has(name)) {
        throw invalid(pattern, `the param "${name}" appears twice`);
      }
      names.add(name);
      return { kind: "param", name, isOptional };
    }
    if (DOT_SEGMENT.test(part)) {
      throw invalid(pattern, `"${part}" is a dot segment`);
    }
    if (STATIC_FORBIDDEN.test(part)) {
      throw invalid(pattern, `"${part}" contains one of ? # * % \\`);
    }
    return { kind: "static", value: part };
  });
}

/** Joins a parent's full pattern with a child's relative one. */
export function joinPatterns(parent: string, child: string): string {
  if (child === "/") {
    return parent;
  }
  if (parent === "/") {
    return child;
  }
  return parent + child;
}

export const encodeSegment = (value: string): string =>
  encodeURIComponent(value).replace(SEGMENT_SAFE_ESCAPES, decodeURIComponent);

// A URL parser reads ".", "..", and their percent-encoded spellings, such as "%2e" and ".%2E", as dot
// segments, so each of them would move the href to another path.
const isDotSegment = (segment: string): boolean => DOT_SEGMENT.test(segment.replace(/%2e/gi, "."));

const invalidTarget = (pattern: string, reason: string): RouterError =>
  new RouterError("router.invalid_target", `Cannot build a path for "${pattern}": ${reason}.`);

/**
 * Builds an app-local pathname from parsed segments and param values. A splat value is inserted as it is,
 * because it is already a URL path, as matching exposes it.
 */
export function buildPathname(
  pattern: string,
  segments: readonly Segment[],
  params: Readonly<Record<string, unknown>>,
): string {
  let pathname = "";
  for (const segment of segments) {
    if (segment.kind === "static") {
      pathname += `/${encodeSegment(segment.value)}`;
      continue;
    }
    const name = segment.kind === "splat" ? "*" : segment.name;
    const value = Object.hasOwn(params, name) ? params[name] : undefined;
    if (value === undefined || value === "") {
      if (segment.kind === "param" && !segment.isOptional) {
        throw invalidTarget(pattern, `the param "${name}" is empty`);
      }
      continue;
    }
    if (segment.kind === "param") {
      // A value a route's `params` parsed, such as a number or a `Date`, is written back as a URL holds it.
      const text =
        typeof value === "number"
          ? Number.isFinite(value)
            ? String(value)
            : null
          : typeof value === "bigint" || typeof value === "boolean"
            ? String(value)
            : typeof value === "object" && typeof (value as { toJSON?: unknown }).toJSON === "function"
              ? (value as { toJSON: () => unknown }).toJSON()
              : value;
      if (typeof text !== "string") {
        throw invalidTarget(pattern, `the param "${name}" is not a string, a finite number, or a value with toJSON()`);
      }
      if (text === "") {
        if (!segment.isOptional) {
          throw invalidTarget(pattern, `the param "${name}" is empty`);
        }
        continue;
      }
      if (DOT_SEGMENT.test(text)) {
        throw invalidTarget(pattern, `the param "${name}" is a dot segment`);
      }
      try {
        pathname += `/${encodeSegment(text)}`;
      } catch {
        // `encodeURIComponent` throws a URIError for a lone surrogate.
        throw invalidTarget(pattern, `the param "${name}" is not well-formed UTF-16`);
      }
      continue;
    }
    if (typeof value !== "string") {
      throw invalidTarget(pattern, `the param "${name}" is not a string`);
    }
    const parts = value.split("/");
    // The URL parser drops tabs and newlines, so ".\t." would become a dot segment after this check.
    if (/[?#\\\t\n\r]/.test(value) || parts.some((part) => part === "" || isDotSegment(part))) {
      throw invalidTarget(
        pattern,
        'the "*" param is not a relative path without empty or dot segments, "?", "#", "\\", tabs, or newlines',
      );
    }
    pathname += `/${value}`;
  }
  return pathname === "" ? "/" : pathname;
}

type Segments<P extends string> = P extends `/${infer Head}/${infer Rest}`
  ? Head | Segments<`/${Rest}`>
  : P extends `/${infer Last}`
    ? Last
    : never;

type RequiredName<S> = S extends `:${infer Name}` ? (Name extends `${string}?` ? never : Name) : never;
type OptionalName<S> = S extends `:${infer Name}?` ? Name : never;

type Simplify<T> = { [K in keyof T]: T[K] } & {};

/** Param values a match exposes for a pattern: optional params may be `undefined`, and `*` is always a string. */
export type PathParams<P extends string> = string extends P
  ? Readonly<Record<string, string | undefined>>
  : Simplify<
      { readonly [K in RequiredName<Segments<P>>]: string } & {
        readonly [K in OptionalName<Segments<P>>]: string | undefined;
      } & ("*" extends Segments<P> ? { readonly "*": string } : unknown)
    >;

/**
 * Param values accepted to build a path for a pattern: optional params and `*` may be left out, and a
 * named param may be a finite number, written as its decimal string.
 */
export type PathParamsInput<P extends string> = string extends P
  ? Readonly<Record<string, string | number | undefined> & { "*"?: string | undefined }>
  : Simplify<
      { readonly [K in RequiredName<Segments<P>>]: string | number } & {
        readonly [K in OptionalName<Segments<P>>]?: string | number | undefined;
      } & ("*" extends Segments<P> ? { readonly "*"?: string | undefined } : unknown)
    >;

/** Whether building a path for the pattern needs at least one param. */
export type HasRequiredParams<P extends string> = string extends P
  ? false
  : [RequiredName<Segments<P>>] extends [never]
    ? false
    : true;

/** The full pattern of a child route, as {@link joinPatterns} builds it. */
export type JoinPatterns<Parent extends string, Child extends string> = Parent extends ""
  ? Child
  : Child extends "/"
    ? Parent
    : Parent extends "/"
      ? Child
      : `${Parent}${Child}`;
