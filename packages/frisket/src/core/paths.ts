/** The path operations a build uses, which `node:path` gives in Node.js and `posix` gives in the browser. */
export interface Paths {
  readonly sep: string;
  resolve(...paths: string[]): string;
  relative(from: string, to: string): string;
  dirname(file: string): string;
  basename(file: string): string;
  isAbsolute(file: string): boolean;
  /** Whether a file is there, where the build can look; without it, a path is read by its form alone. */
  isFile?(file: string): boolean;
}

/**
 * POSIX paths with no file system and no working directory: a relative path resolves to itself,
 * normalized, so a file named `views/page.html` is named that way in every message.
 */
export const posix: Paths = {
  sep: "/",
  resolve: (...paths) => {
    const from = paths.findLastIndex((part) => part.startsWith("/"));

    return normalize(paths.slice(Math.max(from, 0)).join("/"));
  },
  relative: (from, to) => {
    const [fromPath, toPath] = [normalize(from), normalize(to)];

    // One from the root and one relative to it: no relative path reaches between them.
    if (fromPath.startsWith("/") !== toPath.startsWith("/")) {
      return toPath;
    }

    const fromParts = partsOf(fromPath);
    const toParts = partsOf(toPath);
    let shared = 0;

    while (shared < fromParts.length && fromParts[shared] === toParts[shared]) {
      shared++;
    }

    return [...fromParts.slice(shared).map(() => ".."), ...toParts.slice(shared)].join("/");
  },
  dirname: (file) => {
    const normal = normalize(file);
    const slash = normal.lastIndexOf("/");

    return slash === -1 ? "." : slash === 0 ? "/" : normal.slice(0, slash);
  },
  basename: (file) => normalize(file).split("/").at(-1)!,
  isAbsolute: (file) => file.startsWith("/"),
};

function normalize(file: string): string {
  const isAbsolute = file.startsWith("/");
  const parts: string[] = [];

  for (const part of file.split("/")) {
    if (part === "" || part === ".") {
      continue;
    }
    if (part === ".." && parts.length > 0 && parts.at(-1) !== "..") {
      parts.pop();
    } else if (part !== ".." || !isAbsolute) {
      parts.push(part);
    }
  }

  const joined = parts.join("/");

  return isAbsolute ? `/${joined}` : joined || ".";
}

function partsOf(normal: string): string[] {
  return normal.split("/").filter((part) => part !== "" && part !== ".");
}

/**
 * `file` as every message, report, and warning names it: with `/` between its parts on every
 * system, given the separator `sep` its paths are written with, so a Windows path reads as a
 * POSIX one and a POSIX name that holds a `\` stays as it is.
 */
export function slashed(file: string, sep: string): string {
  return sep === "\\" ? file.replaceAll("\\", "/") : file;
}
