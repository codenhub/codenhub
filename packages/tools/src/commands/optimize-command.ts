import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { ApplicationError, optimize, type Fixture, type Project } from "@codenhub/optimizer";

import { planBrowserInstalls } from "../browsers/playwright.ts";
import { BuildError, withBuilds, type Build } from "../optimize/builds.ts";
import { execute } from "../process/execute.ts";
import { readSizeImports, type SizeImports } from "../release/size-imports.ts";
import { listMeasuredEntrypoints } from "../release/size-report.ts";
import { writeMachineResult } from "../reporting/machine-output.ts";
import { EXIT_FAILURE, EXIT_SUCCESS, type CommandContext, type CommandDefinition } from "./definition.ts";

/**
 * Whether bundlers may drop the package's unused scripts: `false`, or a list naming only stylesheets, such as
 * `["*.css"]`. Any other pattern, such as `dist/*` or `*.svelte`, may match a script and keeps every script.
 */
export function declaresScriptsSideEffectFree(sideEffects: unknown): boolean {
  return (
    sideEffects === false ||
    (Array.isArray(sideEffects) &&
      sideEffects.every(
        (pattern) => typeof pattern === "string" && /\.(?:css|less|pcss|sass|scss|styl)$/iu.test(pattern),
      ))
  );
}

function project({ directory, manifest }: Build, imports?: SizeImports): Project {
  const peers = Object.keys(manifest.peerDependencies ?? {});
  const sources = join(directory, "src");
  return {
    name: manifest.name as string,
    entries: Object.fromEntries(
      listMeasuredEntrypoints(manifest).map(({ subpath, target }) => [
        subpath,
        {
          root: directory,
          combinations: [...(imports?.get(subpath)?.values() ?? [])],
          file: join(directory, target),
          peers,
          sideEffectFree: declaresScriptsSideEffectFree(manifest.sideEffects),
          ...(existsSync(sources) ? { sources } : {}),
        },
      ]),
    ),
  };
}

type PackageFixture = Fixture | (Omit<Fixture, "names"> & { combination: string });

async function loadFixtures(file: string, imports: SizeImports) {
  const { fixtures = [], applications = {} } = (await import(pathToFileURL(file).href)) as {
    fixtures?: PackageFixture[];
    applications?: Record<string, string>;
  };
  const resolved = fixtures.map((fixture) => {
    if (!("combination" in fixture)) {
      return fixture;
    }
    const names = imports.get(fixture.entry)?.get(fixture.combination);
    if (!names) {
      throw new BuildError("An optimize.mjs fixture refers to an unknown combination in size-imports.json.");
    }
    return { ...fixture, names };
  });
  return { fixtures: resolved, applications };
}

const MAX_UNUSED_CALLS = 5;

export function describeUnusedCalls(calls: readonly { name: string; minified: number }[]): string {
  const listed = calls.slice(0, MAX_UNUSED_CALLS).map(({ name, minified }) => `${name} (${minified} B)`);
  const more = calls.length > listed.length ? ` and ${calls.length - listed.length} more` : "";
  return `Kept when a call's result is unused: ${listed.join(", ")}${more}. Mark a function that only builds its result with /* @__NO_SIDE_EFFECTS__ */.`;
}

function render(context: CommandContext, report: Awaited<ReturnType<typeof optimize>>) {
  const { reporter } = context;
  for (const app of report.applications) {
    const format = (sizes: typeof app.working) =>
      `initial ${sizes.initial.minified}, deferred ${sizes.deferred.minified}, shared ${sizes.shared.minified}, total ${sizes.total.minified} B (gzip ${sizes.total.gzip} B, Brotli ${sizes.total.brotli} B)`;
    reporter.info(`App ${app.id} (shared included in total)`);
    reporter.info(`  Base      ${format(app.baseline)}`);
    reporter.info(`  Working   ${format(app.working)}`);
    for (const group of app.duplicates.working.groups) {
      const labels = group.copies.map((copy) => copy.package + (copy.version ? "@" + copy.version : ""));
      reporter.info(`  Possible duplication in ${labels.join(", ")} (estimated ${group.extra} minified B)`);
    }
    for (const candidate of app.candidates) {
      const detail = candidate.calls ? candidate.calls.length + " calls" : candidate.file;
      reporter.info(`  ${candidate.kind} (${detail}, unverified)  ${format(candidate.sizes)}`);
    }
  }
  for (const name of report.removed) {
    reporter.warn(`Removed entry ${name}`);
  }
  for (const entry of report.entries) {
    reporter.info(`${entry.name}  ${entry.working[0].minified} B minified  ${entry.outcome} · ${entry.reason}`);
    for (const change of entry.changes) {
      if (change.delta !== 0) {
        reporter.info(
          `  ${change.names.join(", ") || "whole entry"}  ${change.delta === null ? "new" : String(change.delta) + " B"}`,
        );
      }
    }
    for (const names of [...entry.removed, ...entry.missing]) {
      reporter.warn(`Missing import: ${names.join(", ")}`);
    }
    for (const size of entry.working) {
      if (size.marginal !== undefined) {
        reporter.info(`  ${size.names.join(" + ")}  ${size.minified} B (last adds ${size.marginal} B)`);
      }
    }
    if (entry.searchSkipped) {
      reporter.info(`  ${entry.searchSkipped}`);
    }
    if (entry.unusedCalls.length) {
      reporter.info(`  ${describeUnusedCalls(entry.unusedCalls)}`);
    }
    for (const candidate of entry.candidates) {
      reporter.info(
        `  Try ${candidate.kind}${candidate.declarations.length ? " " + candidate.declarations.join(", ") : ""}${candidate.records ? " (" + candidate.records + " records)" : ""} in ${candidate.path.join(" -> ")} (${candidate.outcome})`,
      );
      for (const [index, { names, delta }] of candidate.changes.entries()) {
        if (!delta) {
          continue;
        }
        const before = entry.working[index];
        const after = candidate.sizes[index];
        reporter.info(
          `    ${names.join(", ") || "whole entry"}  ${before.minified} -> ${after.minified} B (${delta} B), gzip ${before.gzip} -> ${after.gzip} B, Brotli ${after.brotli} B`,
        );
        const retained = before.files[candidate.file]?.declarations;
        if (retained) {
          reporter.detail(`    Retained in built JS: ${Object.keys(retained).join(", ")}`);
        }
      }
    }
    if (entry.timingPeers.length) {
      reporter.info(`  Timings include installed peers excluded from sizes: ${entry.timingPeers.join(", ")}`);
    }
    for (const { timing, label } of [entry, ...entry.candidates].flatMap((item) =>
      item.timings.map((timing) => ({ timing, label: "kind" in item ? item.kind + " " + item.file : "working" })),
    )) {
      const runtime = "engine" in timing ? `${timing.engine} ${timing.version} ` : "";
      reporter.info(`  ${label} · ${runtime}${timing.id}: ${timing.outcome} · ${timing.reason}`);
      if ("diagnostics" in timing && timing.diagnostics) {
        const { before, after, memory, calls, cachedImports } = timing.diagnostics;
        const time = (ms: number | null) => (ms === null ? "unresolved" : ms.toPrecision(4) + " ms");
        const display = (key: keyof typeof before) =>
          after ? time(before[key]) + " -> " + time(after[key]) : time(before[key]);
        reporter.info(
          `    Fresh import ${display("startup")}, through first result ${display("throughFirstUse")}, cached import ${display("cachedImport")} (${cachedImports} imports), ${calls} steady calls per trial`,
        );
        if (memory.before || memory.after) {
          const bytes = (n: number | null | undefined) => (n === null || n === undefined ? "unavailable" : n + " B");
          const usage = (key: "peakRssBytes" | "retainedHeapBytes" | "allocatedBytesPerCall") =>
            bytes(memory.before?.[key]) + (after ? " -> " + bytes(memory.after?.[key]) : "");
          reporter.info(
            `    Separate probe · peak process RSS ${usage("peakRssBytes")}, retained heap change ${usage("retainedHeapBytes")}`,
          );
          if ([memory.before, memory.after].some((item) => typeof item?.allocatedBytesPerCall === "number")) {
            reporter.info(`    Allocated per steady call ${usage("allocatedBytesPerCall")}`);
          }
        } else {
          reporter.info("    Memory unavailable.");
        }
      }
      const stats = "result" in timing ? timing.result : undefined;
      if ("observed" in timing && timing.observed && !stats) {
        const format = (time: number | null) =>
          time === null ? "below timer resolution" : `${time.toPrecision(4)} ms`;
        const display = (key: "startup" | "firstUse" | "perCall") =>
          timing.measured
            ? `${format(timing.measured.before[key])} -> ${format(timing.measured.after[key])}`
            : format(timing.observed![key]);
        reporter.info(
          `    Median of ${timing.baseline.length} runs: startup ${display("startup")}, first use ${display("firstUse")}, per call ${display("perCall")}`,
        );
      }
      if (stats) {
        for (const key of ["startup", "firstUse", "perCall"] as const) {
          const phase = stats[key];
          if (!phase) {
            reporter.info(`    ${key} inconclusive (unresolved timer)`);
            continue;
          }
          const { baseline, candidate, relative } = phase;
          reporter.info(
            `    ${key} ${baseline.toPrecision(4)} -> ${candidate.toPrecision(4)} ms (95% interval ${(relative.lower * 100).toFixed(1)}% to ${(relative.upper * 100).toFixed(1)}%)`,
          );
        }
      }
    }
  }
}

const USAGE = "hub optimize [targets...] [--base=<ref>] [--app=<entry>] [--browser | --size-only] [--json]";

/** Compare trusted builds and try module boundaries without writing a release or source file. */
export function createOptimizeCommand(): CommandDefinition {
  return {
    name: "optimize",
    summary: "Compare consumer and application bundles with isolated optimizations.",
    usage: USAGE,
    supportsJson: true,
    async run(context) {
      const { options, workspace, reporter } = context;
      // A misspelled flag or `--browser=false` would otherwise run minutes of builds without the option.
      const unknown = context.passthrough.find(
        (arg) => arg !== "--browser" && arg !== "--size-only" && arg !== "--app" && !arg.startsWith("--app="),
      );
      if (unknown !== undefined) {
        reporter.error(`Unknown argument "${unknown}". Usage: ${USAGE}`);
        return EXIT_FAILURE;
      }
      const browser = context.passthrough.includes("--browser");
      const sizeOnly = context.passthrough.includes("--size-only");
      if (browser && sizeOnly) {
        reporter.error("Cannot combine --size-only with --browser.");
        return EXIT_FAILURE;
      }
      const apps = context.passthrough.filter((arg) => arg === "--app" || arg.startsWith("--app="));
      const custom = apps[0]?.slice("--app=".length);
      if (apps.length && (!custom?.trim() || apps.length > 1)) {
        reporter.error("Supply one trusted ESM entry with --app=<entry>.");
        return EXIT_FAILURE;
      }
      let prepared: Promise<void> | undefined;
      async function prepareBrowsers() {
        const optimizer = workspace.packages.filter((pkg) => pkg.name === "@codenhub/optimizer");
        const [install] = await planBrowserInstalls(workspace.root, optimizer);
        if (!install || !(await execute(install, { stdio: "pipe", timeoutMs: options.timeoutMs })).isSuccess) {
          throw new BuildError(
            "Browser preparation failed. Run pnpm hub browsers optimizer to check the installation.",
          );
        }
      }
      const results = [];
      let failed = false;
      const packages = context.selection.targets.map((target) => target.package);
      for (const pkg of packages) {
        if (!options.wantsJson) {
          reporter.step(pkg.name);
        }
        if (!pkg.scripts.build || !listMeasuredEntrypoints(pkg.manifest).length || options.isDryRun) {
          const reason = options.isDryRun
            ? `Would compare isolated builds and applications${custom ? " including the supplied entry" : ""}${sizeOnly ? " (size only)" : ` and test workloads in ${browser ? "Chromium, Firefox and WebKit" : "Node"}`}.`
            : "No buildable JavaScript entries.";
          results.push({ package: pkg.name, reason });
          if (!options.wantsJson) {
            reporter.info(reason);
          }
          continue;
        }
        try {
          // oxlint-disable-next-line no-await-in-loop -- builds must not run alongside a package benchmark.
          const result = await withBuilds(
            workspace.root,
            pkg,
            options.baseRef,
            options.timeoutMs,
            async (base, before, after) => {
              const file = join(after.directory, "optimize.mjs");
              const imports = await readSizeImports(after.directory, after.manifest);
              const config = existsSync(file) ? await loadFixtures(file, imports) : undefined;
              const workloads = config && !sizeOnly ? { file, browser, fixtures: config.fixtures } : undefined;
              const working = project(after, imports);
              working.applications = Object.entries(config?.applications ?? {}).map(([id, entry]) => ({
                id,
                file: resolve(after.directory, entry),
              }));
              if (custom) {
                working.applications.push({ id: "custom", file: resolve(workspace.root, custom) });
              }
              if (browser && !workloads?.fixtures.length) {
                throw new BuildError("Browser measurements require fixtures in optimize.mjs.");
              }
              if (browser) {
                prepared ??= prepareBrowsers();
                await prepared;
              }
              return {
                base,
                package: pkg.name,
                ...(await optimize(project(before), working, workloads, options.timeoutMs)),
              };
            },
          );
          results.push(result);
          if (!options.wantsJson) {
            render(context, result);
          }
        } catch (error) {
          failed = true;
          const reason =
            error instanceof BuildError || error instanceof ApplicationError
              ? error.message
              : "Could not build, load fixtures or measure consumer bundles.";
          results.push({ package: pkg.name, error: reason });
          reporter.error(`${pkg.name}: ${reason}`);
        }
      }
      if (options.wantsJson) {
        writeMachineResult(reporter, {
          command: "optimize",
          outcome: failed ? "failed" : "passed",
          selection: packages.map((pkg) => pkg.name),
          results,
        });
      }
      return failed ? EXIT_FAILURE : EXIT_SUCCESS;
    },
  };
}
