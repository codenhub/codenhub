import type { PackageRelease, SizeReport } from "@codenhub/tools/release";

/** What a consumer can tell about a package from its released manifest, before reading any docs. */
export interface PackageProperties {
  /** Packages inlined into the build instead of installed, from `codenhub.bundled`. */
  bundled: string[];
  /** Number of runtime `dependencies` a consumer installs. */
  dependencyCount: number;
  /** Public entrypoints, the keys of `exports`. */
  entrypoints: string[];
  /**
   * Whether the package is a command to run rather than a library to install: it declares exactly
   * one `bin` and no library entrypoint, neither an `exports` subpath besides its manifest nor a
   * `main`, as `@codenhub/skills` does. A package with both stays a library, since a project
   * installs it to import from. One with several binaries does too: `npx <name>` cannot pick among
   * them unless one is named after the package, and installing it still works.
   */
  isCli: boolean;
  /** Whether the package is ESM-only: `type: module` and no `require` export condition. */
  isEsmOnly: boolean;
  /** Whether `sideEffects` is `false`, so bundlers can drop unused modules. */
  isSideEffectFree: boolean;
  /** Names of `peerDependencies`. */
  peerDependencies: string[];
  /** Whether the package ships TypeScript declarations. */
  shipsTypes: boolean;
}

/** A package's releases, split into what the index shows first and the rest. */
export interface PackageReleases {
  /** Every release, highest version first, pre-releases included. */
  history: PackageRelease[];
  /** The release whose tagged commit is newest, which stands in for the last publish; a backport can make it other than the highest version. */
  lastPublished?: PackageRelease;
  /** Newest stable release, which `npm install` resolves by default. */
  latest?: PackageRelease;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasCondition(value: unknown, condition: string): boolean {
  return (
    isRecord(value) &&
    Object.entries(value).some(([key, nested]) => key === condition || hasCondition(nested, condition))
  );
}

// An `exports` string, or a map of conditions with no subpath keys, is the
// root entrypoint alone; otherwise the subpath keys are the entrypoints.
function entrypointsOf(exportsField: unknown): string[] {
  if (typeof exportsField === "string" || Array.isArray(exportsField)) {
    return ["."];
  }
  const keys = isRecord(exportsField) ? Object.keys(exportsField) : [];
  const isSubpath = (key: string): boolean => key === "." || key.startsWith("./");
  if (!keys.some(isSubpath)) {
    return keys.length > 0 ? ["."] : [];
  }
  // `./package.json` is exported for tools that read the manifest, not as code to import.
  return keys.filter((key) => isSubpath(key) && key !== "./package.json");
}

/**
 * Reads a package's releases from its history.
 * @param history Releases highest version first, as `@codenhub/tools/release` records them.
 * @returns The history, its most recently published release, and its newest stable release.
 */
export function describeReleases(history: readonly PackageRelease[] = []): PackageReleases {
  const lastPublished = history.reduce<PackageRelease | undefined>(
    (newest, release) =>
      newest === undefined || Date.parse(release.date) > Date.parse(newest.date) ? release : newest,
    undefined,
  );
  return { history: [...history], lastPublished, latest: history.find((release) => !release.isPrerelease) };
}

/**
 * Derives the properties the index shows from a released manifest.
 * @param manifest Parsed `package.json`.
 * @returns The package's properties.
 */
export function describeProperties(manifest: Record<string, unknown>): PackageProperties {
  const exportsField = isRecord(manifest.exports) ? manifest.exports : {};
  const codenhub = isRecord(manifest.codenhub) ? manifest.codenhub : {};
  const names = (value: unknown): string[] => (isRecord(value) ? Object.keys(value).sort() : []);
  const entrypoints = entrypointsOf(manifest.exports);
  const binCount = typeof manifest.bin === "string" ? Number(manifest.bin !== "") : names(manifest.bin).length;
  const hasMain = typeof manifest.main === "string" && manifest.main !== "";

  return {
    bundled: Array.isArray(codenhub.bundled) ? codenhub.bundled.filter((name) => typeof name === "string") : [],
    dependencyCount: names(manifest.dependencies).length,
    entrypoints,
    isCli: binCount === 1 && entrypoints.length === 0 && !hasMain,
    isEsmOnly: manifest.type === "module" && !hasCondition(exportsField, "require"),
    isSideEffectFree: manifest.sideEffects === false,
    peerDependencies: names(manifest.peerDependencies),
    shipsTypes: typeof manifest.types === "string" || hasCondition(exportsField, "types"),
  };
}

/** Package managers the index gives a command for. */
export type PackageManager = "npm" | "pnpm" | "yarn" | "bun";

// A library is added to the project; a CLI is fetched and run without becoming
// a dependency. `yarn dlx` is Yarn 2 and later; Yarn 1 has no equivalent.
const COMMANDS: Record<"install" | "run", Record<PackageManager, string>> = {
  install: { npm: "npm install", pnpm: "pnpm add", yarn: "yarn add", bun: "bun add" },
  run: { npm: "npx", pnpm: "pnpm dlx", yarn: "yarn dlx", bun: "bunx" },
};

/**
 * The command that gets a package with a package manager: installing a library, or running a CLI.
 * @param manager Package manager the command is for.
 * @param packageName Full npm name, such as `@codenhub/validation`.
 * @param isCli Whether the package is run rather than installed (`PackageProperties.isCli`).
 * @param version Exact version to pin. Without it a library resolves its default range and a CLI
 *   runs `@latest`, so a cached copy is not reused.
 * @returns Such as `pnpm add @codenhub/validation` or `npx @codenhub/skills@latest`.
 */
export function packageCommand(manager: PackageManager, packageName: string, isCli: boolean, version?: string): string {
  const spec = version ?? (isCli ? "latest" : undefined);
  const command = COMMANDS[isCli ? "run" : "install"][manager];
  return `${command} ${spec === undefined ? packageName : `${packageName}@${spec}`}`;
}

const SIZE_UNITS = [
  [1_000_000, "MB"],
  [1000, "kB"],
] as const;

const figureFormats = new Map<string, Intl.NumberFormat>();

/**
 * Formats a byte count the way bundle sizes are usually quoted, in decimal units.
 * @param bytes Byte count.
 * @param locale The page's locale, which picks the decimal separator. Defaults to English.
 * @returns Such as `840 B`, `27.6 kB`, or `16.6 MB`; `27,6 kB` in Portuguese.
 */
export function formatBytes(bytes: number, locale = "en"): string {
  // The unit is chosen on the rounded figure, so 999,960 bytes reads `1.0 MB`, not `1000.0 kB`.
  const unit = SIZE_UNITS.find(([size]) => Number((bytes / size).toFixed(1)) >= 1);
  if (unit === undefined) {
    return `${bytes} B`;
  }

  let format = figureFormats.get(locale);
  if (format === undefined) {
    format = new Intl.NumberFormat(locale, { maximumFractionDigits: 1, minimumFractionDigits: 1 });
    figureFormats.set(locale, format);
  }
  return `${format.format(bytes / unit[0])} ${unit[1]}`;
}

/**
 * Describes what importing a package's root entrypoint costs, from its release's `size.json`.
 *
 * A root with no runtime code, such as `@codenhub/oidc`'s, which holds only types, gives no figure: `0 B` would read
 * as what the package costs, when its subpaths carry the code, and the entrypoints table shows each of them.
 * @param size The release's size report, absent for a release cut before sizes were recorded.
 * @param locale The page's locale. Defaults to English.
 * @returns Such as `27.6 kB gzip`, or `undefined` when the release has no measured root entrypoint or the root has
 * no runtime code.
 */
export function describeRootSize(size: SizeReport | undefined, locale = "en"): string | undefined {
  const root = size?.entrypoints["."];
  if (root === undefined || root.minified === 0) {
    return undefined;
  }
  return `${formatBytes(root.gzip, locale)} gzip`;
}

/**
 * Where the npm registry serves one release's tarball.
 * @param name Full npm name, such as `@codenhub/validation`.
 * @param version Released version, such as `0.4.0`.
 * @returns Such as `https://registry.npmjs.org/@codenhub/validation/-/validation-0.4.0.tgz`.
 */
export function npmTarballUrl(name: string, version: string): string {
  return `https://registry.npmjs.org/${name}/-/${name.slice(name.lastIndexOf("/") + 1)}-${version}.tgz`;
}
