import { createHash } from "node:crypto";
import { isAbsolute, relative, resolve } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

import type { OutputChunk, Plugin } from "rolldown";

import { BUNDLER, bundleConsumer, type BundleOptions } from "./bundle.ts";
import { importSets } from "./measurement.ts";
import { attributeBytes, type SourceSize } from "./size-attribution.ts";
import { planModuleVariants, type Variant } from "./splits.ts";

export interface Entry {
  packageName?: string;
  root: string;
  file: string;
  peers?: readonly string[];
  /** Only opt in when the project declares unused modules safe to drop. */
  sideEffectFree?: boolean;
  /** The directory of TypeScript the entry was built from, for what a build erases, such as `private`. */
  sources?: string;
  /** Ordered import lists. Each additional name is measured against its prefix. */
  combinations?: readonly (readonly string[])[];
}

export interface Measurement {
  names: string[];
  minified: number;
  gzip: number;
  brotli: number;
  sha256: string;
  files: Record<string, SourceSize>;
  marginal?: number;
}

export const encoding = {
  bundler: BUNDLER,
  gzipLevel: 9,
  brotliQuality: 11,
  largeBundleBytes: 1_048_576,
  largeBrotliQuality: 4,
  zlib: process.versions.zlib,
  brotli: process.versions.brotli,
};

export function hash(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export function measureCode(source: string, cache?: Map<string, Encoded>): Encoded {
  const sha256 = hash(source);
  const cached = cache?.get(sha256);
  if (cached) {
    return cached;
  }
  const code = Buffer.from(source);
  const brotliQuality = code.length > encoding.largeBundleBytes ? encoding.largeBrotliQuality : encoding.brotliQuality;
  const result = {
    minified: code.length,
    gzip: gzipSync(code, { level: encoding.gzipLevel }).length,
    brotli: brotliCompressSync(code, { params: { [constants.BROTLI_PARAM_QUALITY]: brotliQuality } }).length,
    sha256,
  };
  cache?.set(sha256, result);
  return result;
}

type Encoded = Pick<Measurement, "minified" | "gzip" | "brotli" | "sha256">;

async function measure(
  chunk: OutputChunk,
  names: string[],
  root: string,
  cache: Map<string, Encoded>,
): Promise<Measurement> {
  return {
    names,
    ...measureCode(chunk.code, cache),
    files: await attributeBytes(chunk, root),
  };
}

export interface Consumer {
  size: Measurement;
  code: string;
  modules: string[];
  timing?: { peers: string[]; bundle: () => Promise<string> };
}

// Only fixtures pay for a second build. Keep the release measurement external
// and use the same plugins and selected exports when including installed peers.
function timingInput(entry: Entry, chunk: OutputChunk, names: string[], plugins: Plugin[] = []) {
  const imports = [...chunk.imports, ...chunk.dynamicImports];
  const peers = entry.peers?.filter((peer) => imports.some((id) => id === peer || id.startsWith(peer + "/")));
  if (!peers?.length) {
    return undefined;
  }
  let code: Promise<string> | undefined;
  async function build() {
    const bundled = await bundleConsumer(entry.file, [], names.length ? names : undefined, plugins);
    return bundled.code;
  }
  return {
    peers,
    bundle: () => (code ??= build()),
  };
}

export interface Analysis {
  consumers: Consumer[];
  missing: string[][];
  paths: Map<string, string[]>;
  stripAnnotations?: boolean;
}

/** Measure all runtime exports, the complete entry and selected real combinations. */
export async function analyze(
  entry: Entry,
  cache = new Map<string, Encoded>(),
  options?: BundleOptions,
): Promise<Analysis> {
  const graph = new Map<string, string[]>();
  const trace: Plugin = {
    name: "trace-consumer-imports",
    moduleParsed(info) {
      graph.set(
        resolve(info.id),
        info.importedIds.map((id) => resolve(id)),
      );
    },
  };
  const whole = await bundleConsumer(entry.file, entry.peers ?? [], undefined, [trace], options);
  const paths = new Map([[resolve(entry.file), [resolve(entry.file)]]]);
  for (const [file, path] of paths) {
    for (const next of graph.get(file) ?? []) {
      if (!paths.has(next)) {
        paths.set(next, [...path, next]);
      }
    }
  }
  const missing: string[][] = [];
  const imports = [
    [],
    ...whole.exports
      .slice()
      .sort()
      .map((name) => [name]),
    ...importSets(entry.combinations ?? []).filter((names) => {
      if (names.every((name) => whole.exports.includes(name))) {
        return names.length > 1;
      }
      missing.push(names);
      return false;
    }),
  ];
  const consumers = await Promise.all(
    imports.map(async (names) => {
      const chunk = names.length ? await bundleConsumer(entry.file, entry.peers ?? [], names, [], options) : whole;
      return {
        size: await measure(chunk, names, entry.root, cache),
        timing: timingInput(entry, chunk, names),
        code: chunk.code,
        modules: chunk.moduleIds.map((id) => resolve(id)),
      };
    }),
  );
  recordMarginals(consumers);
  return { consumers, missing, paths, ...(options?.stripAnnotations ? { stripAnnotations: true } : {}) };
}

export function compare(before: Measurement[], after: Measurement[]) {
  const indexed = new Map(before.map((size) => [JSON.stringify(size.names), size]));
  const changes = after.map((size) => {
    const key = JSON.stringify(size.names);
    const previous = indexed.get(key);
    indexed.delete(key);
    return { names: size.names, delta: previous ? size.minified - previous.minified : null };
  });
  return { changes, removed: [...indexed.values()].map((size) => size.names) };
}

export interface Candidate {
  kind: Variant["kind"] | "pair" | "side-effect-free";
  parts?: { file: string; kind: Variant["kind"]; path: string[] }[];
  records: number;
  file: string;
  declarations: string[];
  path: string[];
  consumers: Consumer[];
  changes: ReturnType<typeof compare>["changes"];
}

/** Compare all affected imports, including the complete entry. */
export async function search(
  entry: Entry,
  current: Analysis,
  cache = new Map<string, Encoded>(),
): Promise<Candidate[]> {
  if ((current.consumers[0]?.size.minified ?? 0) > encoding.largeBundleBytes) {
    return [];
  }
  const candidates: Candidate[] = [];
  if (!entry.sideEffectFree) {
    const sideEffectCandidate = await withoutSideEffects(entry, current, cache);
    if (sideEffectCandidate) {
      candidates.push(sideEffectCandidate);
    }
  }
  const singles = current.consumers.filter(({ size }) => size.names.length === 1);
  const modules = [...new Set(singles.flatMap((consumer) => consumer.modules))]
    .filter((file) => current.paths.has(file))
    .sort();
  const sources = new Map<Candidate, Variant>();
  const seen = new Set<string>();
  const plans = await planModuleVariants(modules, entry.root, Boolean(entry.sideEffectFree), entry.sources);
  for (const variant of plans) {
    const file = resolve(entry.root, variant.file);
    const requireSaving = variant.kind !== "hoist";
    // oxlint-disable-next-line no-await-in-loop -- each variant already bundles all affected consumers in parallel.
    const consumers = await tryVariants(entry, current, [variant], cache, requireSaving);
    if (!consumers) {
      continue;
    }
    if (!requireSaving && consumers.every((c, i) => c.size.sha256 === current.consumers[i].size.sha256)) {
      continue;
    }
    const signature = `${variant.file}\0${consumers.map((c) => c.size.sha256).join(",")}`;
    if (seen.has(signature)) {
      continue;
    }
    seen.add(signature);
    const { changes } = compare(
      current.consumers.map((c) => c.size),
      consumers.map((c) => c.size),
    );
    const candidate = {
      kind: variant.kind,
      records: variant.records,
      file: variant.file,
      declarations: variant.names,
      path: current.paths.get(file)!.map((id) => relative(entry.root, id).replaceAll("\\", "/")),
      consumers,
      changes,
    };
    candidates.push(candidate);
    sources.set(candidate, variant);
  }
  // Prune combined `split+<op>` candidates that do not improve over one of their own halves on the same file.
  const pruned = candidates.filter((candidate) => {
    if (!candidate.kind.startsWith("split+")) {
      return true;
    }
    const baseOp = candidate.kind.slice("split+".length);
    return !candidates.some(
      (other) =>
        other !== candidate &&
        other.file === candidate.file &&
        (other.kind === "split" || other.kind === baseOp) &&
        other.consumers.every((c, i) => c.size.minified <= candidate.consumers[i].size.minified) &&
        other.consumers.some((c, i) => c.size.minified < candidate.consumers[i].size.minified),
    );
  });
  candidates.length = 0;
  candidates.push(...pruned);
  // Standalone savings overlap. Rank by the largest single reduction, never their sum.
  const best = (candidate: Candidate) => Math.min(...candidate.changes.map((change) => change.delta ?? 0));
  candidates.sort((a, b) => best(a) - best(b));
  const singlesOnly = candidates.filter((candidate) => sources.has(candidate));
  for (const [first, second] of complementaryPairs(singlesOnly, current.consumers)) {
    const pair = [first, second];
    const variants = pair.map((item) => sources.get(item)!);
    // oxlint-disable-next-line no-await-in-loop -- a pair already rebundles all its consumers concurrently.
    const consumers = await tryVariants(entry, current, variants, cache, true);
    if (!consumers) {
      continue;
    }
    const { changes } = compare(
      current.consumers.map((c) => c.size),
      consumers.map((c) => c.size),
    );
    // A transfer improvement can break a tie on parsed size. Never add savings.
    if (
      candidates.every((item) =>
        consumers.some((c, i) => measures.some((metric) => c.size[metric] < item.consumers[i].size[metric])),
      )
    ) {
      candidates.push({
        kind: "pair",
        parts: variants.map(({ kind, file }, i) => ({ kind, file, path: pair[i].path })),
        records: first.records + second.records,
        file: variants.map((variant) => variant.file).join(" + "),
        declarations: pair.flatMap((item) => item.declarations),
        path: variants.map((variant) => variant.kind + " in " + variant.file),
        consumers,
        changes,
      });
    }
  }
  // Compose the top two winning single-file transforms on the same module sequentially.
  const byFile = new Map<string, Candidate[]>();
  for (const candidate of singlesOnly) {
    const variant = sources.get(candidate);
    if (!variant?.apply || !variant.source) {
      continue;
    }
    const list = byFile.get(candidate.file) ?? [];
    list.push(candidate);
    byFile.set(candidate.file, list);
  }
  for (const list of byFile.values()) {
    if (list.length < 2) {
      continue;
    }
    const [first, second] = list;
    const v1 = sources.get(first)!;
    const v2 = sources.get(second)!;
    const step1 = v1.apply!(v1.source!);
    const step2 = step1 !== undefined ? v2.apply!(step1) : undefined;
    if (step2 === undefined) {
      continue;
    }
    const targetFile = resolve(entry.root, v1.file);
    const composedPlugin: Plugin = {
      name: `isolated-${v1.kind}+${v2.kind}`,
      load(id) {
        return resolve(id) === targetFile ? step2 : null;
      },
    };
    // oxlint-disable-next-line no-await-in-loop -- rebundle affected consumers concurrently for this pair.
    const consumers = await tryVariants(entry, current, [{ file: v1.file, plugin: composedPlugin }], cache, true);
    if (!consumers) {
      continue;
    }
    const { changes } = compare(
      current.consumers.map((c) => c.size),
      consumers.map((c) => c.size),
    );
    if (
      candidates.every((item) =>
        consumers.some((c, i) => measures.some((metric) => c.size[metric] < item.consumers[i].size[metric])),
      )
    ) {
      candidates.push({
        kind: "pair",
        parts: [
          { kind: v1.kind, file: v1.file, path: first.path },
          { kind: v2.kind, file: v2.file, path: second.path },
        ],
        records: first.records + second.records,
        file: v1.file,
        declarations: [...new Set([...first.declarations, ...second.declarations])],
        path: [`${v1.kind} + ${v2.kind} in ${v1.file}`],
        consumers,
        changes,
      });
    }
  }
  return candidates.sort((a, b) => best(a) - best(b));
}

const measures = ["minified", "gzip", "brotli"] as const;

/**
 * What declaring `sideEffects: false` would save consumers, for a package that declares nothing. It lists the
 * modules some import would stop including, since one kept only for what it does on import would stop running.
 */
async function withoutSideEffects(entry: Entry, current: Analysis, cache: Map<string, Encoded>) {
  const root = resolve(entry.root);
  const own = (id: string) => {
    if (id.startsWith("\0")) {
      return;
    }
    const path = relative(root, resolve(id)).replaceAll("\\", "/");
    return path.startsWith("../") || isAbsolute(path) || path.includes("node_modules/") ? undefined : path;
  };
  const plugin: Plugin = {
    name: "codenhub-side-effect-free",
    transform: (_code, id) => (own(id) === undefined ? null : { moduleSideEffects: false }),
  };
  const consumers = await tryVariants(entry, current, [{ file: entry.file, plugin }], cache, true);
  if (!consumers) {
    return;
  }
  const { changes } = compare(
    current.consumers.map((c) => c.size),
    consumers.map((c) => c.size),
  );
  // A dropped package module counts when it contributed bytes, so one that only re-exports never does. A dropped
  // dependency stops running because the package module importing it was dropped, so that module is the one named.
  const dropped = new Set<string>();
  for (const [i, consumer] of consumers.entries()) {
    const before = current.consumers[i];
    const kept = new Set(consumer.modules.map((id) => resolve(id)));
    for (const id of before.modules) {
      if (kept.has(id) || id.startsWith("\0")) {
        continue;
      }
      const path = own(id);
      if (path === undefined) {
        const chain = current.paths.get(id) ?? [];
        const importer = chain.findIndex((step) => own(step) === undefined);
        const name = importer > 0 ? own(chain[importer - 1]) : undefined;
        if (name !== undefined) {
          dropped.add(name);
        }
      } else if ((before.size.files[path]?.bytes ?? 0) > 0) {
        dropped.add(path);
      }
    }
  }
  return {
    kind: "side-effect-free" as const,
    records: 0,
    file: "package.json",
    declarations: [...dropped].sort(),
    path: ["package.json"],
    consumers,
    changes,
  };
}

/** Consider the leading pair for each encoding, reusing pairs that win on multiple axes. */
export function complementaryPairs(candidates: Candidate[], current: Consumer[]) {
  const pairs = new Map<string, [Candidate, Candidate]>();
  for (const metric of measures) {
    const ranked = candidates
      .map((candidate, index) => ({
        index,
        saving: Math.max(...candidate.consumers.map((c, i) => current[i].size[metric] - c.size[metric])),
      }))
      .filter(({ saving }) => saving > 0)
      .sort((a, b) => b.saving - a.saving);
    const first = ranked[0]?.index;
    if (first === undefined) {
      continue;
    }
    // Rewrites of the same module compete for its load hook.
    const second = ranked.find(({ index }) => candidates[index].file !== candidates[first].file)?.index;
    if (second === undefined) {
      continue;
    }
    const a = Math.min(first, second);
    const b = Math.max(first, second);
    pairs.set(a + ":" + b, [candidates[a], candidates[b]]);
  }
  return [...pairs.values()];
}

async function tryVariants(
  entry: Entry,
  current: Analysis,
  variants: Pick<Variant, "file" | "plugin">[],
  cache: Map<string, Encoded>,
  requireSaving = false,
): Promise<Consumer[] | undefined> {
  const files = variants.map((variant) => resolve(entry.root, variant.file));
  const plugins = variants.map((variant) => variant.plugin);
  const bundleOptions = current.stripAnnotations ? { stripAnnotations: true } : undefined;
  const bundled = await Promise.all(
    current.consumers.map(async (consumer) => {
      const names = consumer.size.names;
      if (!files.some((file) => consumer.modules.includes(file))) {
        return { consumer };
      }
      const chunk = await bundleConsumer(
        entry.file,
        entry.peers ?? [],
        names.length ? names : undefined,
        plugins,
        bundleOptions,
      );
      return { consumer, chunk, minified: Buffer.byteLength(chunk.code, "utf8") };
    }),
  );
  // Skip compression and source-map attribution when no minified consumer shrank.
  if (requireSaving && !bundled.some((item) => item.chunk && item.minified < item.consumer.size.minified)) {
    return undefined;
  }
  const consumers = await Promise.all(
    bundled.map(async ({ consumer, chunk }) => {
      if (!chunk) {
        return { ...consumer, size: { ...consumer.size } };
      }
      const names = consumer.size.names;
      return {
        size: await measure(chunk, names, entry.root, cache),
        code: chunk.code,
        modules: chunk.moduleIds.map((id) => resolve(id)),
        timing: timingInput(entry, chunk, names, plugins),
      };
    }),
  );
  recordMarginals(consumers);
  return consumers;
}

function recordMarginals(consumers: Consumer[]) {
  const sizes = new Map(consumers.map(({ size }) => [JSON.stringify(size.names), size.minified]));
  for (const { size } of consumers) {
    if (size.names.length < 2) {
      continue;
    }
    const prefix = sizes.get(JSON.stringify(size.names.slice(0, -1)));
    if (prefix !== undefined) {
      size.marginal = size.minified - prefix;
    }
  }
}
