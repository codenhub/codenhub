/** What `llms.txt` shows of one package. */
export interface LlmsPackage {
  /** npm package name, the link text. */
  name: string;
  /** The package page's segment under `/packages/`. */
  slug: string;
  description?: string;
}

/**
 * Builds the site's `llms.txt` (llmstxt.org): what the site is, the
 * documentation site's index, which is where an agent reads a package's
 * documentation, and every package page.
 * @param site Site name, summary, origin, and the documentation site's origin.
 * @param packages Listed packages in catalog order.
 * @returns `llms.txt` contents, newline-terminated.
 */
export function buildLlmsTxt(
  site: { title: string; description: string; siteUrl: string; docsUrl: string },
  packages: readonly LlmsPackage[],
): string {
  const packageLines = packages.map(({ name, slug, description }) => {
    const link = `- [${name}](${new URL(`/packages/${slug}/`, site.siteUrl).href})`;
    return description === undefined || description === "" ? link : `${link}: ${description}`;
  });
  return [
    `# ${site.title}`,
    "",
    `> ${site.description}`,
    "",
    "This site presents each package: what it is for, its size, and its releases. The documentation lives on its own site, whose index routes to every package's documentation in a form written for language models.",
    "",
    "## Documentation",
    "",
    `- [Documentation index](${new URL("/llms.txt", site.docsUrl).href}): Every package's \`llms.txt\` and \`llms-full.txt\`.`,
    "",
    "## Packages",
    "",
    ...packageLines,
    "",
  ].join("\n");
}
