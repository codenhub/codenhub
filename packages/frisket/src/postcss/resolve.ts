import fs from "node:fs";
import path from "node:path";

// The conditions a package's `exports` is read by for a stylesheet, as webpack's css-loader and Vite read it.
const CONDITIONS = new Set(["style", "default"]);

/**
 * The file an `@import` of `request` reaches from the folder `dir`, as the system resolves it, or
 * `undefined` when it reaches none. A relative or absolute path is a file; a package's name, with
 * a subpath or without, is resolved as `postcss-import` and webpack's css-loader resolve it: from
 * the nearest `node_modules` that holds the package, by its `exports` with the `style` condition,
 * then by its `style` field, with `.css` added to a subpath that lacks it. A leading `~`, as
 * webpack writes a package's import, is dropped.
 */
export function resolveImport(request: string, dir: string): string | undefined {
  const name = /^~[^/\\]/.test(request) ? request.slice(1) : request;

  if (/^\.{0,2}[\\/]/.test(name) || path.isAbsolute(name)) {
    return fileAt(path.resolve(dir, name));
  }
  // A URL, as `https://…` or `data:…`, is no package.
  if (/^[a-z][a-z\d+.-]+:/i.test(name)) {
    return undefined;
  }

  const bare = /^((?:@[^/\\]+\/)?[^/\\]+)(\/.*)?$/.exec(name);

  if (bare === null) {
    return undefined;
  }

  const [, packageName, subpath = ""] = bare;

  // The nearest package wins, as Node.js finds it, though it lacks the file.
  for (let folder = path.resolve(dir); ; folder = path.dirname(folder)) {
    const root = path.join(folder, "node_modules", packageName!);

    if (isFolder(root)) {
      return inPackage(root, subpath);
    }
    if (path.dirname(folder) === folder) {
      return undefined;
    }
  }
}

function inPackage(root: string, subpath: string): string | undefined {
  const manifest = manifestOf(root);
  const exported = manifest.exports === undefined ? undefined : exportOf(manifest.exports, `.${subpath}`);

  if (exported !== undefined) {
    return fileAt(path.join(root, exported));
  }
  /* What `postcss-import` reads, which ignores `exports`: the `style` field,
     else a `main` that is a stylesheet, else `index.css`. */
  if (subpath === "") {
    const main = typeof manifest.main === "string" && /\.css$/i.test(manifest.main) ? manifest.main : undefined;
    const entry = typeof manifest.style === "string" ? manifest.style : (main ?? "index.css");

    return fileAt(path.join(root, entry));
  }

  return fileAt(path.join(root, subpath));
}

// `file`, or `file` with `.css` added, as the system resolves it, when it is a file.
function fileAt(file: string): string | undefined {
  for (const candidate of [file, `${file}.css`]) {
    try {
      const real = fs.realpathSync.native(candidate);

      if (fs.statSync(real).isFile()) {
        return real;
      }
    } catch {
      // Not there; the next candidate may be.
    }
  }

  return undefined;
}

function isFolder(folder: string): boolean {
  try {
    return fs.statSync(folder).isDirectory();
  } catch {
    return false;
  }
}

function manifestOf(root: string): { exports?: unknown; style?: unknown; main?: unknown } {
  try {
    const manifest: unknown = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));

    return typeof manifest === "object" && manifest !== null ? (manifest as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/* The path `exports` maps `subpath` to, as Node.js reads it with the
   stylesheet's conditions: an exact key, else the pattern with the longest
   part before its `*`. */
function exportOf(exports: unknown, subpath: string): string | undefined {
  const map =
    typeof exports === "object" && exports !== null && !Array.isArray(exports) && Object.keys(exports).some(isSubpath)
      ? (exports as Record<string, unknown>)
      : { ".": exports };

  if (Object.hasOwn(map, subpath)) {
    return targetOf(map[subpath], undefined);
  }

  let best: { key: string; match: string } | undefined;

  for (const key of Object.keys(map)) {
    const star = key.indexOf("*");

    if (star === -1) {
      continue;
    }

    const before = key.slice(0, star);
    const after = key.slice(star + 1);

    if (
      subpath.length >= key.length &&
      subpath.startsWith(before) &&
      subpath.endsWith(after) &&
      (best === undefined || before.length > best.key.indexOf("*"))
    ) {
      best = { key, match: subpath.slice(before.length, subpath.length - after.length) };
    }
  }

  return best === undefined ? undefined : targetOf(map[best.key], best.match);
}

function isSubpath(key: string): boolean {
  return key.startsWith(".");
}

// A target's path, the first that a condition this reads leads to, with `*` replaced by `match`.
function targetOf(target: unknown, match: string | undefined): string | undefined {
  if (typeof target === "string") {
    return target.startsWith("./") ? (match === undefined ? target : target.replaceAll("*", match)) : undefined;
  }
  if (Array.isArray(target)) {
    for (const entry of target) {
      const found = targetOf(entry, match);

      if (found !== undefined) {
        return found;
      }
    }

    return undefined;
  }
  if (typeof target === "object" && target !== null) {
    for (const [condition, value] of Object.entries(target)) {
      const found = CONDITIONS.has(condition) ? targetOf(value, match) : undefined;

      if (found !== undefined) {
        return found;
      }
    }
  }

  return undefined;
}
