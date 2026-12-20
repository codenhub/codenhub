import { describe, expect, it } from "vitest";

import { parseTranslationPath } from "./translation-paths.ts";
import { readTranslationSource, replaceTranslationSource } from "./translations.ts";

const OLD = "1111111111111111111111111111111111111111";
const NEW = "2222222222222222222222222222222222222222";

const DOCUMENT = parseTranslationPath("docs/pt-BR/start.md")!;
const README = parseTranslationPath("README.pt-BR.md")!;

describe("replaceTranslationSource", () => {
  it("rewrites a translated document's source and nothing else", () => {
    const contents = `---\ntitle: Início\nsource: ${OLD}\norder: 1\n---\n\n# Início\n\nsource: ${OLD}\n`;

    expect(replaceTranslationSource(DOCUMENT, contents, NEW)).toBe(
      `---\ntitle: Início\nsource: ${NEW}\norder: 1\n---\n\n# Início\n\nsource: ${OLD}\n`,
    );
  });

  it("keeps a document's CRLF line endings and byte order mark", () => {
    const contents = `\uFEFF---\r\nsource: ${OLD}\r\ntitle: Início\r\n---\r\n\r\n# Início\r\n`;

    expect(replaceTranslationSource(DOCUMENT, contents, NEW)).toBe(
      `\uFEFF---\r\nsource: ${NEW}\r\ntitle: Início\r\n---\r\n\r\n# Início\r\n`,
    );
  });

  it("rewrites a quoted source", () => {
    const contents = `---\nsource: "${OLD}"\n---\n\n# Início\n`;

    const replaced = replaceTranslationSource(DOCUMENT, contents, NEW);

    expect(replaced).toBe(`---\nsource: ${NEW}\n---\n\n# Início\n`);
  });

  it("rewrites a translated README's first-line comment", () => {
    const contents = `<!-- source: ${OLD} -->\n\n# @codenhub/example\n`;

    const replaced = replaceTranslationSource(README, contents, NEW);

    expect(replaced).toBe(`<!-- source: ${NEW} -->\n\n# @codenhub/example\n`);
    expect(readTranslationSource(README, replaced ?? "")).toBe(NEW);
  });

  it("returns undefined when the document has no source line in its frontmatter", () => {
    expect(replaceTranslationSource(DOCUMENT, `---\ntitle: Início\n---\n\nsource: ${OLD}\n`, NEW)).toBeUndefined();
  });

  it("returns undefined when a README's first line is not a source comment", () => {
    expect(replaceTranslationSource(README, `# @codenhub/example\n<!-- source: ${OLD} -->\n`, NEW)).toBeUndefined();
  });
});
