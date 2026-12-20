import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { buildLlmsFull, listLlmsFullSources } from "../documentation/llms-full.ts";
import type { WorkspacePackage } from "../workspace/discover.ts";
import { createChangelogRules } from "./changelog-rules.ts";
import { createDocumentationRules } from "./documentation-rules.ts";
import type { CheckRule, Finding } from "./rule.ts";

const INDEX = "---\ntitle: Example\n---\n\n# Example\n";
const README = "# @codenhub/example\n\n[Docs](docs/index.md)\n";
const LLMS = "# @codenhub/example\n\n> Example package.\n\n## Docs\n\n- [Index](docs/index.md): Entrypoint.\n";

interface PackageOverrides {
  files?: Record<string, string>;
  manifest?: Record<string, unknown>;
  name?: string;
  omit?: readonly string[];
}

/**
 * Writes a package that satisfies every documentation rule, minus any overrides.
 * @param overrides Extra files, manifest fields, and surfaces to leave out.
 * @returns The workspace package the rules should inspect.
 */
async function createDocumentedPackage(overrides: PackageOverrides = {}): Promise<WorkspacePackage> {
  const directory = await mkdtemp(join(tmpdir(), "codenhub-docs-rule-"));
  await mkdir(join(directory, "docs"), { recursive: true });

  const surfaces: Record<string, string> = {
    "README.md": README,
    "docs/index.md": INDEX,
    "llms.txt": LLMS,
    ...overrides.files,
  };
  const omit = new Set(overrides.omit ?? []);
  await Promise.all(
    Object.entries(surfaces)
      .filter(([path]) => !omit.has(path))
      .map(async ([path, contents]) => {
        await mkdir(join(directory, path, ".."), { recursive: true });
        await writeFile(join(directory, path), contents, "utf8");
      }),
  );
  if (!omit.has("llms-full.txt")) {
    const sources = await listLlmsFullSources(directory);
    await writeFile(join(directory, "llms-full.txt"), await buildLlmsFull(directory, sources), "utf8");
  }

  return {
    directory,
    directoryName: "example",
    isPrivate: false,
    location: "packages/example",
    manifest: {
      codenhub: { label: "Example", status: "active", docs: {} },
      name: "@codenhub/example",
      ...overrides.manifest,
    },
    name: overrides.name ?? "@codenhub/example",
    scripts: {},
    unscopedName: "example",
    workspaceDependencies: [],
  };
}

async function runRule(
  name: string,
  workspacePackage: WorkspacePackage,
  workspacePackages: readonly WorkspacePackage[] = [workspacePackage],
): Promise<Finding[]> {
  const rule = createDocumentationRules(workspacePackages).find((candidate: CheckRule) => candidate.name === name);
  return rule === undefined ? [] : rule.run({ includePack: false, package: workspacePackage });
}

describe("documentation rule", () => {
  it("reports nothing for a package that satisfies every surface", async () => {
    expect(await runRule("documentation", await createDocumentedPackage())).toEqual([]);
  });

  it("holds translations to the English rules without counting them as English pages", async () => {
    const source = `source: ${"a".repeat(40)}`;
    const workspacePackage = await createDocumentedPackage({
      files: {
        "README.pt-BR.md": `<!-- source: ${"a".repeat(40)} -->\n\n# @codenhub/example\n\n[Docs](docs/pt-BR/index.md)\n`,
        "docs/pt-BR/index.md": `---\ntitle: Exemplo\n${source}\n---\n\n# Exemplo\n\n[English](../index.md)\n`,
      },
    });

    expect(await runRule("documentation", workspacePackage)).toEqual([]);
  });

  it("checks a translation's links, H1, and frontmatter like the English", async () => {
    const workspacePackage = await createDocumentedPackage({
      files: {
        "README.es.md": "# One\n\n# Two\n",
        "docs/es/index.md": `---\ntitle: Ejemplo\norder: 1\n---\n\n# Ejemplo\n\n[Gone](./gone.md)\n`,
      },
    });

    expect((await runRule("documentation", workspacePackage)).map(({ code, location }) => [code, location])).toEqual([
      ["documentation/invalid-heading-count", "README.es.md"],
      ["documentation/invalid-frontmatter", "docs/es/index.md"],
      ["documentation/missing-target", "docs/es/index.md"],
    ]);
  });

  it("reports a missing required surface", async () => {
    const workspacePackage = await createDocumentedPackage({ omit: ["llms.txt"] });

    expect((await runRule("documentation", workspacePackage)).map(({ code }) => code)).toContain(
      "documentation/missing-required-surface",
    );
  });

  it("reports a public document without frontmatter", async () => {
    const workspacePackage = await createDocumentedPackage({ files: { "docs/index.md": "# Example\n" } });

    expect((await runRule("documentation", workspacePackage)).map(({ code }) => code)).toContain(
      "documentation/invalid-frontmatter",
    );
  });

  it("reports a link with no target", async () => {
    const workspacePackage = await createDocumentedPackage({
      files: { "docs/index.md": `${INDEX}\n[Gone](gone.md)\n` },
    });

    expect((await runRule("documentation", workspacePackage)).map(({ code }) => code)).toContain(
      "documentation/missing-target",
    );
  });

  it("reports malformed documentation metadata instead of inspecting the package", async () => {
    const workspacePackage = await createDocumentedPackage({
      manifest: { codenhub: { label: "Example", status: "shipped", docs: {} } },
    });

    expect(await runRule("documentation", workspacePackage)).toEqual([
      expect.objectContaining({ code: "documentation/invalid-metadata", severity: "error" }),
    ]);
  });

  it("reports identity declared inside codenhub.docs as malformed metadata", async () => {
    const workspacePackage = await createDocumentedPackage({
      manifest: { codenhub: { docs: { label: "Example", status: "active" } } },
    });

    expect((await runRule("documentation", workspacePackage)).map(({ code }) => code)).toEqual([
      "documentation/invalid-metadata",
    ]);
  });

  it("accepts a logo that exists in the package", async () => {
    const workspacePackage = await createDocumentedPackage({
      files: { "assets/logo.svg": "<svg/>" },
      manifest: { codenhub: { label: "Example", logo: "assets/logo.svg", status: "active", docs: {} } },
    });

    expect(await runRule("documentation", workspacePackage)).toEqual([]);
  });

  it("reports a logo that links to a file outside the package", async (context) => {
    const outside = join(await mkdtemp(join(tmpdir(), "codenhub-logo-")), "logo.svg");
    await writeFile(outside, "<svg/>", "utf8");
    const workspacePackage = await createDocumentedPackage({
      manifest: { codenhub: { label: "Example", logo: "logo.svg", status: "active", docs: {} } },
    });
    try {
      await symlink(outside, join(workspacePackage.directory, "logo.svg"), "file");
    } catch {
      // Creating a symlink needs a privilege Windows grants only in developer mode.
      context.skip();
    }

    expect((await runRule("documentation", workspacePackage)).map(({ code }) => code)).toEqual([
      "documentation/missing-logo",
    ]);
  });

  it("reports a logo that names no file", async () => {
    const workspacePackage = await createDocumentedPackage({
      manifest: { codenhub: { label: "Example", logo: "assets/logo.svg", status: "active", docs: {} } },
    });

    expect((await runRule("documentation", workspacePackage)).map(({ code }) => code)).toEqual([
      "documentation/missing-logo",
    ]);
  });

  it("applies to a private package that opts in through documentation metadata", () => {
    const rules = createDocumentationRules([]);
    const optedIn = {
      isPrivate: true,
      manifest: { codenhub: { label: "Example", status: "active", docs: {} } },
    } as unknown as WorkspacePackage;

    expect(rules.every((rule) => rule.appliesTo(optedIn))).toBe(true);
  });

  it("skips a private package with no documentation metadata", () => {
    const internal = { isPrivate: true, manifest: {} } as unknown as WorkspacePackage;

    expect(createDocumentationRules([]).some((rule) => rule.appliesTo(internal))).toBe(false);
  });

  it("reports a documentation slug claimed by another package", async () => {
    const workspacePackage = await createDocumentedPackage();
    const rival = await createDocumentedPackage({
      manifest: {
        codenhub: { label: "Rival", slug: "example", status: "active", docs: {} },
        name: "@fixture/rival",
      },
      name: "@fixture/rival",
    });

    expect(
      (await runRule("documentation", workspacePackage, [workspacePackage, rival])).map(({ code }) => code),
    ).toEqual(["documentation/duplicate-slug"]);
  });

  it("does not report a slug the package alone claims", async () => {
    const other = await createDocumentedPackage({ manifest: { name: "@codenhub/other" } });
    const workspacePackage = await createDocumentedPackage();

    expect(await runRule("documentation", workspacePackage, [workspacePackage, other])).toEqual([]);
  });
});

describe("llms-full rule", () => {
  it("reports nothing when the compilation is current", async () => {
    expect(await runRule("llms-full", await createDocumentedPackage())).toEqual([]);
  });

  it("reports a missing compilation", async () => {
    const workspacePackage = await createDocumentedPackage({ omit: ["llms-full.txt"] });

    expect((await runRule("llms-full", workspacePackage)).map(({ code }) => code)).toEqual(["llms-full/missing"]);
  });

  it("reports a compilation that no longer matches its sources", async () => {
    const workspacePackage = await createDocumentedPackage();
    await writeFile(join(workspacePackage.directory, "llms-full.txt"), "# Stale\n", "utf8");

    expect((await runRule("llms-full", workspacePackage)).map(({ code }) => code)).toEqual(["llms-full/drift"]);
  });

  it("ignores line-ending differences between the compilation and its sources", async () => {
    const workspacePackage = await createDocumentedPackage();
    const sources = await listLlmsFullSources(workspacePackage.directory);
    const generated = await buildLlmsFull(workspacePackage.directory, sources);
    await writeFile(join(workspacePackage.directory, "llms-full.txt"), generated.replaceAll("\n", "\r\n"), "utf8");

    expect(await runRule("llms-full", workspacePackage)).toEqual([]);
  });
});

describe("unsupported frontmatter across packages", () => {
  it("reports each unreadable document in its own package without stopping the other package", async () => {
    const bad = await createDocumentedPackage({
      files: {
        "docs/changelog/1.0.0.md": "---\ntitle: 1.0.0\ndescription: >-\n  Notes.\n---\n\n# 1.0.0\n",
        "docs/changelog/index.md": "---\ntitle: Changelog\n---\n\n# Changelog\n\n- [1.0.0](1.0.0.md)\n",
        "docs/guide.md": "---\ntitle: Guide # the guide\n---\n\n# Guide\n",
      },
      manifest: { name: "@codenhub/bad", version: "1.0.0" },
      omit: ["llms-full.txt"],
    });
    const good = await createDocumentedPackage({
      files: { "docs/guide.md": "---\ntitle: Guide\n---\n\n# Guide\n\n[Missing](missing.md)\n" },
      manifest: { name: "@codenhub/good" },
      omit: ["llms-full.txt"],
    });
    const packages = [bad, good];
    const rules = [...createDocumentationRules(packages), ...createChangelogRules()];

    const codesByPackage = await Promise.all(
      packages.map(async (workspacePackage) => {
        const findings = await Promise.all(
          rules
            .filter((rule) => rule.appliesTo(workspacePackage))
            .map((rule) => rule.run({ includePack: false, package: workspacePackage })),
        );
        return findings.flat();
      }),
    );
    const [badFindings, goodFindings] = codesByPackage as [Finding[], Finding[]];

    expect(
      badFindings
        .filter(({ code }) => code === "documentation/invalid-frontmatter")
        .map(({ location }) => location)
        .sort(),
    ).toEqual(["docs/changelog/1.0.0.md", "docs/guide.md"]);
    expect(badFindings.filter(({ code }) => /^(changelog|llms-full)\//.test(code))).toEqual([]);
    expect(goodFindings.map(({ code }) => code)).toContain("documentation/missing-target");
  });
});
