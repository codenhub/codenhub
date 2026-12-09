import { createRequire } from "node:module";
import path from "node:path";

/* The compiler a consumer's Tailwind runs, for the tests that compile `/tw` as
   a consumer does. It is the `@tailwindcss/node` that `@tailwindcss/cli`
   depends on, not the package's own: `@tailwindcss/node` pins `tailwindcss`
   exactly, so the catalog's copy compiles with the catalog's Tailwind even
   when the Tailwind workflow installs another release beside it, and a
   compiler change between the two would pass unseen. The CLI moves with the
   `tailwindcss` that workflow installs and brings the `@tailwindcss/node` of
   its own release.

   It is loaded through `require` from the CLI's own location, since an
   `import` resolves from this file. The specifier is not one TypeScript
   resolves: `@tailwindcss/node` 4.3.4 publishes declarations that import
   files it does not ship (`./ast`, `./compile`, and five more), so a typed
   import fails the typecheck with TS2307, and its `Polyfills` is an ambient
   const enum, which `isolatedModules` rejects. The types below cover the
   calls the tests make. */
type TailwindNode = {
  compile(
    css: string,
    options: {
      base: string;
      from: string;
      polyfills: number;
      onDependency(path: string): void;
      customCssResolver?(id: string): Promise<string | undefined>;
    },
  ): Promise<{ build(candidates: string[]): string }>;
  optimize(css: string, options: { minify: boolean }): { code: string };
  __unstable__loadDesignSystem(css: string, options: { base: string }): Promise<DesignSystem>;
};

/* The calls the tests make on the design system Tailwind sorts and prints candidates with. */
export type DesignSystem = {
  candidatesToCss(candidates: string[]): (string | null)[];
  getClassOrder(classes: string[]): [string, bigint | null][];
};

const requireFromCli = createRequire(import.meta.resolve("@tailwindcss/cli/package.json"));

export const {
  compile,
  optimize,
  __unstable__loadDesignSystem: loadDesignSystem,
} = requireFromCli("@tailwindcss/node") as TailwindNode;

/* The compiler the package is built with, the catalog's pinned release, for
   the tests that hold what the build wrote rather than what a consumer's
   Tailwind writes. Releases minify differently: 4.3.2 merges
   `.focus\:interactive:focus` into `.focus\:hoverable:focus`, which 4.3.4
   writes apart, so shipped bytes match only the release that wrote them.
   `@import "tailwindcss"` in `/tw` resolves from this package, which the
   Tailwind workflow moves to another release, so it is pointed at the pinned
   release's own, as `scripts/build-utilities.mjs` does. */
const requireHere = createRequire(import.meta.url);
const requirePinned = createRequire(requireHere.resolve("@tailwindcss/node"));
const pinnedNode = requireHere("@tailwindcss/node") as TailwindNode;
const pinnedRoot = path.dirname(requirePinned.resolve("tailwindcss/package.json"));

export const pinned: Pick<TailwindNode, "compile" | "optimize"> = {
  compile: (css, options) =>
    pinnedNode.compile(css, {
      ...options,
      async customCssResolver(id) {
        if (id === "tailwindcss") {
          return path.join(pinnedRoot, "index.css");
        }

        return id.startsWith("tailwindcss/") ? path.join(pinnedRoot, id.slice("tailwindcss/".length)) : undefined;
      },
    }),
  optimize: pinnedNode.optimize,
};

/* What the compiled build does to Tailwind's output that Tailwind does not:
   drop the selectors no element can match (`scripts/lib/never-match.mjs`),
   such as the `:where(.btn:not(.btn,…))` a utility carries for the classes
   that compose it. The build's own module, untyped JavaScript. */
const neverMatchSpecifier = "../../scripts/lib/never-match.mjs";

export const { canNeverMatch, dropNeverMatching } = (await import(neverMatchSpecifier)) as {
  canNeverMatch(selector: string): boolean;
  dropNeverMatching(css: string): string;
};

// `Polyfills` in `@tailwindcss/node`.
export const POLYFILLS_NONE = 0;
export const POLYFILLS_ALL = 3;
