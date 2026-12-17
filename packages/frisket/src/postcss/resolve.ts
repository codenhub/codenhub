import fs from "node:fs";
import path from "node:path";

// The conditions a package's `exports` is read by for a stylesheet, as webpack's css-loader and Vite read it.
const CONDITIONS = new Set(["style", "default"]);
// Those Sass's package importer reads it by for a `pkg:` URL.
const SASS_CONDITIONS = new Set(["sass", "style", "default"]);

/**
 * The file an `@import` of `request` reaches from the folder `dir`, as the system resolves it, or
 * `undefined` when it reaches none. A relative or absolute path is a file; a package's name, with
 * a subpath or without, is resolved as `postcss-import` and webpack's css-loader resolve it: from
 * the nearest `node_modules` that holds the package, by its `exports` with the `style` condition,
 * then by its `style` field, with `.css` added to a subpath that lacks it. A leading `~`, as
 * webpack writes a package's import, or `npm:`, as Parcel writes it, is dropped. A Sass `pkg:`
 * URL is resolved as Sass's own package importer resolves it.
 */
export function resolveImport(request: string, dir: string): string | undefined {
  const isSassUrl = request.startsWith("pkg:");
  const name = withoutPrefix(request);

  if (/^\.{0,2}[\\/]/.test(name) || path.isAbsolute(name)) {
    return isSassUrl ? undefined : fileAt(path.resolve(dir, name));
  }

  const found = packageNamed(name, dir);

  if (found === undefined) {
    return undefined;
  }

  return isSassUrl ? inSassPackage(found.root, found.subpath) : inPackage(found.root, found.subpath);
}

/**
 * The folder of the package an `@import` of `request` names by its name from the folder `dir`, as
 * {@link resolveImport} finds it, or `undefined` when `request` names a path or no package is there.
 */
export function packageFolderOf(request: string, dir: string): string | undefined {
  const name = withoutPrefix(request);

  return /^\.{0,2}[\\/]/.test(name) || path.isAbsolute(name) ? undefined : packageNamed(name, dir)?.root;
}

// The nearest folder of the package `name` names, and the subpath after its name.
function packageNamed(name: string, dir: string): { root: string; subpath: string } | undefined {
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
      return { root, subpath };
    }
    if (path.dirname(folder) === folder) {
      return undefined;
    }
  }
}

/** `request` without what a tool writes before a package's name: webpack's `~`, Parcel's `npm:`, or Sass's `pkg:`. */
export function withoutPrefix(request: string): string {
  return request.replace(/^(?:~(?=[^/\\])|npm:|pkg:)/, "");
}

/** Whether Sass finds a file of its own for `widgets.css` named without `.css`, as `widgets.scss` or `_widgets.sass`, which it loads first. */
export function hasSassBeside(file: string): boolean {
  const base = path.join(path.dirname(file), path.basename(file, path.extname(file)));
  const partial = path.join(path.dirname(file), `_${path.basename(base)}`);

  return [base, partial].some((each) => fs.existsSync(`${each}.scss`) || fs.existsSync(`${each}.sass`));
}

function inPackage(root: string, subpath: string): string | undefined {
  const manifest = manifestOf(root);
  const exported = manifest.exports === undefined ? undefined : exportOf(manifest.exports, `.${subpath}`, CONDITIONS);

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

/* What Sass's package importer loads: by `exports`, the first of the `sass`,
   `style`, and `default` conditions the package lists; else, for the package
   itself, its `sass` field, its `style` field, or its index file; else the
   file below the package. A path without an extension reaches Sass's own
   file first, as `index.scss` before `index.css`. */
function inSassPackage(root: string, subpath: string): string | undefined {
  const manifest = manifestOf(root);
  const hasExtension = path.posix.extname(subpath) !== "";
  const wanted = subpath === "" || hasExtension ? subpath : `${subpath}.css`;
  const exported =
    manifest.exports === undefined ? undefined : exportOf(manifest.exports, `.${wanted}`, SASS_CONDITIONS);
  const field =
    subpath === ""
      ? [manifest.sass, manifest.style].find((entry): entry is string => typeof entry === "string")
      : undefined;
  const file = path.join(root, exported ?? field ?? (subpath === "" ? "index.css" : wanted));

  return !hasExtension && exported === undefined && field === undefined && hasSassBeside(file)
    ? undefined
    : fileAt(file);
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

function manifestOf(root: string): { exports?: unknown; style?: unknown; sass?: unknown; main?: unknown } {
  try {
    const manifest: unknown = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));

    return typeof manifest === "object" && manifest !== null ? (manifest as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/* The path `exports` maps `subpath` to, as Node.js reads it with
   `conditions`: an exact key, else the pattern with the longest part before
   its `*`. */
function exportOf(exports: unknown, subpath: string, conditions: ReadonlySet<string>): string | undefined {
  const map =
    typeof exports === "object" && exports !== null && !Array.isArray(exports) && Object.keys(exports).some(isSubpath)
      ? (exports as Record<string, unknown>)
      : { ".": exports };

  if (Object.hasOwn(map, subpath)) {
    return targetOf(map[subpath], undefined, conditions);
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

  return best === undefined ? undefined : targetOf(map[best.key], best.match, conditions);
}

function isSubpath(key: string): boolean {
  return key.startsWith(".");
}

// A target's path, the first that one of `conditions` leads to, with `*` replaced by `match`.
function targetOf(target: unknown, match: string | undefined, conditions: ReadonlySet<string>): string | undefined {
  if (typeof target === "string") {
    return target.startsWith("./") ? (match === undefined ? target : target.replaceAll("*", match)) : undefined;
  }
  if (Array.isArray(target)) {
    for (const entry of target) {
      const found = targetOf(entry, match, conditions);

      if (found !== undefined) {
        return found;
      }
    }

    return undefined;
  }
  if (typeof target === "object" && target !== null) {
    for (const [condition, value] of Object.entries(target)) {
      const found = conditions.has(condition) ? targetOf(value, match, conditions) : undefined;

      if (found !== undefined) {
        return found;
      }
    }
  }

  return undefined;
}
