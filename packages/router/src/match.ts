import { RouterError } from "./errors";
import { joinPatterns, parsePattern, type Segment } from "./pattern";
import type { AnyRoute, StandardResult, StandardSchema } from "./types";

/** A route of the tree with its full pattern. */
export interface Level {
  readonly route: AnyRoute;
  readonly pattern: string;
}

export interface BranchMatch {
  readonly levels: readonly Level[];
  /** Percent-decoded params, as each route's `params` parsed them. */
  readonly params: Readonly<Record<string, unknown>>;
}

/** Everything a router needs from its route tree, compiled once. */
export interface RouteTable {
  readonly match: (pathname: string) => BranchMatch | null;
  /** Parsed segments of every full pattern, layouts included. */
  readonly segmentsOf: ReadonlyMap<string, readonly Segment[]>;
}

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
    if (segment === undefined) {
      node.ends.push({ levels, params, leftover, order, isSplat: false });
      return;
    }
    if (segment.kind === "splat") {
      node.splats.push({ levels, params, leftover, order, isSplat: true });
      return;
    }
    if (segment.kind === "static") {
      let child = node.statics.get(segment.value);
      if (child === undefined) {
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
// does not match the URL.
const parserOf = (route: AnyRoute, names: readonly string[]): ParamsParser | null => {
  const parse = route.options.params as ParamsParser | StandardSchema<object> | undefined;
  if (parse === undefined) {
    return null;
  }
  return (params) => {
    const own = Object.create(null) as Record<string, unknown>;
    for (const name of names) {
      own[name] = params[name];
    }
    if (typeof parse === "function") {
      return parse(own) ?? null;
    }
    const result = parse["~standard"].validate(own);
    if (typeof (result as { then?: unknown }).then === "function") {
      throw new RouterError(
        "router.invalid_route",
        `The params schema of "${route.pattern}" validates asynchronously; it must validate synchronously.`,
      );
    }
    const { issues, value } = result as StandardResult<object>;
    return issues === undefined ? value : null;
  };
};

/** Compiles a route tree, rejecting invalid patterns and routes that would match the same URLs. */
export function compileRoutes(routes: readonly AnyRoute[]): RouteTable {
  const root = createNode();
  let count = 0;
  const segmentsOf = new Map<string, readonly Segment[]>();
  const shapes = new Map<string, string>();
  const parsers = new Map<AnyRoute, ParamsParser>();

  const visit = (route: AnyRoute, parents: readonly Level[]): void => {
    const parentPattern = parents.at(-1)?.pattern ?? "/";
    // Parse the child's own pattern first, so the error names what the developer wrote.
    const own = parsePattern(route.pattern).flatMap((segment) =>
      segment.kind === "param" ? [segment.name] : segment.kind === "splat" ? ["*"] : [],
    );
    const parser = parserOf(route, own);
    if (parser !== null) {
      parsers.set(route, parser);
    }
    if (route.pattern === "/" && parents.length > 0 && route.options.search !== undefined) {
      throw new RouterError(
        "router.invalid_route",
        `The "/" child of "${parentPattern}" has a search function. Put it on "${parentPattern}", which the "/" child shares its URL with.`,
      );
    }
    const pattern = joinPatterns(parentPattern, route.pattern);
    const segments = parsePattern(pattern);
    segmentsOf.set(pattern, segments);
    const levels = [...parents, { route, pattern }];
    const children = route.options.children ?? [];
    if (children.length > 0) {
      for (const child of children) {
        visit(child, levels);
      }
      return;
    }
    const shape = shapeOf(segments);
    const existing = shapes.get(shape);
    if (existing !== undefined) {
      throw new RouterError("router.invalid_route", `Routes "${existing}" and "${pattern}" match the same URLs.`);
    }
    shapes.set(shape, pattern);
    insert(root, segments, levels, count);
    count += 1;
  };
  for (const route of routes) {
    visit(route, []);
  }

  return {
    segmentsOf,
    match(pathname) {
      const raw = pathname.split("/").slice(1);
      if (raw.at(-1) === "") {
        raw.pop();
      }
      const decoded = raw.map(decodeSegment);
      // The routes ending at a node, the one leaving the least unused first, then the first declared among equals,
      // each tried until one whose `params` accept the URL's.
      const resolve = (candidates: (readonly [Terminal, number])[], depth: number): BranchMatch | null => {
        candidates.sort((a, b) => a[1] - b[1] || a[0].order - b[0].order);
        for (const [terminal] of candidates) {
          let params: Record<string, unknown> | null = Object.create(null) as Record<string, unknown>;
          for (const [index, name] of terminal.params) {
            params[name] = decoded[index] ?? "";
          }
          if (terminal.isSplat) {
            params["*"] = raw.slice(depth).join("/");
          }
          for (const level of terminal.levels) {
            const parser = parsers.get(level.route);
            if (parser === undefined) {
              continue;
            }
            const parsed = parser(params);
            if (parsed === null) {
              params = null;
              break;
            }
            params = Object.assign(Object.create(null) as Record<string, unknown>, params, parsed);
          }
          if (params !== null) {
            return { levels: terminal.levels, params };
          }
        }
        return null;
      };
      // Depth first, from the most specific kind of segment to the least: the routes that end at the first node
      // reached share the most specific ranks. A route whose `params` reject the URL's lets the search go on.
      const walk = (node: Node, depth: number): BranchMatch | null => {
        if (depth === raw.length) {
          return resolve(
            [
              ...node.ends.map((terminal) => [terminal, terminal.leftover] as const),
              ...node.splats.map((terminal) => [terminal, terminal.leftover + EMPTY_SPLAT] as const),
            ],
            depth,
          );
        }
        const value = decoded[depth];
        if (value !== null && value !== undefined && value !== "") {
          for (const child of [node.statics.get(value), node.param, node.optional]) {
            const found = child === undefined || child === null ? null : walk(child, depth + 1);
            if (found !== null) {
              return found;
            }
          }
        }
        return resolve(
          node.splats.map((terminal) => [terminal, terminal.leftover] as const),
          depth,
        );
      };
      return walk(root, 0);
    },
  };
}
