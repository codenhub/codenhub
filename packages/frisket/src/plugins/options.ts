import { splitContent } from "../content.ts";
import { type Shown } from "../core/claims.ts";
import { shownByKeep } from "../core/keep.ts";
import { checkConfig, checkContent } from "../core/validate.ts";
import { MIN_NODE_MAJOR } from "../node.ts";
import { type LanguageTable, languagesOf } from "../readers.ts";
import { type CheckedConfig, type Config, listedStylesheets } from "../source.ts";
import { kindsOf, type UnreferencedKind } from "../unreferenced.ts";
import { pluginError } from "./errors.ts";

/* What both plugins take, checked the same way: the content first, so a
   mistake in it reads with an example of the right form, then the sources.
   Each relative path is read from `base`, the folder the plugin's paths start
   from; without it, the configuration is only checked, and lists no source. */
export function readOptions(
  label: string,
  config: Config,
  base: string | undefined,
): {
  sources: CheckedConfig["sources"];
  content: readonly string[];
  isScanning: boolean;
  keep: Shown;
  languages: LanguageTable;
  dropUnreferenced: ReadonlySet<UnreferencedKind>;
  report: string | undefined;
} {
  assertNodeVersion(label, process.versions.node);

  const content = readContentOption(label, (config ?? {}) as Config);

  try {
    const { sources, scan, keep, languages, dropUnreferenced, report } = checkConfig(
      config,
      "the configuration",
      "pass frisket({ stylesheets: [...] })",
      // Without the folder, before the plugin knows it, the paths are left unread.
      (entry, entryLabel) => (base === undefined ? [] : listedStylesheets(entry, entryLabel, base)),
      // With none, the plugin lists the project's own stylesheets when it starts.
      true,
      base,
    );

    if (scan === false && splitContent(content).include.length === 0) {
      throw new Error(
        'the configuration: scan is false, so only content is read, and it names no file; list the files to read, as in content: ["src/**/*.html"], or remove scan: false.',
      );
    }

    return {
      sources,
      content,
      isScanning: scan !== false,
      keep: shownByKeep(keep ?? [], "the configuration"),
      languages: languagesOf(languages ?? {}, "the configuration"),
      dropUnreferenced: kindsOf(dropUnreferenced ?? true),
      report: report?.trim(),
    };
  } catch (error) {
    throw pluginError(label, (error as Error).message);
  }
}

// The scan's `fs.globSync` needs Node.js 24, while Vite 5 runs on Node.js 18.
export function assertNodeVersion(label: string, nodeVersion: string): void {
  if (Number.parseInt(nodeVersion, 10) < MIN_NODE_MAJOR) {
    throw pluginError(label, `this plugin needs Node.js ${MIN_NODE_MAJOR} or newer; this is Node.js ${nodeVersion}.`);
  }
}

// A copy, so a configuration that changes its array later does not change what is read.
function readContentOption(label: string, { content }: Config): readonly string[] {
  if (content === undefined) {
    return [];
  }
  if (!Array.isArray(content) || !content.every((entry) => typeof entry === "string")) {
    throw pluginError(label, `content must be an array of paths or globs, as in content: ["../shared/**/*.html"].`);
  }
  checkContent(content, label);
  try {
    splitContent(content);
  } catch (error) {
    throw pluginError(label, (error as Error).message);
  }

  return [...content];
}
