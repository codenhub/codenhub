import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { parseArguments } from "../cli/parse-arguments.ts";
import { createReporter } from "../reporting/reporter.ts";
import type { WorkspacePackage } from "../workspace/discover.ts";
import { EXIT_FAILURE, EXIT_SUCCESS, type CommandContext } from "./definition.ts";
import { createTranslationsStampCommand } from "./translations-stamp-command.ts";

const OLD = "1111111111111111111111111111111111111111";
const README = "# @codenhub/example\n\nAn example.\n";
const START = "---\ntitle: Start\norder: 1\n---\n\n# Start\n\n## Install\n";

/** The blob ID git records for LF-only contents. */
function blobId(contents: string): string {
  const bytes = Buffer.from(contents, "utf8");
  return createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
}

function translatedStart(source: string, body = "# Início\n\n## Instalação\n"): string {
  return `---\ntitle: Início\norder: 1\nsource: ${source}\n---\n\n${body}`;
}

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map(async (directory) => rm(directory, { force: true, recursive: true })));
});

async function createPackage(files: Record<string, string>): Promise<WorkspacePackage> {
  const root = await mkdtemp(join(tmpdir(), "codenhub-translations-stamp-"));
  directories.push(root);
  const directory = join(root, "packages/example");
  const all = { "README.md": README, "docs/start.md": START, ...files };
  await Promise.all(
    Object.entries(all).map(async ([path, contents]) => {
      await mkdir(join(directory, path, ".."), { recursive: true });
      await writeFile(join(directory, path), contents, "utf8");
    }),
  );
  return {
    directory,
    directoryName: "example",
    isPrivate: false,
    location: "packages/example",
    manifest: { codenhub: { label: "Example", status: "experimental" }, name: "@codenhub/example" },
    name: "@codenhub/example",
    scripts: {},
    unscopedName: "example",
    workspaceDependencies: [],
  };
}

interface Run {
  code: number;
  output: string;
}

async function stamp(
  workspacePackage: WorkspacePackage,
  argv: readonly string[] = [],
  paths: readonly string[] = [],
): Promise<Run> {
  const lines: string[] = [];
  const write = (line: string) => lines.push(line);
  const context: CommandContext = {
    options: parseArguments(["translations:stamp", ...argv]).options,
    passthrough: [],
    reporter: createReporter({ useColor: false, write, writeError: write }),
    selection: { isImplicit: false, targets: [{ package: workspacePackage, paths }], unownedPaths: [] },
    tokens: [],
    workspace: { packages: [workspacePackage], root: join(workspacePackage.directory, "../..") },
  };
  const code = await createTranslationsStampCommand().run(context);
  return { code, output: lines.join("\n") };
}

async function read(workspacePackage: WorkspacePackage, path: string): Promise<string> {
  return readFile(join(workspacePackage.directory, path), "utf8");
}

describe("translations:stamp", () => {
  it("records the English's current blob ID in a stale translation whose structure matches", async () => {
    const example = await createPackage({ "docs/pt-BR/start.md": translatedStart(OLD) });

    const run = await stamp(example);

    expect(run.code).toBe(EXIT_SUCCESS);
    expect(await read(example, "docs/pt-BR/start.md")).toBe(translatedStart(blobId(START)));
    expect(run.output).toContain("docs/pt-BR/start.md");
    expect(run.output).toContain("stamped");
  });

  it("records the English's current blob ID in a stale translated README", async () => {
    const example = await createPackage({ "README.pt-BR.md": `<!-- source: ${OLD} -->\n\n# @codenhub/example\n` });

    const run = await stamp(example);

    expect(run.code).toBe(EXIT_SUCCESS);
    expect(await read(example, "README.pt-BR.md")).toBe(`<!-- source: ${blobId(README)} -->\n\n# @codenhub/example\n`);
  });

  it("leaves a stale translation whose headings differ from the English, and fails", async () => {
    const outdated = translatedStart(OLD, "# Início\n");
    const example = await createPackage({ "docs/pt-BR/start.md": outdated });

    const run = await stamp(example);

    expect(run.code).toBe(EXIT_FAILURE);
    expect(await read(example, "docs/pt-BR/start.md")).toBe(outdated);
    expect(run.output).toContain("1 headings here but 2 in docs/start.md");
  });

  it("leaves a stale translation whose order differs from the English, and fails", async () => {
    const outdated = translatedStart(OLD).replace("order: 1", "order: 2");
    const example = await createPackage({ "docs/pt-BR/start.md": outdated });

    const run = await stamp(example);

    expect(run.code).toBe(EXIT_FAILURE);
    expect(await read(example, "docs/pt-BR/start.md")).toBe(outdated);
    expect(run.output).toContain("order is 2 here but 1");
  });

  it("leaves a translation without a source, and fails", async () => {
    const unsourced = translatedStart(OLD).replace(`source: ${OLD}\n`, "");
    const example = await createPackage({ "docs/pt-BR/start.md": unsourced });

    const run = await stamp(example);

    expect(run.code).toBe(EXIT_FAILURE);
    expect(await read(example, "docs/pt-BR/start.md")).toBe(unsourced);
    expect(run.output).toContain("Missing source");
  });

  it("reports a current translation as current without rewriting it", async () => {
    const current = translatedStart(blobId(START));
    const example = await createPackage({ "docs/pt-BR/start.md": current });

    const run = await stamp(example);

    expect(run.code).toBe(EXIT_SUCCESS);
    expect(await read(example, "docs/pt-BR/start.md")).toBe(current);
    expect(run.output).toContain("current");
  });

  it("writes nothing on a dry run", async () => {
    const example = await createPackage({ "docs/pt-BR/start.md": translatedStart(OLD) });

    const run = await stamp(example, ["--dry-run"]);

    expect(run.code).toBe(EXIT_SUCCESS);
    expect(await read(example, "docs/pt-BR/start.md")).toBe(translatedStart(OLD));
    expect(run.output).toContain("would stamp");
  });

  it("stamps only the translations a path selector names", async () => {
    const readme = `<!-- source: ${OLD} -->\n\n# @codenhub/example\n`;
    const example = await createPackage({ "README.pt-BR.md": readme, "docs/pt-BR/start.md": translatedStart(OLD) });

    await stamp(example, [], ["docs/pt-BR"]);

    expect(await read(example, "docs/pt-BR/start.md")).toBe(translatedStart(blobId(START)));
    expect(await read(example, "README.pt-BR.md")).toBe(readme);
  });

  it("prints one machine-readable entry per translation with --json", async () => {
    const example = await createPackage({
      "README.pt-BR.md": `<!-- source: ${blobId(README)} -->\n\n# @codenhub/example\n`,
      "docs/pt-BR/start.md": translatedStart(OLD),
    });

    const run = await stamp(example, ["--json"]);

    expect(JSON.parse(run.output)).toMatchObject({
      command: "translations:stamp",
      outcome: "passed",
      results: [
        { english: "README.md", outcome: "current", package: "@codenhub/example", translation: "README.pt-BR.md" },
        {
          english: "docs/start.md",
          outcome: "stamped",
          package: "@codenhub/example",
          source: blobId(START),
          translation: "docs/pt-BR/start.md",
        },
      ],
      selection: ["@codenhub/example"],
    });
  });
});
