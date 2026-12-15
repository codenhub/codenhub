import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";

import { attributeBytes, BUNDLER, bundleConsumer, importSets } from "@codenhub/optimizer/measurement";
import type { OutputChunk, Plugin } from "rolldown";

import { withBuildLock } from "../process/build-lock.ts";
import { execute } from "../process/execute.ts";
import type { WorkspacePackage } from "../workspace/discover.ts";
import type { SizeCheck } from "./readiness.ts";
import { readSizeImports } from "./size-imports.ts";
import {
  compareSizeReports,
  listMeasuredEntrypoints,
  parseSizeReport,
  SIZE_FILE,
  type EntrypointSize,
  type ExportSize,
  type MarginalSize,
  type SizeReport,
} from "./size-report.ts";

export { BUNDLER };

function sizeOf(chunk: OutputChunk): { code: Buffer; gzip: number; minified: number } {
  const code = Buffer.from(chunk.code, "utf8");
  return { code, gzip: gzipSync(code, { level: 9 }).length, minified: code.length };
}

/**
 * Leaves every dynamic `import()` external, so a bundle holds only what its
 * entry loads up front, not code that loads when the import runs.
 */
const upFrontOnly: Plugin = {
  name: "codenhub-size-up-front",
  resolveId: (source, _importer, { kind }) => (kind === "dynamic-import" ? { external: true, id: source } : null),
};

/** Bundles the entry, or only the named exports, keeping the static graph alone. */
function bundleUpFront(file: string, peers: readonly string[], names?: readonly string[]): Promise<OutputChunk> {
  return bundleConsumer(file, peers, names, [upFrontOnly]);
}

async function measureMarginals(
  file: string,
  peers: readonly string[],
  combinations: string[][],
  exports: Record<string, ExportSize>,
): Promise<MarginalSize[]> {
  const sets = importSets(combinations);
  for (const names of sets) {
    for (const name of names) {
      if (!Object.hasOwn(exports, name)) {
        throw new Error(`size-imports.json references a missing runtime export "${name}".`);
      }
    }
  }
  const sizes = new Map(
    await Promise.all(
      sets.map(async (names) => {
        const bytes =
          names.length === 1
            ? exports[names[0]].minified
            : Buffer.byteLength((await bundleUpFront(file, peers, names)).code);
        return [JSON.stringify(names), bytes] as const;
      }),
    ),
  );
  return combinations.map((imports) => {
    const before = sizes.get(JSON.stringify(imports.slice(0, -1)))!;
    const after = sizes.get(JSON.stringify(imports))!;
    return { imports, before, after, marginal: after - before };
  });
}

/**
 * Measures one built entrypoint the way `docs/specs/packages-bundle-size.md` defines.
 *
 * The file is bundled as an entry, which keeps every export it has, with its
 * dependencies inlined, and its peers, Node.js builtins, and dynamic imports
 * external, so the result is what loads up front. A static import that does not
 * resolve fails the measurement instead of being left external, which would understate
 * the size. Each runtime export is then bundled alone, the way a consumer
 * importing only it would get it. Every bundle's bytes are attributed to the
 * files and top-level declarations they came from, through any source maps the
 * build wrote beside its files.
 * @param file Absolute path of the built entrypoint.
 * @param peers Peer dependency names to leave external.
 * @param packageDirectory Directory source files are named relative to, defaulting to the one above the entrypoint's.
 * @param combinations Ordered import lists whose last export's incremental cost is measured.
 * @returns The entrypoint's size.
 * @throws When rolldown cannot bundle the entrypoint.
 */
export async function measureEntrypoint(
  file: string,
  peers: readonly string[],
  packageDirectory: string = dirname(dirname(file)),
  combinations: string[][] = [],
): Promise<EntrypointSize> {
  const whole = await bundleUpFront(file, peers);
  const { code, gzip, minified } = sizeOf(whole);
  const exports: Record<string, ExportSize> = Object.fromEntries(
    await Promise.all(
      whole.exports.map(async (name) => {
        const alone = await bundleUpFront(file, peers, [name]);
        const { gzip: exportGzip, minified: exportMinified } = sizeOf(alone);
        const exportFiles = await attributeBytes(alone, packageDirectory);
        return [name, { files: exportFiles, gzip: exportGzip, minified: exportMinified }] as const;
      }),
    ),
  );
  return {
    exports,
    files: await attributeBytes(whole, packageDirectory),
    gzip,
    ...(combinations.length ? { marginals: await measureMarginals(file, peers, combinations, exports) } : {}),
    minified,
    sha256: createHash("sha256").update(code).digest("hex"),
  };
}

/** Builds a package before it is measured. Injected by tests. */
export type PackageBuilder = (
  workspacePackage: WorkspacePackage,
  timeoutMs?: number,
) => Promise<{ isSuccess: boolean; didTimeOut?: boolean; output: string }>;

const runBuild: PackageBuilder = async (workspacePackage, timeoutMs) => {
  const outcome = await execute(
    { args: ["run", "build"], command: "pnpm", cwd: workspacePackage.directory },
    { stdio: "pipe", timeoutMs },
  );
  return { didTimeOut: outcome.didTimeOut, isSuccess: outcome.isSuccess, output: outcome.output ?? "" };
};

/** How {@link measurePackage} builds and measures. Injected by tests. */
export interface MeasureOptions {
  /** Package builder, defaulting to `pnpm run build` in the package directory. */
  build?: PackageBuilder;
  /** Entrypoint measurer, defaulting to {@link measureEntrypoint}. */
  measure?: typeof measureEntrypoint;
  /** Milliseconds before the build is killed, or `undefined` to wait indefinitely. */
  timeoutMs?: number;
}

/**
 * Builds a package and measures every JavaScript `exports` entrypoint.
 *
 * The build always runs, so the measurement is of output built from the source
 * on disk now, never of whatever an earlier build left in `dist`.
 * @param workspacePackage Package to measure.
 * @param options Builder and measurer, injected by tests.
 * @returns The package's size report.
 * @throws When the build fails or an entrypoint cannot be bundled.
 */
export async function measurePackage(
  workspacePackage: WorkspacePackage,
  options: MeasureOptions = {},
): Promise<SizeReport> {
  const built = await withBuildLock(workspacePackage.directory, async () =>
    (options.build ?? runBuild)(workspacePackage, options.timeoutMs),
  );
  if (built.didTimeOut === true) {
    // A build killed at the timeout is not a compile failure, and its partial
    // output would read like one.
    throw new Error(
      `${workspacePackage.name} did not finish building within ${String((options.timeoutMs ?? 0) / 1000)} s, so its size cannot be measured; raise --timeout or find what hangs.\n${built.output}`,
    );
  }
  if (!built.isSuccess) {
    throw new Error(`${workspacePackage.name} did not build, so its size cannot be measured.\n${built.output}`);
  }
  const peers = Object.keys((workspacePackage.manifest.peerDependencies as Record<string, unknown> | undefined) ?? {});
  const measure = options.measure ?? measureEntrypoint;
  const imports = await readSizeImports(workspacePackage.directory, workspacePackage.manifest);
  const measured = await Promise.all(
    listMeasuredEntrypoints(workspacePackage.manifest).map(
      async ({ subpath, target }) =>
        [
          subpath,
          await measure(join(workspacePackage.directory, target), peers, workspacePackage.directory, [
            ...(imports.get(subpath)?.values() ?? []),
          ]),
        ] as const,
    ),
  );
  return { bundler: BUNDLER, entrypoints: Object.fromEntries(measured) };
}

/**
 * Checks that the `size.json` a release carries matches what the package measures now.
 *
 * This is the `size` publish precondition. A missing or unreadable file blocks,
 * because every release from this one on records its size; so does any
 * difference in the bundler, an entrypoint's minified length, or its hash. The
 * package is built and measured whatever the file holds, so a caller can show
 * what the package costs now even when the precondition blocks.
 * @param workspacePackage Package about to be published.
 * @param options Builder, measurer, and build timeout.
 * @returns A `size` precondition in the shape the preflight reports, with what the build measured when it built.
 */
export async function checkBundleSize(
  workspacePackage: WorkspacePackage,
  options: MeasureOptions = {},
): Promise<SizeCheck> {
  let contents: string | Error;
  try {
    contents = await readFile(join(workspacePackage.directory, SIZE_FILE), "utf8");
  } catch (error) {
    contents =
      (error as NodeJS.ErrnoException).code === "ENOENT"
        ? new Error(
            `no ${SIZE_FILE}; cut the release with \`pnpm hub release ${workspacePackage.name} --cut=<version>\``,
          )
        : new Error(`${SIZE_FILE} could not be read: ${(error as Error).message}`);
  }
  let measured: SizeReport | undefined;
  let buildError: string | undefined;
  try {
    measured = await measurePackage(workspacePackage, options);
  } catch (error) {
    buildError = error instanceof Error ? error.message : String(error);
  }
  const block = (detail: string): SizeCheck =>
    measured === undefined
      ? { detail, name: "size", status: "blocked" }
      : { detail, measured, name: "size", status: "blocked" };

  if (contents instanceof Error) {
    return block(contents.message);
  }
  let recorded: SizeReport;
  try {
    recorded = parseSizeReport(contents, SIZE_FILE);
  } catch (error) {
    return block(error instanceof Error ? error.message : String(error));
  }
  if (measured === undefined) {
    return block(buildError ?? "the package could not be measured");
  }
  const differences = compareSizeReports(recorded, measured);
  if (differences.length > 0) {
    return block(`${SIZE_FILE} does not match this build: ${differences.join("; ")}`);
  }
  const count = Object.keys(measured.entrypoints).length;
  return { detail: `${SIZE_FILE} matches ${count} measured entrypoint(s)`, measured, name: "size", status: "ready" };
}
