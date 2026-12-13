import { RouterError } from "./errors";
import { joinPatterns, parsePattern, type Segment } from "./pattern";
import type { AnyRoute } from "./types";

/** A route of the tree with its full pattern. */
export interface Level {
  readonly route: AnyRoute;
  readonly pattern: string;
}

/** A path from the root of the tree to a route without children: the unit that matches a URL. */
interface Branch {
  readonly levels: readonly Level[];
  readonly segments: readonly Segment[];
}

export interface BranchMatch {
  readonly levels: readonly Level[];
  readonly params: Readonly<Record<string, string>>;
}

/** Everything a router needs from its route tree, compiled once. */
export interface RouteTable {
  readonly match: (pathname: string) => BranchMatch | null;
  /** Parsed segments of every full pattern, layouts included. */
  readonly segmentsOf: ReadonlyMap<string, readonly Segment[]>;
  /** The route chain of every full pattern, down to the `"/"` child that shares a layout's pattern. */
  readonly levelsOf: ReadonlyMap<string, readonly Level[]>;
}

// Lower ranks win: a static segment is more specific than a param, which is more specific than an optional
// param, which is more specific than a splat.
const RANK = { static: 0, param: 1, optional: 2, splat: 3 } as const;
// What a branch leaves unused at the end of the URL: nothing beats an empty optional, which beats an empty splat.
const LEFTOVER = { optional: 1, splat: 2 } as const;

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

/** Compiles a route tree, rejecting invalid patterns and routes that would match the same URLs. */
export function compileRoutes(routes: readonly AnyRoute[]): RouteTable {
  const branches: Branch[] = [];
  const segmentsOf = new Map<string, readonly Segment[]>();
  const levelsOf = new Map<string, readonly Level[]>();
  const shapes = new Map<string, string>();

  const visit = (route: AnyRoute, parents: readonly Level[]): void => {
    const parentPattern = parents.at(-1)?.pattern ?? "/";
    // Parse the child's own pattern first, so the error names what the developer wrote.
    parsePattern(route.pattern);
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
    levelsOf.set(pattern, levels);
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
    branches.push({ levels, segments });
  };
  for (const route of routes) {
    visit(route, []);
  }

  return {
    segmentsOf,
    levelsOf,
    match(pathname) {
      const raw = pathname.split("/").slice(1);
      if (raw.at(-1) === "") {
        raw.pop();
      }
      const decoded = raw.map(decodeSegment);
      let best: { branch: Branch; result: Attempt } | null = null;
      for (const branch of branches) {
        const result = matchSegments(branch.segments, raw, decoded);
        if (result !== null && (best === null || compare(result, best.result) < 0)) {
          best = { branch, result };
        }
      }
      if (best === null) {
        return null;
      }
      return { levels: best.branch.levels, params: best.result.params };
    },
  };
}

const decodeSegment = (segment: string): string | null => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
};

interface Attempt {
  readonly params: Record<string, string>;
  readonly ranks: readonly number[];
  readonly leftover: number;
}

const compare = (a: Attempt, b: Attempt): number => {
  const length = Math.min(a.ranks.length, b.ranks.length);
  for (let index = 0; index < length; index += 1) {
    const difference = (a.ranks[index] ?? 0) - (b.ranks[index] ?? 0);
    if (difference !== 0) {
      return difference;
    }
  }
  // Both branches consumed every URL segment, so the ranks have the same length; compare what was left.
  return a.leftover - b.leftover;
};

/**
 * Matches URL segments against a pattern, trying an optional param both filled and empty. The most specific
 * of the successful attempts wins, so `/:lang?/about` matches `/about` with `lang` empty.
 */
function matchSegments(
  segments: readonly Segment[],
  raw: readonly string[],
  decoded: readonly (string | null)[],
): Attempt | null {
  const attempt = (s: number, u: number): Attempt | null => {
    const segment = segments[s];
    if (segment === undefined) {
      return u === raw.length
        ? { params: Object.create(null) as Record<string, string>, ranks: [], leftover: 0 }
        : null;
    }
    if (segment.kind === "splat") {
      const params = Object.create(null) as Record<string, string>;
      params["*"] = raw.slice(u).join("/");
      const rest = raw.length - u;
      return {
        params,
        ranks: Array.from({ length: rest }, () => RANK.splat),
        leftover: rest === 0 ? LEFTOVER.splat : 0,
      };
    }
    const value = decoded[u];
    const filled = (rank: number): Attempt | null => {
      if (value === undefined || value === null || value === "") {
        return null;
      }
      if (segment.kind === "static" && segment.value !== value) {
        return null;
      }
      const next = attempt(s + 1, u + 1);
      if (next === null) {
        return null;
      }
      if (segment.kind === "param") {
        next.params[segment.name] = value;
      }
      return { params: next.params, ranks: [rank, ...next.ranks], leftover: next.leftover };
    };
    if (segment.kind === "static") {
      return filled(RANK.static);
    }
    if (!segment.isOptional) {
      return filled(RANK.param);
    }
    const withValue = filled(RANK.optional);
    const empty = attempt(s + 1, u);
    const skipped = empty === null ? null : { ...empty, leftover: empty.leftover + LEFTOVER.optional };
    if (withValue === null) {
      return skipped;
    }
    if (skipped === null) {
      return withValue;
    }
    return compare(withValue, skipped) <= 0 ? withValue : skipped;
  };
  return attempt(0, 0);
}
