import { invalidRoute } from "./errors";
import { isThenable, type BranchMatch, type Level, type RouteTable } from "./internal";
import { joinPatterns, paramNames, parsePattern, type Segment } from "./pattern";
import { isGroup } from "./route";
import type { AnyRoute, StandardResult, StandardSchema } from "./types";

export type { BranchMatch, Level, RouteTable } from "./internal";

/**
 * A route without children, reached through the tree with each optional param either filled or left empty.
 * `params` names the URL segment each param takes, by index.
 */
interface Terminal {
  readonly levels: readonly Level[];
  readonly params: readonly (readonly [index: number, name: string])[];
  /** What the route leaves unused: 1 for each empty optional param, 2 for an empty splat. */
  readonly leftover: number;
  /** Declaration order, which settles a tie. */
  readonly order: number;
  /** Whether the route ends in a splat, which takes the rest of the URL. */
  readonly isSplat: boolean;
}

/**
 * A node of the segment tree, standing for the URL segments consumed so far. Its children are tried from the
 * most specific kind of segment to the least, so the first node where a route ends is the best match.
 */
interface Node {
  readonly statics: Map<string, Node>;
  param: Node | null;
  optional: Node | null;
  /** Routes that end here. */
  readonly ends: Terminal[];
  /** Routes whose splat takes the rest of the URL from here. */
  readonly splats: Terminal[];
}

const nullDict = (): Record<string, unknown> => Object.create(null) as Record<string, unknown>;

const createNode = (): Node => ({ statics: new Map(), param: null, optional: null, ends: [], splats: [] });

// What an empty optional param and an empty splat leave unused: nothing beats an empty optional, which beats an
// empty splat.
const EMPTY_OPTIONAL = 1;
const EMPTY_SPLAT = 2;

const shapeOf = (segments: readonly Segment[]): string =>
  segments
    .map((segment) => {
      if (segment.kind === "static") {
        return `/${segment.value}`;
      }
      if (segment.kind === "splat") {
        return "/*";
      }
      return segment.isOptional ? "/:?" : "/:";
    })
    .join("");

// Adds a route to the tree once for each way of filling its optional params.
const insert = (root: Node, segments: readonly Segment[], levels: readonly Level[], order: number): void => {
  const visit = (
    node: Node,
    index: number,
    depth: number,
    params: readonly (readonly [number, string])[],
    leftover: number,
  ): void => {
    const segment = segments[index];
    if (!segment) {
      node.ends.push({ levels, params, leftover, order, isSplat: false });
      return;
    }
    if (segment.kind === "splat") {
      node.splats.push({ levels, params, leftover, order, isSplat: true });
      return;
    }
    if (segment.kind === "static") {
      let child = node.statics.get(segment.value);
      if (!child) {
        child = createNode();
        node.statics.set(segment.value, child);
      }
      visit(child, index + 1, depth + 1, params, leftover);
      return;
    }
    const filled = [...params, [depth, segment.name] as const];
    if (segment.isOptional) {
      node.optional ??= createNode();
      visit(node.optional, index + 1, depth + 1, filled, leftover);
      visit(node, index + 1, depth, params, leftover + EMPTY_OPTIONAL);
      return;
    }
    node.param ??= createNode();
    visit(node.param, index + 1, depth + 1, filled, leftover);
  };
  visit(root, 0, 0, [], 0);
};

const decodeSegment = (segment: string): string | null => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
};

type ParamsParser = (params: Readonly<Record<string, unknown>>) => object | null;

// The params a route's `params` option reads from its own pattern's, or `null` when it rejects them, so the route
// does not match the URL. A parser that throws, such as `BigInt("abc")`, rejects them too: the URL is input, and
// matching never throws on one.
const parserOf = (route: AnyRoute, names: readonly string[]): ParamsParser | null => {
  if (isGroup(route)) {
    return null;
  }
  const parse = route.options.params as ParamsParser | StandardSchema<object> | undefined;
  if (parse === undefined) {
    return null;
  }
  return (params) => {
    const own = nullDict();
    for (const name of names) {
      own[name] = params[name];
    }
    if (typeof parse === "function") {
      try {
        return parse(own) ?? null;
      } catch {
        return null;
      }
    }
    let result: ReturnType<(typeof parse)["~standard"]["validate"]>;
    try {
      result = parse["~standard"].validate(own);
    } catch {
      return null;
    }
    if (isThenable(result)) {
      throw invalidRoute(
        `The params schema of "${route.pattern}" validates asynchronously; it must validate synchronously.`,
      );
    }
    const { issues, value } = result as StandardResult<object>;
    return issues === undefined ? value : null;
  };
};

/** Compiles a route tree, rejecting invalid patterns, routes that would match the same URLs, and duplicate groups. */
export function compileRoutes(routes: readonly AnyRoute[]): RouteTable {
  const root = createNode();
  let count = 0;
  const segmentsOf = new Map<string, readonly Segment[]>();
  const shapes = new Map<string, string>();
  // By level id, since a route object mounted twice has a parser per occurrence.
  const parsers = new Map<number, ParamsParser>();
  const levels: Level[] = [];
  const ends: number[] = [];
  const byPattern = new Map<string, Level[]>();
  const groups = new Set<string>();

  const visit = (route: AnyRoute, parents: readonly Level[]): void => {
    const parentPath = parents.at(-1)?.path ?? "/";
    const id = levels.length;
    let level: Level;
    if (isGroup(route)) {
      if (groups.has(route.pattern)) {
        throw invalidRoute(`Two groups are named "${route.pattern.slice(1, -1)}".`);
      }
      groups.add(route.pattern);
      level = { route, path: parentPath, pattern: route.pattern, id };
    } else {
      // Parse the child's own pattern first, so the error names what the developer wrote.
      const parser = parserOf(route, paramNames(parsePattern(route.pattern)));
      if (parser) {
        parsers.set(id, parser);
      }
      if (route.pattern === "/" && parents.length > 0 && route.options.search !== undefined) {
        throw invalidRoute(
          `The "/" child of "${parentPath}" has a search function. Put it on "${parentPath}", which the "/" child shares its URL with.`,
        );
      }
      const path = joinPatterns(parentPath, route.pattern);
      segmentsOf.set(path, parsePattern(path));
      level = { route, path, pattern: path, id };
    }
    levels.push(level);
    const same = byPattern.get(level.pattern);
    if (same === undefined) {
      byPattern.set(level.pattern, [level]);
    } else {
      same.push(level);
    }
    const branch = [...parents, level];
    const children = route.options.children ?? [];
    for (const child of children) {
      visit(child, branch);
    }
    // Children are contiguous in traversal order. Function params use this range to distinguish siblings.
    ends[id] = levels.length;
    if (children.length > 0) {
      return;
    }
    if (isGroup(route)) {
      throw invalidRoute(`Group "${route.pattern.slice(1, -1)}" has no routes.`);
    }
    const segments = segmentsOf.get(level.path) ?? [];
    const shape = shapeOf(segments);
    const existing = shapes.get(shape);
    if (existing !== undefined) {
      throw invalidRoute(`Routes "${existing}" and "${level.path}" match the same URLs.`);
    }
    shapes.set(shape, level.path);
    insert(root, segments, branch, count);
    count += 1;
  };
  for (const route of routes) {
    visit(route, []);
  }

  return {
    segmentsOf,
    levels,
    ends,
    levelsOf: (pattern) => byPattern.get(pattern) ?? [],
    match(pathname, skip) {
      const raw = pathname.split("/").slice(1);
      if (raw.at(-1) === "") {
        raw.pop();
      }
      const decoded = raw.map(decodeSegment);
      // The routes ending at a node, the one leaving the least unused first, then the first declared among equals,
      // each tried until one whose `params` accept the URL's.
      const resolve = (candidates: Terminal[], depth: number, atEnd = false): BranchMatch | null => {
        if (candidates.length > 1) {
          const score = (terminal: Terminal) => terminal.leftover + (atEnd && terminal.isSplat ? EMPTY_SPLAT : 0);
          candidates.sort((a, b) => score(a) - score(b) || a.order - b.order);
        }
        for (const terminal of candidates) {
          if (skip && terminal.levels.some((level) => skip.has(level.id))) {
            continue;
          }
          let params: Record<string, unknown> | null = nullDict();
          for (const [index, name] of terminal.params) {
            params[name] = decoded[index] ?? "";
          }
          if (terminal.isSplat) {
            // Without empty segments, as `/files//x`, and with a "%" that starts no escape encoded, as the browser
            // keeps `/files/100%`, so the value is one a link can build again.
            params["*"] = raw
              .slice(depth)
              .filter(Boolean)
              .join("/")
              .replace(/%(?![\da-f]{2})/gi, "%25");
          }
          for (const level of terminal.levels) {
            const parser = parsers.get(level.id);
            if (!parser) {
              continue;
            }
            const parsed = parser(params);
            if (parsed === null) {
              params = null;
              break;
            }
            params = Object.assign(nullDict(), params, parsed);
          }
          if (params) {
            return { levels: terminal.levels, params };
          }
        }
        return null;
      };
      // Depth first, from the most specific kind of segment to the least: the routes that end at the first node
      // reached share the most specific ranks. A route whose `params` reject the URL's lets the search go on.
      const walk = (node: Node | null | undefined, depth: number): BranchMatch | null => {
        if (!node) {
          return null;
        }
        if (depth === raw.length) {
          return resolve([...node.ends, ...node.splats], depth, true);
        }
        const value = decoded[depth];
        const found = value
          ? (walk(node.statics.get(value), depth + 1) ?? walk(node.param, depth + 1) ?? walk(node.optional, depth + 1))
          : null;
        return found ?? resolve([...node.splats], depth);
      };
      return walk(root, 0);
    },
  };
}

// Everything compiling a tree reads, in order: its routes, child arrays, and the options compiling reads from them.
// Options are mutable objects, so each one compiling reads is listed, not only the object holding it.
const partsOf = (routes: readonly AnyRoute[], parts: unknown[] = []): unknown[] => {
  parts.push(routes, routes.length);
  for (const route of routes) {
    const { options } = route;
    parts.push(route, route.pattern, options, options.children, options.params, options.search);
    if (options.children) {
      partsOf(options.children, parts);
    }
  }
  return parts;
};

const compiled = new WeakMap<readonly AnyRoute[], { readonly parts: unknown[]; readonly table: RouteTable }>();

/**
 * {@link compileRoutes}, compiled once per route array, so a server that builds a router per request does not
 * compile the same tree each time. An array changed since, or a route in it, is compiled again.
 */
export function routeTableOf(routes: readonly AnyRoute[]): RouteTable {
  const parts = partsOf(routes);
  const cached = compiled.get(routes);
  if (cached && cached.parts.length === parts.length && cached.parts.every((part, index) => part === parts[index])) {
    return cached.table;
  }
  const table = compileRoutes(routes);
  compiled.set(routes, { parts, table });
  return table;
}
