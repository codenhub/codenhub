import { readFileSync } from "node:fs";
import { join, posix } from "node:path";

import type { WorkspacePackage } from "../workspace/discover.ts";
import { rememberList, type SourceState } from "./source-state.ts";

const SOURCE = "packages/tools/src";

/** Files whose imports are read. Another kind that names the tooling, such as a page, only describes it. */
const MODULE = /\.(?:astro|svelte|[cm]?[jt]sx?)$/;

/** The modules of `hub` that run a package's script, by the scripts whose results they decide. */
const RUNNERS: readonly { matches: RegExp; module: string }[] = [
  { matches: /^check:reference$/, module: "checks/reference-rules.ts" },
  { matches: /^check:size$/, module: "checks/size-rules.ts" },
  { matches: /^typecheck$/, module: "commands/typecheck-command.ts" },
  { matches: /^(?!check:)/, module: "commands/script-command.ts" },
];

/** Every way a module names another by path: `import … from`, `export … from`, `import "…"`, and `import("…")`. */
const RELATIVE_IMPORT = /(?:\bfrom|\bimport)\s*\(?\s*"(\.{1,2}\/[^"]+)"/g;

function followImports(entries: readonly string[], root: string, state: SourceState): string[] {
  const found = new Set<string>();
  const follow = (path: string): void => {
    if (found.has(path) || !state.has(path)) {
      return;
    }
    found.add(path);
    for (const [, specifier] of readFileSync(join(root, path), "utf8").matchAll(RELATIVE_IMPORT)) {
      follow(posix.join(posix.dirname(path), specifier as string));
    }
  };
  entries.forEach(follow);
  return [...found];
}

/**
 * Lists the modules of `hub` that decide the result of a script: the one that runs it and everything
 * that imports. The rest of `hub`, such as another rule or the release commands, cannot change what
 * `vitest run` finds, so a change to it leaves the results of earlier runs standing.
 * @param script Script name, or the name `hub` remembers a check of its own by.
 * @param root Absolute repository root.
 * @param state Files of the working tree.
 * @returns Repository-relative paths, empty in a repository without `hub`'s source.
 * @throws When no module is known to run the script, whose result could then go stale unnoticed.
 */
export function listRunnerModules(script: string, root: string, state: SourceState): readonly string[] {
  const runner = RUNNERS.find(({ matches }) => matches.test(script));
  if (runner === undefined) {
    throw new Error(`No module is recorded as running ${script}.`);
  }
  return rememberList(state, `runner ${runner.module}`, () =>
    followImports([`${SOURCE}/${runner.module}`], root, state),
  );
}

/**
 * Lists the modules of `hub` a package's own code imports, as a generator script does, and
 * everything they import. Most packages that depend on `hub` use one helper of it.
 * @param importer Package that depends on `hub`.
 * @param tools `hub`'s package.
 * @param root Absolute repository root.
 * @param state Files of the working tree.
 * @returns Repository-relative paths.
 * @throws When the package imports an entry `hub` does not export as a module of its own.
 */
export function listImportedModules(
  importer: WorkspacePackage,
  tools: WorkspacePackage,
  root: string,
  state: SourceState,
): readonly string[] {
  const entries = tools.manifest.exports as Record<string, unknown> | undefined;
  const specifier = new RegExp(`["']${tools.name}(/[^"']*)?["']`, "g");
  return rememberList(state, `imported ${importer.location}`, () => {
    const imported = new Set<string>();
    for (const path of state.keys()) {
      if (path.startsWith(`${importer.location}/`) && MODULE.test(path)) {
        for (const [, subpath = ""] of readFileSync(join(root, path), "utf8").matchAll(specifier)) {
          imported.add(`.${subpath}`);
        }
      }
    }
    return followImports(
      // A name alone is no import: `hub` has no main entry, but tests and pages mention the package.
      [...imported]
        .filter((subpath) => subpath !== "." || entries?.["."] !== undefined)
        .map((subpath) => {
          const target = entries?.[subpath];
          if (typeof target !== "string") {
            throw new Error(`${importer.name} imports ${subpath} of ${tools.name}, which names no module for it.`);
          }
          return posix.join(tools.location, target);
        }),
      root,
      state,
    );
  });
}
