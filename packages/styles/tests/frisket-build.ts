import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const packageRoot = path.resolve(import.meta.dirname, "..");
// The command `frisket` installs, beside the module its root export names.
const FRISKET = path.join(path.dirname(createRequire(import.meta.url).resolve("frisket")), "cli.js");

/**
 * Builds a stylesheet the way a project without a bundler builds it:
 * `frisket build` over `files`, with this package's preset, `styles()` from
 * its build in `dist/`, as the only preset.
 */
export function frisketBuild(files: Readonly<Record<string, string>>, aesthetics: readonly string[] = []): string {
  const project = mkdtempSync(path.join(tmpdir(), "styles-frisket-build-"));

  try {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(project, name)), { recursive: true });
      writeFileSync(path.join(project, name), text);
    }
    writeFileSync(
      path.join(project, "frisket.config.mjs"),
      [
        `import styles from ${JSON.stringify(pathToFileURL(path.join(packageRoot, "dist", "frisket.js")).href)};`,
        `export default { presets: [styles({ aesthetics: ${JSON.stringify(aesthetics)} })] };`,
        "",
      ].join("\n"),
    );
    execFileSync(
      process.execPath,
      [FRISKET, "build", ...Object.keys(files).flatMap((name) => ["--content", name]), "-o", "out.css"],
      { cwd: project, stdio: "pipe" },
    );

    return readFileSync(path.join(project, "out.css"), "utf8");
  } finally {
    rmSync(project, { force: true, recursive: true });
  }
}
