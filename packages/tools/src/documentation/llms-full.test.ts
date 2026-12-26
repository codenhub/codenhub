import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { parseMarkdown } from "./document-policy.ts";
import {
  buildLlmsFull,
  curateLlmsFullDocuments,
  orderLlmsFullDocuments,
  orderLlmsFullSources,
  rebaseMarkdownTargets,
  renderLlmsFull,
  rewriteMarkdownTargets,
} from "./llms-full.ts";

describe("parseMarkdown", () => {
  it("shouldSplitFrontmatterFromTheAuthoredBody", () => {
    expect(parseMarkdown("---\ntitle: Example\ndescription: A page.\n---\n\n# Example\n", "docs/a.md")).toEqual({
      body: "\n# Example\n",
      frontmatter: { description: "A page.", title: "Example" },
    });
  });

  it("shouldUnquoteScalarValues", () => {
    expect(parseMarkdown('---\ntitle: "Example: subtitle"\n---\n# Example', "docs/a.md").frontmatter).toEqual({
      title: "Example: subtitle",
    });
  });

  it("shouldKeepDocumentsWithoutFrontmatterIntact", () => {
    expect(parseMarkdown("# Example\n\n---\n", "docs/a.md")).toEqual({
      body: "# Example\n\n---\n",
      frontmatter: {},
    });
  });
});

describe("buildLlmsFull frontmatter errors", () => {
  it("names the source file when a document uses frontmatter the reader does not support", async () => {
    const rootPath = await mkdtemp(path.join(tmpdir(), "codenhub-llms-full-"));
    await mkdir(path.join(rootPath, "docs"), { recursive: true });
    await writeFile(path.join(rootPath, "docs", "guide.md"), "---\ntitle: Errors # note\n---\n\n# Guide\n");

    await expect(buildLlmsFull(rootPath, ["docs/guide.md"])).rejects.toThrow(
      'Unsupported frontmatter field "title" in docs/guide.md',
    );
  });
});

describe("buildLlmsFull changelog", () => {
  async function changelogPackage(version?: string): Promise<string> {
    const rootPath = await mkdtemp(path.join(tmpdir(), "codenhub-llms-full-"));
    await mkdir(path.join(rootPath, "docs", "changelog"), { recursive: true });
    if (version !== undefined) {
      await writeFile(path.join(rootPath, "package.json"), JSON.stringify({ name: "@codenhub/example", version }));
    }
    await writeFile(
      path.join(rootPath, "docs", "changelog", "index.md"),
      "---\ntitle: Changelog\ncurated: true\n---\n\n# Changelog\n\n- [1.1.0](1.1.0.md)\n- [1.0.0](1.0.0.md)\n",
    );
    await writeFile(path.join(rootPath, "docs", "changelog", "1.1.0.md"), "# 1.1.0\n\nNewest.\n");
    await writeFile(path.join(rootPath, "docs", "changelog", "1.0.0.md"), "# 1.0.0\n\nOldest.\n");
    return rootPath;
  }
  const sources = ["docs/changelog/index.md", "docs/changelog/1.0.0.md", "docs/changelog/1.1.0.md"];

  it("keeps only the changelog page of the version the manifest names", async () => {
    const compiled = await buildLlmsFull(await changelogPackage("1.0.0"), sources);

    expect(compiled).toContain("<!-- Source: docs/changelog/1.0.0.md -->");
    expect(compiled).not.toContain("docs/changelog/1.1.0.md");
    expect(compiled).not.toContain("Newest.");
  });

  it("keeps no changelog page when the package has no manifest version", async () => {
    const compiled = await buildLlmsFull(await changelogPackage(), sources);

    expect(compiled).not.toContain("<!-- Source: docs/changelog/");
  });
});

describe("orderLlmsFullSources", () => {
  it("shouldPlaceTheReadmeFirstAndTheDocumentationIndexBeforeOtherPages", () => {
    expect(
      orderLlmsFullSources([
        "README.md",
        "docs/reference.md",
        "docs/guides/setup.md",
        "docs/index.md",
        "docs/reference/index.md",
        "docs/reference/nested/entry.md",
        "docs/internal/decisions.md",
        "docs/plans/rollout.md",
        "src/index.ts",
      ]),
    ).toEqual(["README.md", "docs/index.md", "docs/guides/setup.md", "docs/reference.md"]);
  });

  it("shouldOmitAMissingReadmeRatherThanFailing", () => {
    expect(orderLlmsFullSources(["docs/index.md"])).toEqual(["docs/index.md"]);
  });

  it("shouldExcludeEveryTranslationAndTranslatedReadme", () => {
    expect(
      orderLlmsFullSources([
        "README.md",
        "README.pt-BR.md",
        "docs/index.md",
        "docs/pt-BR/index.md",
        "docs/es/guides/setup.md",
        "docs/fr/index.md",
        "docs/api/index.md",
      ]),
    ).toEqual(["README.md", "docs/index.md", "docs/api/index.md"]);
  });
});

describe("orderLlmsFullDocuments", () => {
  it("shouldOrderTheWaySidebarDoesWithFolderPagesInlinedAfterTheirIndex", () => {
    const documents = [
      { body: "", order: 5, sourcePath: "docs/reference.md" },
      { body: "", sourcePath: "docs/concepts.md" },
      { body: "", order: 2, sourcePath: "docs/guides/index.md" },
      { body: "", sourcePath: "docs/guides/alpha.md" },
      { body: "", order: 1, sourcePath: "docs/guides/zeta.md" },
      { body: "", sourcePath: "docs/index.md" },
    ];

    expect(orderLlmsFullDocuments(documents).map((document) => document.sourcePath)).toEqual([
      "docs/index.md",
      "docs/guides/index.md",
      "docs/guides/zeta.md",
      "docs/guides/alpha.md",
      "docs/reference.md",
      "docs/concepts.md",
    ]);
  });
});

describe("curateLlmsFullDocuments", () => {
  it("shouldDropACuratedIndexAndKeepOnlyItsLinkedSiblingsInLinkOrder", () => {
    const documents = [
      { body: "", sourcePath: "docs/index.md" },
      {
        body: "# Changelog\n\n- [1.1.0][latest]\n- [1.0.0](1.0.0.md)\n\n[latest]: 1.1.0.md\n[unused]: 0.9.0.md\n",
        curated: true,
        sourcePath: "docs/changelog/index.md",
      },
      { body: "", sourcePath: "docs/changelog/1.1.0.md" },
      { body: "", sourcePath: "docs/changelog/1.0.0.md" },
      { body: "", sourcePath: "docs/changelog/0.9.0.md" },
    ];

    const result = curateLlmsFullDocuments(documents);

    expect(result.map((document) => document.sourcePath)).toEqual([
      "docs/index.md",
      "docs/changelog/1.1.0.md",
      "docs/changelog/1.0.0.md",
    ]);
    expect(result.map((document) => document.order)).toEqual([undefined, 0, 1]);
  });

  it("shouldLeaveAFolderWithoutACuratedIndexUntouched", () => {
    const documents = [
      { body: "", sourcePath: "docs/guides/index.md" },
      { body: "", sourcePath: "docs/guides/beta.md" },
      { body: "", sourcePath: "docs/guides/alpha.md" },
    ];

    expect(curateLlmsFullDocuments(documents).map((document) => document.sourcePath)).toEqual(
      documents.map((document) => document.sourcePath),
    );
  });

  it("shouldOnlyMatchSameDirectorySiblingLinksNotCrossDirectoryOrExternalOnes", () => {
    const documents = [
      {
        body: [
          "# Changelog",
          "",
          "- [external](https://example.com/1.0.0.md)",
          "- [parent](../guides/1.0.0.md)",
          "- [nested](archive/1.0.0.md)",
          "- [root](/1.0.0.md)",
          "- [missing](2.0.0.md)",
          "- [real](1.0.0.md)",
          "",
        ].join("\n"),
        curated: true,
        sourcePath: "docs/changelog/index.md",
      },
      { body: "", sourcePath: "docs/changelog/1.0.0.md" },
    ];

    expect(curateLlmsFullDocuments(documents).map((document) => document.sourcePath)).toEqual([
      "docs/changelog/1.0.0.md",
    ]);
  });

  it("shouldPublishNothingFromACuratedFolderWhoseIndexLinksNoSiblings", () => {
    const documents = [
      { body: "# Changelog\n\nNothing yet.\n", curated: true, sourcePath: "docs/changelog/index.md" },
      { body: "", sourcePath: "docs/changelog/1.0.0.md" },
    ];

    expect(curateLlmsFullDocuments(documents)).toEqual([]);
  });
});

describe("rebaseMarkdownTargets", () => {
  it("shouldResolveRelativeTargetsAgainstThePackageRoot", () => {
    expect(rebaseMarkdownTargets("[Reference](reference.md) ![Diagram](assets/diagram.svg)", "docs")).toBe(
      "[Reference](docs/reference.md) ![Diagram](docs/assets/diagram.svg)",
    );
  });

  it("shouldPreserveFragmentsWhileRebasing", () => {
    expect(rebaseMarkdownTargets("[Errors](reference.md#errors)", "docs")).toBe("[Errors](docs/reference.md#errors)");
  });

  it("shouldLeaveExternalRootRelativeAndAnchorTargetsAlone", () => {
    const body = "[Site](https://example.com) [Root](/index.md) [Here](#usage)";

    expect(rebaseMarkdownTargets(body, "docs")).toBe(body);
  });

  it("shouldRebaseReferenceDefinitionsAndHtmlAttributes", () => {
    expect(rebaseMarkdownTargets('[ref]: reference.md\n<img src="assets/diagram.svg">', "docs")).toBe(
      '[ref]: docs/reference.md\n<img src="docs/assets/diagram.svg">',
    );
  });

  it("shouldNotRewritePathsInsideCodeBlocksOrSpans", () => {
    const body = "```sh\ncat [x](reference.md)\n```\n\nUse `[x](reference.md)` verbatim.";

    expect(rebaseMarkdownTargets(body, "docs")).toBe(body);
  });

  it("shouldNotRewritePathsInsideIndentedCodeBlocks", () => {
    const body = "Example:\n\n    [x](reference.md)\n";

    expect(rebaseMarkdownTargets(body, "docs")).toBe(body);
  });

  it("shouldNotRewritePathsInsideTildeFencedBlocks", () => {
    const body = "~~~sh\ncat [x](reference.md)\n~~~\n";

    expect(rebaseMarkdownTargets(body, "docs")).toBe(body);
  });

  it("shouldStillRebaseTargetsSurroundingACodeBlock", () => {
    expect(rebaseMarkdownTargets("[Before](a.md)\n\n```\n[x](b.md)\n```\n\n[After](c.md)", "docs")).toBe(
      "[Before](docs/a.md)\n\n```\n[x](b.md)\n```\n\n[After](docs/c.md)",
    );
  });

  it("shouldKeepTargetsThatWouldEscapeThePackageRoot", () => {
    expect(rebaseMarkdownTargets("[License](../LICENSE)", "docs")).toBe("[License](LICENSE)");
    expect(rebaseMarkdownTargets("[Outside](../../elsewhere.md)", "docs")).toBe("[Outside](../../elsewhere.md)");
  });
});

describe("renderLlmsFull", () => {
  it("shouldIdentifyEverySourceDocumentAndSeparateSections", () => {
    expect(
      renderLlmsFull([
        { body: "# Example\n\n[Docs](docs/index.md)\n", sourcePath: "README.md" },
        { body: "\n# Overview\n\n[Reference](reference.md)\n", sourcePath: "docs/index.md" },
      ]),
    ).toBe(
      [
        "<!-- Source: README.md -->",
        "",
        "# Example",
        "",
        "[Docs](docs/index.md)",
        "",
        "<!-- Source: docs/index.md -->",
        "",
        "# Overview",
        "",
        "[Reference](docs/reference.md)",
        "",
      ].join("\n"),
    );
  });
});

describe("rewriteMarkdownTargets", () => {
  it("keeps apart the code of a result it rewrites again, wherever the first rewrite moved it", () => {
    const body = "[a](./a.md) `[code](./a.md)` [b](./a.md)\n\n```md\n[code](./a.md)\n```\n\n[c](./a.md)\n";
    const once = rewriteMarkdownTargets(body, () => "./a/much/longer/path.md");

    expect(rewriteMarkdownTargets(once, () => "x")).toBe(
      "[a](x) `[code](./a.md)` [b](x)\n\n```md\n[code](./a.md)\n```\n\n[c](x)\n",
    );
  });

  it("finds the code again in a result whose new target closed some", () => {
    const once = rewriteMarkdownTargets("` [a](./a.md) [b](./b.md)", (target) => (target === "./a.md" ? "`" : target));
    expect(once).toBe("` [a](`) [b](./b.md)");

    // The backticks now hold ` [a](` as code, which leaves only the last target.
    expect(rewriteMarkdownTargets(once, () => "x")).toBe("` [a](`) [b](x)");
  });

  it("shouldKeepBalancedParenthesesInsideADestination", () => {
    expect(rewriteMarkdownTargets("[a](guide(v2).md) next)", (target) => target.toUpperCase())).toBe(
      "[a](GUIDE(V2).MD) next)",
    );
  });

  it("shouldRewriteThePathInsideAngleBracketDestinations", () => {
    expect(rewriteMarkdownTargets("[a](<one.md>)", (target) => target.toUpperCase())).toBe("[a](<ONE.MD>)");
  });

  it("shouldPassEveryLinkTargetOutsideCodeToTheRewrite", () => {
    const body = ["[a](one.md) ![b](two.svg)", "", "[c]: three.md", '<a href="four.md">x</a> `[d](five.md)`'];

    expect(rewriteMarkdownTargets(body.join("\n"), (target) => target.toUpperCase())).toBe(
      ["[a](ONE.MD) ![b](TWO.SVG)", "", "[c]: THREE.MD", '<a href="FOUR.MD">x</a> `[d](five.md)`'].join("\n"),
    );
  });
});
