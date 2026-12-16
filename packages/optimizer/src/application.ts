import { resolve } from "node:path";

import { rolldown, type OutputChunk, type Plugin } from "rolldown";

import { measureCode } from "./analysis.ts";
import { isExternal, resolution } from "./bundle.ts";
import { duplicates } from "./duplicates.ts";
import type { Project } from "./report.ts";
import { planSpecialization } from "./specialize.ts";
import { planModuleVariants } from "./splits.ts";

export interface Application {
  id: string;
  file: string;
}

export async function bundleApplication(input: string, project: Project, plugins: Plugin[] = []) {
  if (!project.name) {
    throw new Error("Application analysis needs a package name.");
  }
  const entries = new Map(
    Object.entries(project.entries).map(([subpath, entry]) => [project.name + subpath.slice(1), entry]),
  );
  const peers = Object.values(project.entries).flatMap((entry) => entry.peers ?? []);
  const build = await rolldown({
    input,
    platform: "neutral",
    resolve: resolution,
    external: (id) => isExternal(id, peers),
    onLog(_level, log, handler) {
      // Do not echo snippets or paths from a caller's app.
      if (log.code === "UNRESOLVED_IMPORT") {
        handler("error", log);
      }
    },
    plugins: [
      {
        name: "isolated-package",
        resolveId(id) {
          if (id === project.name || id.startsWith(project.name + "/")) {
            const entry = entries.get(id);
            if (!entry) {
              throw new Error("Application imports an unknown package entry.");
            }
            return { id: entry.file, moduleSideEffects: entry.sideEffectFree ? false : null };
          }
          return null;
        },
      },
      ...plugins,
    ],
  });
  try {
    const { output } = await build.generate({
      format: "esm",
      codeSplitting: true,
      comments: { annotation: false },
      minify: true,
      entryFileNames: "main.js",
      chunkFileNames: "chunk-[hash].js",
    });
    return output.filter((chunk) => chunk.type === "chunk");
  } finally {
    await build.close();
  }
}

type Chunk = Pick<OutputChunk, "fileName" | "imports" | "dynamicImports" | "code" | "isEntry">;
const buckets = ["initial", "deferred", "shared", "total"] as const;
type Bytes = { minified: number; gzip: number; brotli: number };

/** Count each fetched chunk once. Shared is a subset, orthogonal to when a chunk loads. */
export function summarize(chunks: Chunk[], cache?: Map<string, ReturnType<typeof measureCode>>) {
  const index = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
  const local = (names: string[]) => names.filter((name) => index.has(name));
  const roots = new Set(chunks.filter((chunk) => chunk.isEntry).map((chunk) => chunk.fileName));
  const initial = new Set<string>();
  const uses = new Map<string, number>();
  for (const root of roots) {
    const closure = new Set([root]);
    for (const name of closure) {
      const chunk = index.get(name)!;
      uses.set(name, (uses.get(name) ?? 0) + 1);
      if (index.get(root)!.isEntry) {
        initial.add(name);
      }
      for (const dependency of local(chunk.imports)) {
        closure.add(dependency);
      }
      for (const dependency of local(chunk.dynamicImports)) {
        roots.add(dependency);
      }
    }
  }
  const empty = () => ({ minified: 0, gzip: 0, brotli: 0 });
  const totals = { initial: empty(), deferred: empty(), shared: empty(), total: empty() };
  const add = (target: Bytes, size: Bytes) => {
    target.minified += size.minified;
    target.gzip += size.gzip;
    target.brotli += size.brotli;
  };
  const measured = [...uses.keys()].sort().map((name) => {
    const chunk = index.get(name)!;
    const size = measureCode(chunk.code, cache);
    const phase = initial.has(name) ? "initial" : "deferred";
    const shared = uses.get(name)! > 1;
    add(totals.total, size);
    add(totals[phase], size);
    if (shared) {
      add(totals.shared, size);
    }
    return { name, phase, shared, imports: local(chunk.imports), dynamicImports: local(chunk.dynamicImports), ...size };
  });
  return { ...totals, chunks: measured };
}

function delta(before: ReturnType<typeof summarize>, after: ReturnType<typeof summarize>) {
  return Object.fromEntries(
    buckets.map((key) => [
      key,
      {
        minified: after[key].minified - before[key].minified,
        gzip: after[key].gzip - before[key].gzip,
        brotli: after[key].brotli - before[key].brotli,
      },
    ]),
  );
}

function sameProject(left: Project, right: Project): boolean {
  if (left.name !== right.name) {
    return false;
  }
  const leftKeys = Object.keys(left.entries).sort();
  const rightKeys = Object.keys(right.entries).sort();
  if (leftKeys.length !== rightKeys.length) {
    return false;
  }
  return leftKeys.every((key, i) => {
    if (key !== rightKeys[i]) {
      return false;
    }
    const a = left.entries[key];
    const b = right.entries[key];
    return (
      resolve(a.file) === resolve(b.file) &&
      resolve(a.root) === resolve(b.root) &&
      Boolean(a.sideEffectFree) === Boolean(b.sideEffectFree) &&
      JSON.stringify(a.peers ?? []) === JSON.stringify(b.peers ?? [])
    );
  });
}

export async function analyzeApplication(
  app: Application,
  baseline: Project,
  working: Project,
  cache = new Map<string, ReturnType<typeof measureCode>>(),
) {
  const graph = new Map<string, string[]>();
  const trace: Plugin = {
    name: "trace-application-package",
    moduleParsed(info) {
      graph.set(
        resolve(info.id),
        [...info.importedIds, ...info.dynamicallyImportedIds].map((id) => resolve(id)),
      );
    },
  };
  const identical = sameProject(baseline, working);
  const single = identical ? await bundleApplication(app.file, working, [trace]) : undefined;
  const [original, current] = single
    ? [single, single]
    : await Promise.all([bundleApplication(app.file, baseline), bundleApplication(app.file, working, [trace])]);
  const after = summarize(current, cache);
  const before = identical ? after : summarize(original, cache);
  const retained = new Set(current.flatMap((chunk) => chunk.moduleIds.map((id) => resolve(id))));
  const modules = new Set(Object.values(working.entries).map((entry) => resolve(entry.file)));
  for (const file of modules) {
    for (const dependency of graph.get(file) ?? []) {
      modules.add(dependency);
    }
  }
  const candidates = [];
  const entry = Object.values(working.entries)[0];
  if (entry?.sideEffectFree) {
    const plans = await planModuleVariants([...modules].filter((file) => retained.has(file)).sort(), entry.root);
    for (const { kind, records, file, names, plugin } of plans) {
      // oxlint-disable-next-line no-await-in-loop -- bound memory to one application build at a time.
      const sizes = summarize(await bundleApplication(app.file, working, [plugin]), cache);
      if (
        sizes.chunks.length !== after.chunks.length ||
        sizes.chunks.some((chunk, i) => chunk.sha256 !== after.chunks[i].sha256)
      ) {
        candidates.push({ kind, records, file, declarations: names, sizes, delta: delta(after, sizes) });
      }
    }
  }
  const rootEntry = working.entries["."];
  if (working.name && rootEntry && (retained.has(resolve(rootEntry.file)) || graph.has(resolve(rootEntry.file)))) {
    const plan = await planSpecialization(rootEntry.file, working.name, rootEntry.sideEffectFree);
    if (plan) {
      const sizes = summarize(await bundleApplication(app.file, working, [plan.plugin]), cache);
      if (plan.calls.length) {
        candidates.push({ kind: "specialize", calls: plan.calls.slice().sort(), sizes, delta: delta(after, sizes) });
      }
    }
  }
  candidates.sort(
    (a, b) => a.delta.initial.minified - b.delta.initial.minified || a.delta.total.minified - b.delta.total.minified,
  );
  const workingDuplicates = duplicates(current, working);
  return {
    id: app.id,
    baseline: before,
    working: after,
    delta: delta(before, after),
    duplicates: {
      baseline: identical ? workingDuplicates : duplicates(original, baseline),
      working: workingDuplicates,
    },
    candidates,
  };
}
