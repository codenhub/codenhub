import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve, sep } from "node:path";

import type { OutputChunk } from "rolldown";
import { parseAst } from "rolldown/parseAst";
import { minifySync } from "rolldown/utils";

import type { Project } from "./report.ts";

/** One installed copy of a package that retains duplicated code. */
export interface DuplicateCopy {
  /** Package name, such as `lib` or `@scope/lib`. */
  package: string;
  /** The copy's `package.json` version, when it has one. */
  version?: string;
  /** Output chunk file names holding this copy's duplicated modules, sorted. */
  chunks: string[];
}

/** Modules retained byte for byte in every copy of one set of packages. */
export interface Duplicate {
  /** At least two copies, sorted by package, version, then chunks; labels repeat for two installs of one version. */
  copies: DuplicateCopy[];
  /** Distinct duplicated modules, counted once. */
  modules: number;
  /** Estimated minified bytes of one copy of those modules. */
  minified: number;
  /** Bytes the bundle would shed if one copy remained: `minified × (copies − 1)`. */
  extra: number;
}

export interface Duplicates {
  /** Sum of every group's `extra`. */
  extra: number;
  /** Largest `extra` first. */
  groups: Duplicate[];
}

// Workaround for codenhub/codenhub#1046: use the last node_modules segment even for directly nested packages.
const DEPENDENCY = /\/node_modules\/((?:@[^/]+\/)?[^/]+)\/(?!(?:.*\/)?node_modules\/)/u;
// Rolldown prefixes each rendered module with a `// <relative path>` line.
const HEADER = /^\/\/ [^\n]*\n/u;
// Rolldown deconflicts names that collide in one chunk as `name$1`, so two
// copies of one source can render differently only by that suffix.
const RENAMED = /\$\d+$/u;

function normalize(code: string) {
  if (!/\$\d/u.test(code)) {
    return code;
  }
  // A text replacement would also conflate "price$1" and "price$2", or
  // obj.price$1 and obj.price$2. Only undo suffixes on identifiers.
  const edits = new Map<number, number>();
  function visit(value: unknown) {
    if (!value || typeof value !== "object") {
      return;
    }
    const node = value as Record<string, unknown>;
    if (node.type === "Identifier" && typeof node.name === "string" && typeof node.end === "number") {
      const suffix = RENAMED.exec(node.name);
      if (suffix && suffix.index > 0) {
        edits.set(node.end - suffix[0].length, node.end);
      }
      return;
    }
    for (const [key, child] of Object.entries(node)) {
      if ((!node.computed && (key === "property" || key === "key")) || node.shorthand) {
        continue;
      }
      visit(child);
    }
  }
  try {
    visit(parseAst(code).body);
  } catch {
    return code;
  }
  for (const [start, end] of [...edits].sort(([a], [b]) => b - a)) {
    code = code.slice(0, start) + code.slice(end);
  }
  return code;
}

function version(root: string, cache: Map<string, string | undefined>) {
  if (!cache.has(root)) {
    let value: string | undefined;
    try {
      const manifest: unknown = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
      const field = (manifest as { version?: unknown } | null)?.version;
      value = typeof field === "string" ? field : undefined;
    } catch {
      value = undefined;
    }
    cache.set(root, value);
  }
  return cache.get(root);
}

function estimate(code: string) {
  try {
    const result = minifySync("module.js", code, { module: false });
    if (!result.errors.length) {
      return Buffer.byteLength(result.code);
    }
  } catch {
    // Fall back to the rendered size below.
  }
  return Buffer.byteLength(code);
}

/**
 * Finds module code retained identically by distinct installed packages, such
 * as two copies of one dependency, in an application's Rolldown chunks. The
 * result names packages, versions and chunk file names only, never paths or
 * code. Modules outside a package, such as the application's own, are skipped.
 */
export function duplicates(chunks: Pick<OutputChunk, "fileName" | "modules">[], project: Project): Duplicates {
  const roots = Object.values(project.entries).map((entry) => ({
    root: resolve(entry.root) + sep,
    name: entry.packageName ?? project.name,
  }));
  const owner = (id: string) => {
    const path = id.replaceAll("\\", "/");
    const match = DEPENDENCY.exec(path);
    if (match) {
      return { root: path.slice(0, match.index + match[0].length - 1), name: match[1] };
    }
    const file = resolve(id) + sep;
    const own = roots.find((candidate) => candidate.name && file.startsWith(candidate.root));
    return own && { root: own.root, name: own.name! };
  };
  // Normalized code → package root → copy details.
  const seen = new Map<string, { code: string; copies: Map<string, { name: string; chunks: Set<string> }> }>();
  for (const chunk of chunks) {
    for (const [id, module] of Object.entries(chunk.modules)) {
      if (id.startsWith("\0") || !module.code) {
        continue;
      }
      const pkg = owner(id.split("?")[0]);
      const code = normalize(module.code.replace(HEADER, ""));
      if (!pkg || !code.trim()) {
        continue;
      }
      const key = createHash("sha256").update(code).digest("hex");
      const entry = seen.get(key) ?? { code, copies: new Map() };
      seen.set(key, entry);
      const copy = entry.copies.get(pkg.root) ?? { name: pkg.name, chunks: new Set() };
      entry.copies.set(pkg.root, copy);
      copy.chunks.add(chunk.fileName);
    }
  }
  const versions = new Map<string, string | undefined>();
  const groups = new Map<string, { copies: DuplicateCopy[]; modules: number; minified: number }>();
  for (const { code, copies } of seen.values()) {
    if (copies.size < 2) {
      continue;
    }
    const roots = [...copies.keys()].sort();
    const key = roots.join("\0");
    const group = groups.get(key) ?? {
      copies: roots.map((root) => ({ package: copies.get(root)!.name, version: version(root, versions), chunks: [] })),
      modules: 0,
      minified: 0,
    };
    groups.set(key, group);
    group.modules += 1;
    group.minified += estimate(code);
    roots.forEach((root, i) => {
      group.copies[i].chunks = [...new Set([...group.copies[i].chunks, ...copies.get(root)!.chunks])].sort();
    });
  }
  const label = (copy: DuplicateCopy) => [copy.package, copy.version ?? "", ...copy.chunks].join("\0");
  const result = [...groups.values()].map(({ copies, modules, minified }) => ({
    copies: copies
      .map((copy) => (copy.version === undefined ? { package: copy.package, chunks: copy.chunks } : copy))
      .sort((a, b) => (label(a) < label(b) ? -1 : label(a) > label(b) ? 1 : 0)),
    modules,
    minified,
    extra: minified * (copies.length - 1),
  }));
  const key = (group: Duplicate) => group.copies.map(label).join("\u0001");
  result.sort((a, b) => b.extra - a.extra || (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
  return { extra: result.reduce((sum, group) => sum + group.extra, 0), groups: result };
}
