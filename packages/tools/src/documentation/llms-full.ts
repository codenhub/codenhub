import { glob, readFile } from "node:fs/promises";
import { join, posix } from "node:path";

import remarkParse from "remark-parse";
import { unified } from "unified";

import { orderDocumentSections } from "./document-order.ts";
import {
  coercePublicDocumentCurated,
  coercePublicDocumentOrder,
  comparePublicDocumentPaths,
  parseMarkdown,
} from "./document-policy.ts";
import { rememberParsed } from "./remember-parsed.ts";
import { parseTranslationPath } from "./translation-paths.ts";

const SOURCE_MARKER = "<!-- Source: %s -->";
const CODE_TYPES = new Set(["code", "inlineCode"]);
// A destination may hold one level of balanced parentheses, as CommonMark allows: `guide(v2).md`.
const INLINE_TARGET = /(?<prefix>\]\(\s*)(?<target>(?:[^()\s]|\([^()\s]*\))+)/g;
const DEFINITION_TARGET = /(?<prefix>^ {0,3}\[[^\]\n]+\]:[^\S\n]*)(?<target>\S+)/gm;
const ATTRIBUTE_TARGET = /(?<prefix>\b(?:href|src)\s*=\s*["'])(?<target>[^"']+)/g;
/** A target of path characters alone, which cannot open or close a code span, a tag, or a line. */
const PLAIN_TARGET = /^[\w./:#?&=%~@+,-]*$/;
const TARGET_PATTERNS = [INLINE_TARGET, DEFINITION_TARGET, ATTRIBUTE_TARGET];

/** One document copied into an `llms-full.txt` compilation. */
export interface LlmsFullSection {
  /** Package-relative POSIX path the body came from. */
  sourcePath: string;
  /** Authored Markdown body without its presentation frontmatter. */
  body: string;
}

/** A `docs/` document awaiting its place in a compilation. */
export interface LlmsFullDocument extends LlmsFullSection {
  /** Frontmatter `order`, when the document sets one. */
  order?: number;
  /** Frontmatter `curated`, set only on a folder `index.md` that routes rather than reads. */
  curated?: boolean;
}

/**
 * Orders the `docs/` documents of a compilation the way the sidebar orders them:
 * the package `index.md` first, then root pages and folder sections by
 * frontmatter `order`, then path, with each folder's pages inlined after its
 * `index.md`.
 * @param documents Documents whose `sourcePath` starts with `docs/`.
 * @returns The same documents in reading order.
 */
export function orderLlmsFullDocuments(documents: readonly LlmsFullDocument[]): LlmsFullDocument[] {
  const placeable = documents.map((document) => ({
    ...document,
    relativePath: document.sourcePath.slice("docs/".length),
  }));
  return orderDocumentSections(placeable).flatMap((section) => section.documents);
}

/** The bare filename of a `docs/` path — the key a curated-index link has to match. */
function siblingFileName(sourcePath: string): string {
  return sourcePath.split("/").at(-1) ?? "";
}

/**
 * Normalizes a curated-index link target for comparison against a sibling
 * filename: only a leading `./`, a query, and a fragment are stripped. A target
 * that still holds a slash — `../x`, `sub/x`, `/x`, `https://…/x` — keeps it and
 * so never matches a bare sibling name, the same rule `folder-curation.ts`
 * applies on the documentation site.
 * @param target Raw link target.
 * @returns Normalized target.
 */
export function normalizeCuratedLinkTarget(target: string): string {
  const trimmed = target.startsWith("./") ? target.slice(2) : target;
  return trimmed.split(/[?#]/, 1)[0] ?? "";
}

interface MarkdownLinkNode {
  children?: MarkdownLinkNode[];
  identifier?: string;
  type: string;
  url?: string;
}

/**
 * Extracts normalized sibling targets linked from a curated Markdown index body.
 * @param body Authored Markdown body of the curated index.
 * @returns Normalized targets in document order, without duplicates.
 */
export function extractCuratedLinkTargets(body: string): string[] {
  const tree = markdownParser.parse(body) as MarkdownLinkNode;
  const definitions = new Map<string, string>();
  const collectDefinitions = (node: MarkdownLinkNode): void => {
    if (node.type === "definition" && node.identifier !== undefined && node.url !== undefined) {
      const key = node.identifier.toLowerCase();
      if (!definitions.has(key)) {
        definitions.set(key, node.url);
      }
    }
    node.children?.forEach(collectDefinitions);
  };
  collectDefinitions(tree);

  const linkedNames = new Set<string>();
  const collectLinks = (node: MarkdownLinkNode): void => {
    if (node.type === "link" && node.url !== undefined) {
      linkedNames.add(normalizeCuratedLinkTarget(node.url));
    } else if (node.type === "linkReference" && node.identifier !== undefined) {
      const url = definitions.get(node.identifier.toLowerCase());
      if (url !== undefined) {
        linkedNames.add(normalizeCuratedLinkTarget(url));
      }
    }
    node.children?.forEach(collectLinks);
  };
  collectLinks(tree);
  return [...linkedNames];
}

/**
 * Applies curated-folder membership to a compilation, matching what the
 * documentation site publishes: a folder whose `index.md` sets `curated: true`
 * (per `docs/specs/packages-documentation.md`) contributes only the sibling
 * pages that index links, in link order, and the index itself — a router, not a
 * page — is left out. A folder with no curated index is untouched.
 * @param documents Parsed `docs/` documents.
 * @returns The documents a curated folder actually publishes, others unchanged.
 */
export function curateLlmsFullDocuments(documents: readonly LlmsFullDocument[]): LlmsFullDocument[] {
  const rootDocuments: LlmsFullDocument[] = [];
  const folderSegments: string[] = [];
  const folderDocuments = new Map<string, LlmsFullDocument[]>();

  for (const document of documents) {
    const relativePath = document.sourcePath.slice("docs/".length);
    const separator = relativePath.lastIndexOf("/");
    if (separator === -1) {
      rootDocuments.push(document);
      continue;
    }
    const segment = relativePath.slice(0, separator);
    let bucket = folderDocuments.get(segment);
    if (bucket === undefined) {
      bucket = [];
      folderDocuments.set(segment, bucket);
      folderSegments.push(segment);
    }
    bucket.push(document);
  }

  const result: LlmsFullDocument[] = [...rootDocuments];
  for (const segment of folderSegments) {
    const bucket = folderDocuments.get(segment) ?? [];
    const indexDocument = bucket.find((document) => document.sourcePath === `docs/${segment}/index.md`);
    if (indexDocument?.curated !== true) {
      result.push(...bucket);
      continue;
    }

    const siblingsByName = new Map(
      bucket
        .filter((document) => document !== indexDocument)
        .map((document) => [siblingFileName(document.sourcePath), document]),
    );
    const linkedNames = extractCuratedLinkTargets(indexDocument.body);

    let position = 0;
    for (const name of linkedNames) {
      const sibling = siblingsByName.get(name);
      if (sibling !== undefined) {
        result.push({ ...sibling, order: position });
        position += 1;
      }
    }
  }

  return result;
}

function isRebasable(target: string): boolean {
  return !/^(?:[a-z][a-z\d+.-]*:|\/\/|\/|#)/i.test(target) && target.trim() !== "";
}

function rebaseTarget(target: string, sourceDirectory: string): string {
  if (!isRebasable(target)) {
    return target;
  }
  const hashIndex = target.indexOf("#");
  const path = hashIndex === -1 ? target : target.slice(0, hashIndex);
  const suffix = hashIndex === -1 ? "" : target.slice(hashIndex);
  if (path === "") {
    return target;
  }
  const rebased = posix.normalize(posix.join(sourceDirectory, path));
  return rebased.startsWith("../") ? target : `${rebased}${suffix}`;
}

interface CodeRange {
  start: number;
  end: number;
}

interface PositionedNode {
  children?: PositionedNode[];
  position?: { start: { offset?: number }; end: { offset?: number } };
  type: string;
}

const markdownParser = unified().use(remarkParse).freeze();
const codeRanges = rememberParsed<readonly CodeRange[]>();

/**
 * Locates every code span and code block in a Markdown body.
 *
 * The Markdown parser is asked rather than matched with a regular expression
 * because indented code blocks, fenced blocks, and inline spans have no single
 * lexical shape and each of them must keep the paths their authors wrote.
 * @param body Authored Markdown body.
 * @returns Ranges of the body that hold code, ordered by offset.
 */
function findCodeRanges(body: string): readonly CodeRange[] {
  return codeRanges.get(body, () => parseCodeRanges(body));
}

function parseCodeRanges(body: string): CodeRange[] {
  const tree = markdownParser.parse(body) as PositionedNode;
  const ranges: CodeRange[] = [];

  function visit(node: PositionedNode): void {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (CODE_TYPES.has(node.type) && start !== undefined && end !== undefined) {
      ranges.push({ end, start });
      return;
    }
    node.children?.forEach(visit);
  }

  visit(tree);
  return ranges.sort((left, right) => left.start - right.start);
}

/**
 * Returns a Markdown body with code blocks and inline code spans removed.
 * @param body Authored Markdown body.
 * @returns Non-code slices of the body.
 */
export function stripMarkdownCode(body: string): string {
  const parts: string[] = [];
  let cursor = 0;
  for (const { end, start } of findCodeRanges(body)) {
    parts.push(body.slice(cursor, start));
    cursor = end;
  }
  parts.push(body.slice(cursor));
  return parts.join("");
}

/**
 * Replaces every link and image target in a Markdown body.
 *
 * Inline links, including `<...>` destinations, reference definitions, and HTML
 * `href` and `src` attributes are covered. Code blocks and inline code spans are left untouched so example
 * snippets keep the paths their authors wrote.
 * @param body Authored Markdown body.
 * @param rewrite Returns the replacement for one target, or the target itself to keep it.
 * @returns Body with its targets rewritten.
 */
export function rewriteMarkdownTargets(body: string, rewrite: (target: string) => string): string {
  let isCodeUnmoved = true;
  const rewriteTarget = (target: string): string => {
    const rewritten = rewrite(target);
    isCodeUnmoved &&= rewritten === target || (PLAIN_TARGET.test(target) && PLAIN_TARGET.test(rewritten));
    return rewritten;
  };
  const rewriteText = (text: string): string =>
    TARGET_PATTERNS.reduce(
      (current, pattern) =>
        current.replaceAll(pattern, (_match, ...groups) => {
          const named = groups.at(-1) as { prefix: string; target: string };
          const { prefix, target } = named;
          // CommonMark allows `<...>` around a destination; rewrite the path inside it.
          return /^<.+>$/.test(target)
            ? `${prefix}<${rewriteTarget(target.slice(1, -1))}>`
            : `${prefix}${rewriteTarget(target)}`;
        }),
      text,
    );

  const movedRanges: CodeRange[] = [];
  let rewritten = "";
  let cursor = 0;
  for (const { end, start } of findCodeRanges(body)) {
    rewritten += rewriteText(body.slice(cursor, start));
    movedRanges.push({ end: rewritten.length + end - start, start: rewritten.length });
    rewritten += body.slice(start, end);
    cursor = end;
  }
  rewritten += rewriteText(body.slice(cursor));
  // Another target in the same place leaves the code around it as it was, so the next rewrite of
  // the result need not parse it again.
  if (isCodeUnmoved) {
    codeRanges.set(rewritten, movedRanges);
  }
  return rewritten;
}

/**
 * Rewrites package-relative link targets so they resolve from the package root.
 *
 * Code blocks and inline code spans are left untouched so example snippets keep
 * the paths their authors wrote.
 * @param body Authored Markdown body.
 * @param sourceDirectory Package-relative directory the body was authored in.
 * @returns Body with relative link and image targets rebased.
 */
export function rebaseMarkdownTargets(body: string, sourceDirectory: string): string {
  if (sourceDirectory === "" || sourceDirectory === ".") {
    return body;
  }
  return rewriteMarkdownTargets(body, (target) => rebaseTarget(target, sourceDirectory));
}

/**
 * Orders the documents that make up an `llms-full.txt` compilation.
 *
 * The README comes first, then `docs/index.md`, then every remaining public
 * document by path, which is the deterministic order the documentation spec
 * requires. `docs/internal/` is maintainer-only, `docs/plans/` is a
 * git-ignored planning aid that never reaches a real package build (per
 * the repository root `docs/guidelines/documentation.md`), and `docs/reference/` is a generated area (per
 * `docs/specs/packages-reference.md`); all three are excluded, and so is every
 * `docs/<locale>/` translation area (per `docs/specs/packages-translations.md`).
 * @param packageFiles Every package-relative file path.
 * @returns Package-relative document paths in compilation order.
 */
export function orderLlmsFullSources(packageFiles: readonly string[]): string[] {
  const documents = packageFiles
    .filter(
      (packagePath) =>
        packagePath.startsWith("docs/") &&
        packagePath.endsWith(".md") &&
        !packagePath.startsWith("docs/internal/") &&
        !packagePath.startsWith("docs/plans/") &&
        !packagePath.startsWith("docs/reference/") &&
        parseTranslationPath(packagePath) === undefined,
    )
    .map((packagePath) => packagePath.slice("docs/".length))
    .sort(comparePublicDocumentPaths)
    .map((relativePath) => `docs/${relativePath}`);
  return packageFiles.includes("README.md") ? ["README.md", ...documents] : documents;
}

/**
 * Lists the documents an `llms-full.txt` compilation is generated from.
 * @param rootPath Absolute package directory.
 * @returns Package-relative POSIX paths, including `README.md` when it exists.
 */
export async function listLlmsFullSources(rootPath: string): Promise<string[]> {
  const [documents, hasReadme] = await Promise.all([
    Array.fromAsync(glob("docs/**/*.md", { cwd: rootPath })),
    readFile(join(rootPath, "README.md"), "utf8").then(
      () => true,
      () => false,
    ),
  ]);
  const paths = documents.map((path) => path.replaceAll("\\", "/"));
  return hasReadme ? ["README.md", ...paths] : paths;
}

/**
 * Renders an `llms-full.txt` body from its source documents.
 * @param sections Documents in compilation order.
 * @returns Compilation text with one source marker per document.
 */
export function renderLlmsFull(sections: readonly LlmsFullSection[]): string {
  return sections
    .map(({ body, sourcePath }) => {
      const directory = sourcePath.includes("/") ? sourcePath.slice(0, sourcePath.lastIndexOf("/")) : "";
      return `${SOURCE_MARKER.replace("%s", sourcePath)}\n\n${rebaseMarkdownTargets(body, directory).trim()}\n`;
    })
    .join("\n");
}

const CHANGELOG_PAGE = /^docs\/changelog\/(?<name>[^/]+)\.md$/;

/** The manifest `version` of the package at `rootPath`, when it has one. */
async function readManifestVersion(rootPath: string): Promise<string | undefined> {
  try {
    const manifest: unknown = JSON.parse(await readFile(join(rootPath, "package.json"), "utf8"));
    const version = (manifest as { version?: unknown }).version;
    return typeof version === "string" ? version : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether a document belongs in the compilation as far as the changelog goes:
 * of `docs/changelog/`'s version pages, only the one for the manifest's
 * version is compiled, as `docs/specs/packages-documentation.md`, "LLM
 * documentation", records. Every other document passes.
 */
function isCompiledChangelogPage(sourcePath: string, version: string | undefined): boolean {
  const name = CHANGELOG_PAGE.exec(sourcePath)?.groups?.name;
  return name === undefined || name === "index" || name === version;
}

/**
 * Builds the `llms-full.txt` a package should publish.
 * @param rootPath Absolute package directory.
 * @param packageFiles Every package-relative file path.
 * @returns Generated compilation text.
 * @throws When a source document cannot be read.
 */
export async function buildLlmsFull(rootPath: string, packageFiles: readonly string[]): Promise<string> {
  const version = await readManifestVersion(rootPath);
  const sourcePaths = orderLlmsFullSources(packageFiles).filter((sourcePath) =>
    isCompiledChangelogPage(sourcePath, version),
  );
  const parsed = await Promise.all(
    sourcePaths.map(async (sourcePath): Promise<LlmsFullSection | LlmsFullDocument> => {
      const source = await readFile(join(rootPath, sourcePath), "utf8");
      if (sourcePath === "README.md") {
        return { body: source, sourcePath };
      }
      const { body, frontmatter } = parseMarkdown(source, sourcePath);
      return {
        body,
        curated: coercePublicDocumentCurated(frontmatter.curated),
        order: coercePublicDocumentOrder(frontmatter.order),
        sourcePath,
      };
    }),
  );
  const readme = parsed.filter((section): section is LlmsFullSection => section.sourcePath === "README.md");
  const documents = parsed.filter((section): section is LlmsFullDocument => section.sourcePath !== "README.md");
  return renderLlmsFull([...readme, ...orderLlmsFullDocuments(curateLlmsFullDocuments(documents))]);
}
