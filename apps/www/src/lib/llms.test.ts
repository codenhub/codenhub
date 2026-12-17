import { describe, expect, it } from "vitest";

import { buildLlmsTxt } from "./llms";

const site = {
  title: "CodenHub",
  description: "The packages behind coden.agency.",
  siteUrl: "https://codenhub.dev",
  docsUrl: "https://docs.codenhub.dev",
};

describe("buildLlmsTxt", () => {
  it("points at the documentation's index and lists every package page", () => {
    expect(
      buildLlmsTxt(site, [
        { name: "@codenhub/styles", slug: "styles", description: "CSS foundations." },
        { name: "@codenhub/kbd", slug: "kbd" },
      ]),
    ).toBe(
      [
        "# CodenHub",
        "",
        "> The packages behind coden.agency.",
        "",
        "This site presents each package: what it is for, its size, and its releases. The documentation lives on its own site, whose index routes to every package's documentation in a form written for language models.",
        "",
        "## Documentation",
        "",
        "- [Documentation index](https://docs.codenhub.dev/llms.txt): Every package's `llms.txt` and `llms-full.txt`.",
        "",
        "## Packages",
        "",
        "- [@codenhub/styles](https://codenhub.dev/packages/styles/): CSS foundations.",
        "- [@codenhub/kbd](https://codenhub.dev/packages/kbd/)",
        "",
      ].join("\n"),
    );
  });
});
