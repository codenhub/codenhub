import { createHash } from "node:crypto";

/** Sections that repeat what the importers resolved to, so a change to one alone installs nothing else. */
const REPEATED_SECTIONS: ReadonlySet<string> = new Set(["catalogs"]);

/** Sections of `pnpm-workspace.yaml` that decide which versions are installed, which the lockfile then records. */
const RESOLUTION_SECTIONS: ReadonlySet<string> = new Set([
  "catalog",
  "catalogs",
  "minimumReleaseAge",
  "minimumReleaseAgeExclude",
]);

const TOP_LEVEL_KEY = /^([\w-]+):/;
const ENTRY_KEY = /^ {2}(\S.*?):(?: \{\})?$/;
const DEPENDENCY_GROUP = /^ {4}\w*[dD]ependencies:$/;
const NAME = /^ {6}(\S.*?):(?: (\S.*))?$/;
const VERSION = /^ {8}version: (\S.*)$/;

/** What the installed lockfile records, split so that one package's part can be told from the rest. */
interface Lockfile {
  /** Settings, overrides, and patches, which apply to every package. */
  settings: string;
  importers: ReadonlyMap<string, string>;
  packages: ReadonlyMap<string, string>;
  snapshots: ReadonlyMap<string, string>;
}

/** Identifies the dependencies installed for some of the workspace's packages. */
export interface InstalledDependencies {
  /**
   * Identifies everything installed for the packages, directly or through a dependency.
   * @param locations Repository-relative package folders, `.` for the root.
   * @returns An ID that changes when any of it does.
   */
  identify(locations: readonly string[]): string;
}

function unquote(value: string): string {
  return /^'.*'$/.test(value) ? value.slice(1, -1).replaceAll("''", "'") : value;
}

function splitEntries(section: string): Map<string, string> {
  const entries = new Map<string, string>();
  let key: string | undefined;
  let lines: string[] = [];
  const close = (): void => {
    if (key !== undefined) {
      entries.set(key, lines.join("\n"));
    }
    lines = [];
  };
  for (const line of section.split("\n").slice(1)) {
    const match = ENTRY_KEY.exec(line);
    if (match === null) {
      lines.push(line);
    } else {
      close();
      key = unquote(match[1] as string);
    }
  }
  close();
  return entries;
}

function normalizeLines(text: string): string {
  return text.replaceAll("\r\n", "\n");
}

function splitSections(text: string): Map<string, string> {
  const sections = new Map<string, string>();
  for (const section of text.split(/\n(?=[\w-]+:)/)) {
    sections.set(TOP_LEVEL_KEY.exec(section)?.[1] ?? "", section);
  }
  return sections;
}

/**
 * Reads the settings of `pnpm-workspace.yaml` that shape an install beyond the versions its lockfile
 * records, such as which packages may run a build script and where dependencies are placed.
 * @param text Contents of `pnpm-workspace.yaml`.
 * @returns The settings, without their comments.
 */
export function readInstallSettings(text: string): string {
  return [...splitSections(normalizeLines(text).replaceAll(/^[ \t]*#.*(?:\n|$)/gm, ""))]
    .filter(([name]) => !RESOLUTION_SECTIONS.has(name))
    .map(([, section]) => section.trimEnd())
    .join("\n");
}

function splitLockfile(text: string): Lockfile {
  const sections = splitSections(normalizeLines(text));
  const entriesOf = (name: string): Map<string, string> => splitEntries(sections.get(name) ?? "");
  const divided = new Set(["importers", "packages", "snapshots"]);
  return {
    importers: entriesOf("importers"),
    packages: entriesOf("packages"),
    settings: [...sections]
      .filter(([name]) => !divided.has(name) && !REPEATED_SECTIONS.has(name))
      .map(([, section]) => section)
      .join("\n"),
    snapshots: entriesOf("snapshots"),
  };
}

/**
 * Lists what an importer or a snapshot depends on, as name and version. An importer writes the
 * version on a line of its own, below the range it was asked for.
 */
function listDependencies(entry: string): [name: string, version: string][] {
  const found: [string, string][] = [];
  let isDependencyGroup = false;
  let name: string | undefined;
  for (const line of entry.split("\n")) {
    if (/^ {4}\S/.test(line)) {
      isDependencyGroup = DEPENDENCY_GROUP.test(line);
      continue;
    }
    const version = VERSION.exec(line)?.[1];
    if (isDependencyGroup && version !== undefined && name !== undefined) {
      found.push([name, unquote(version)]);
      continue;
    }
    const match = NAME.exec(line);
    if (isDependencyGroup && match !== null) {
      name = unquote(match[1] as string);
      if (match[2] !== undefined) {
        found.push([name, unquote(match[2])]);
      }
    }
  }
  return found;
}

/**
 * Reads pnpm's record of what it installed.
 *
 * A package's result rests on its own dependencies, not on every package's, so a version raised for
 * one package leaves the others' results standing. What cannot be followed, such as a lockfile format
 * this does not know, is identified by the whole file instead.
 * @param text Contents of `node_modules/.pnpm/lock.yaml`.
 * @returns The dependencies by package.
 */
export function readInstalledDependencies(text: string): InstalledDependencies {
  const lockfile = splitLockfile(text);
  const whole = createHash("sha256").update(text).digest("hex");

  /** Names the snapshot a dependency resolved to; an alias records the real name in its version. */
  const resolve = (name: string, version: string): string | undefined =>
    [`${name}@${version}`, version].find((key) => lockfile.snapshots.has(key));

  const linksByEntry = new Map<string, readonly (string | undefined)[]>();
  /** Lists the snapshots an entry depends on, `undefined` for one that cannot be found. */
  const linksOf = (entry: string): readonly (string | undefined)[] => {
    let links = linksByEntry.get(entry);
    if (links === undefined) {
      links = listDependencies(entry)
        // Another package of the workspace, whose own dependencies the caller names.
        .filter(([, version]) => !version.startsWith("link:"))
        .map(([name, version]) => resolve(name, version));
      linksByEntry.set(entry, links);
    }
    return links;
  };

  /** Adds what an entry reaches, and tells whether all of it could be followed. */
  const collect = (entry: string, reached: Set<string>): boolean =>
    linksOf(entry).every((key) => {
      if (key === undefined || reached.has(key)) {
        return key !== undefined;
      }
      reached.add(key);
      return collect(lockfile.snapshots.get(key) as string, reached);
    });

  const idsByImporters = new Map<string, string>();
  return {
    identify: (locations) => {
      const importers = [...new Set(locations)].sort();
      const known = idsByImporters.get(importers.join("\0"));
      if (known !== undefined) {
        return known;
      }
      const reached = new Set<string>();
      const isFollowed = importers.every((location) => {
        const importer = lockfile.importers.get(location);
        return importer !== undefined && collect(importer, reached);
      });
      if (!isFollowed) {
        return whole;
      }
      const hash = createHash("sha256");
      const add = (value: string): void => {
        hash.update(`${value}\0`);
      };
      add(lockfile.settings);
      importers.forEach((location) => add(`${location} ${lockfile.importers.get(location)}`));
      for (const key of [...reached].sort()) {
        const published = key.replace(/\(.*$/, "");
        add(`${key} ${lockfile.snapshots.get(key)} ${lockfile.packages.get(published)}`);
      }
      const id = hash.digest("hex");
      idsByImporters.set(importers.join("\0"), id);
      return id;
    },
  };
}
