import { createHash } from "node:crypto";
import { relative, resolve } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

import type { OutputChunk, Plugin } from "rolldown";

import { BUNDLER, bundleConsumer } from "./bundle.ts";
import { importSets } from "./measurement.ts";
import { attributeBytes, type SourceSize } from "./size-attribution.ts";
import { planVariants, type Variant } from "./splits.ts";

export interface Entry {
  packageName?: string;
  root: string;
  file: string;
  peers?: readonly string[];
  /** Only opt in when the project declares unused modules safe to drop. */
  sideEffectFree?: boolean;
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
  zlib: process.versions.zlib,
  brotli: process.versions.brotli,
};

export function hash(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export function measureCode(source: string) {
  const code = Buffer.from(source);
  return {
    minified: code.length,
    gzip: gzipSync(code, { level: encoding.gzipLevel }).length,
    brotli: brotliCompressSync(code, { params: { [constants.BROTLI_PARAM_QUALITY]: encoding.brotliQuality } }).length,
    sha256: hash(source),
  };
}

async function measure(chunk: OutputChunk, names: string[], root: string): Promise<Measurement> {
  return {
    names,
    ...measureCode(chunk.code),
    files: await attributeBytes(chunk, root),
  };
}

export interface Consumer {
  size: Measurement;
  code: string;
  modules: string[];
}

export interface Analysis {
  consumers: Consumer[];
  missing: string[][];
  paths: Map<string, string[]>;
}

/** Measure all runtime exports, the complete entry and selected real combinations. */
export async function analyze(entry: Entry): Promise<Analysis> {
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
  const whole = await bundleConsumer(entry.file, entry.peers ?? [], undefined, [trace]);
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
      const chunk = names.length ? await bundleConsumer(entry.file, entry.peers ?? [], names) : whole;
      return {
        size: await measure(chunk, names, entry.root),
        code: chunk.code,
        modules: chunk.moduleIds.map((id) => resolve(id)),
      };
    }),
  );
  recordMarginals(consumers);
  return { consumers, missing, paths };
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
  kind: Variant["kind"];
  records: number;
  file: string;
  declarations: string[];
  path: string[];
  consumers: Consumer[];
  changes: ReturnType<typeof compare>["changes"];
}

/** Compare all affected imports, including the complete entry. */
export async function search(entry: Entry, current: Analysis): Promise<Candidate[]> {
  if (!entry.sideEffectFree) {
    return [];
  }
  const singles = current.consumers.filter(({ size }) => size.names.length === 1);
  const modules = [...new Set(singles.flatMap((consumer) => consumer.modules))]
    .filter((file) => current.paths.has(file))
    .sort();
  const candidates: Candidate[] = [];
  const plans = await Promise.all(modules.map((file) => planVariants(file, entry.root, entry.packageName)));
  for (const variant of plans.flat()) {
    const file = resolve(entry.root, variant.file);
    // oxlint-disable-next-line no-await-in-loop -- each variant already bundles all affected consumers in parallel.
    const consumers = await tryVariant(entry, current, variant, file);
    const { changes } = compare(
      current.consumers.map((c) => c.size),
      consumers.map((c) => c.size),
    );
    if (changes.some((change) => change.delta !== null && change.delta < 0)) {
      candidates.push({
        kind: variant.kind,
        records: variant.records,
        file: variant.file,
        declarations: variant.names,
        path: current.paths.get(file)!.map((id) => relative(entry.root, id).replaceAll("\\", "/")),
        consumers,
        changes,
      });
    }
  }
  // Standalone savings overlap. Rank by the largest single reduction, never their sum.
  const best = (candidate: Candidate) => Math.min(...candidate.changes.map((change) => change.delta ?? 0));
  return candidates.sort((a, b) => best(a) - best(b));
}

async function tryVariant(entry: Entry, current: Analysis, variant: Variant, file: string): Promise<Consumer[]> {
  const consumers = await Promise.all(
    current.consumers.map(async (consumer) => {
      const names = consumer.size.names;
      if (!consumer.modules.includes(file)) {
        return { ...consumer, size: { ...consumer.size } };
      }
      const chunk = await bundleConsumer(entry.file, entry.peers ?? [], names.length ? names : undefined, [
        variant.plugin,
      ]);
      return { size: await measure(chunk, names, entry.root), code: chunk.code, modules: chunk.moduleIds };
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
