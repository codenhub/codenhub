import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, extname, isAbsolute, join, relative } from "node:path";

import type { OutputChunk } from "rolldown";
import { parseAst } from "rolldown/parseAst";

/** The minified bytes one source contributed to a bundle. */
export interface SourceSize {
  /** Byte count. */
  bytes: number;
  /**
   * The same bytes by the top-level declaration they came from, largest
   * first, summing to `bytes`: a function or variable by name, a class
   * member as `Class.member` (`Class.#name` when private) with the class's
   * own heading and braces under `Class`, `default` for an anonymous default
   * export, and `(top level)` for anything outside a declaration. Absent for a dependency, for `(unattributed)`, and
   * for a file that could not be parsed.
   */
  declarations?: Record<string, number>;
}

/** Key for bytes no source map points anywhere: code the bundler added. */
export const UNATTRIBUTED = "(unattributed)";

/** Key for a file's bytes outside every top-level declaration, such as a side-effect statement. */
export const TOP_LEVEL = "(top level)";

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64_VALUES = new Int8Array(128).fill(-1);
for (let i = 0; i < BASE64.length; i++) {
  BASE64_VALUES[BASE64.charCodeAt(i)] = i;
}
// The package under the last `node_modules` segment, so a nested copy, including one directly
// inside its parent's `node_modules`, belongs to itself and not to its parent.
const DEPENDENCY = /\/node_modules\/((?:@[^/]+\/)?[^/]+)\/(?!(?:.*\/)?node_modules\/)/u;
const LANGUAGES: Record<string, "js" | "jsx" | "ts" | "tsx"> = {
  ".cjs": "js",
  ".cts": "ts",
  ".js": "js",
  ".jsx": "jsx",
  ".mjs": "js",
  ".mts": "ts",
  ".ts": "ts",
  ".tsx": "tsx",
};

function decodeVlq(segment: string, start: number, end: number, out: number[]): number {
  let count = 0;
  let shift = 0;
  let value = 0;
  for (let i = start; i < end; i++) {
    const digit = BASE64_VALUES[segment.charCodeAt(i)];
    value += (digit & 31) << shift;
    if ((digit & 32) === 0) {
      out[count++] = (value & 1) === 1 ? -(value >>> 1) : value >>> 1;
      shift = 0;
      value = 0;
    } else {
      shift += 5;
    }
  }
  return count;
}

/** One source a chunk's map names: what it is called in `size.json`, and where to read it. */
interface Source {
  key: string;
  /** Absolute path, present only for the package's own files, which are broken down by declaration. */
  path?: string;
}

/**
 * Names a source the way `size.json` does: a dependency by package name, a
 * virtual module or a missing source as unattributed, anything else by
 * package-relative path.
 * @param source Absolute path, as the bundle's `sourcemapPathTransform` leaves it, or `null`, which rolldown 1.3 allows.
 */
function describeSource(source: string | null, packageDirectory: string): Source {
  if (source === null || source === "" || source.includes("\0")) {
    return { key: UNATTRIBUTED };
  }
  const path = source.replaceAll("\\", "/");
  const dependency = DEPENDENCY.exec(path)?.[1];
  if (dependency !== undefined) {
    return { key: `node_modules/${dependency}` };
  }
  const key = relative(packageDirectory, source).replaceAll("\\", "/");
  if (!key.startsWith("../") && !isAbsolute(key)) {
    return { key, path: source };
  }
  // Outside the package without a `node_modules` segment: a workspace
  // dependency, whose pnpm link the bundler resolved to its real path.
  // Without an owner it is kept by path, but not broken down: only the
  // package's own files are.
  const owner = owningPackage(dirname(source));
  return { key: owner === undefined ? key : `node_modules/${owner}` };
}

const owners = new Map<string, string | undefined>();

/** Names the package whose directory holds `directory`, from the nearest `package.json` that has a name. */
function owningPackage(directory: string): string | undefined {
  if (owners.has(directory)) {
    return owners.get(directory);
  }
  let name: string | undefined;
  try {
    const manifest = JSON.parse(readFileSync(join(directory, "package.json"), "utf8")) as { name?: unknown };
    name = typeof manifest.name === "string" ? manifest.name : undefined;
  } catch {
    name = undefined;
  }
  const parent = dirname(directory);
  name ??= parent === directory ? undefined : owningPackage(parent);
  owners.set(directory, name);
  return name;
}

/** A top-level declaration's name and the span of source text it covers. */
interface Declaration {
  end: number;
  name: string;
  start: number;
}

interface Node {
  type: string;
  start: number;
  end: number;
  [key: string]: unknown;
}

function nameOf(node: Node | null | undefined, text: string): string | undefined {
  if (node === null || node === undefined) {
    return undefined;
  }
  return node.type === "Identifier" ? (node.name as string) : text.slice(node.start, node.end).slice(0, 60);
}

/**
 * Lists the top-level declarations of a module, in source order.
 *
 * An exported declaration counts as the declaration it exports, a variable
 * statement as one declaration per declarator, an anonymous default export as
 * `default`, and a class as one declaration per member (see {@link splitClass}).
 * Type-only declarations are listed too; they have no output, so no bytes ever
 * reach them.
 */
function listDeclarations(text: string, path: string, lang: "js" | "jsx" | "ts" | "tsx"): Declaration[] | undefined {
  let body: Node[];
  try {
    body = parseAst(text, { lang }, path).body as unknown as Node[];
  } catch {
    return undefined;
  }
  return body.flatMap((statement): Declaration[] => {
    const isDefault = statement.type === "ExportDefaultDeclaration";
    const inner =
      (statement.type === "ExportNamedDeclaration" || isDefault) && statement.declaration !== null
        ? (statement.declaration as Node)
        : statement;
    if (inner.type === "VariableDeclaration") {
      return (inner.declarations as Node[]).map((declarator) => ({
        end: declarator.end,
        name: nameOf(declarator.id as Node, text) ?? TOP_LEVEL,
        start: declarator.start,
      }));
    }
    const name = nameOf(inner.id as Node | null | undefined, text) ?? (isDefault ? "default" : undefined);
    if (name === undefined) {
      return [];
    }
    if (inner.type === "ClassDeclaration" || inner.type === "ClassExpression") {
      return splitClass(name, statement, (inner.body as Node).body as Node[], text);
    }
    return [{ end: statement.end, name, start: statement.start }];
  });
}

function memberName(member: Node, text: string): string {
  if (member.type === "StaticBlock") {
    return "static {}";
  }
  const key = member.key as Node | undefined;
  if (key === undefined) {
    return text.slice(member.start, member.end).slice(0, 60);
  }
  if (key.type === "PrivateIdentifier") {
    return `#${key.name as string}`;
  }
  // `"render"()` and `'render'()` are both `render`.
  if (member.computed !== true && key.type === "Literal" && typeof key.value === "string") {
    return key.value;
  }
  return member.computed === true ? `[${text.slice(key.start, key.end).slice(0, 60)}]` : (nameOf(key, text) ?? "");
}

/**
 * Splits a class's span into one span per member, named `Class.member`, and
 * the spans between members, named after the class: its heading, braces, and
 * anything else that belongs to no single member.
 */
function splitClass(name: string, span: Node, members: Node[], text: string): Declaration[] {
  const declarations: Declaration[] = [];
  let cursor = span.start;
  for (const member of members) {
    if (member.start > cursor) {
      declarations.push({ end: member.start, name, start: cursor });
    }
    declarations.push({ end: member.end, name: `${name}.${memberName(member, text)}`, start: member.start });
    cursor = member.end;
  }
  if (span.end > cursor) {
    declarations.push({ end: span.end, name, start: cursor });
  }
  return declarations;
}

/** Finds which declaration a source position falls in, by line and UTF-16 column as source maps count them. */
class DeclarationIndex {
  private readonly lineStarts: number[] = [0];

  private readonly declarations: Declaration[];

  public constructor(text: string, declarations: Declaration[]) {
    this.declarations = declarations;
    for (let index = text.indexOf("\n"); index !== -1; index = text.indexOf("\n", index + 1)) {
      this.lineStarts.push(index + 1);
    }
  }

  public find(line: number, column: number): string {
    const offset = (this.lineStarts[line] ?? Number.POSITIVE_INFINITY) + column;
    let [low, high] = [0, this.declarations.length - 1];
    while (low <= high) {
      const middle = (low + high) >>> 1;
      const declaration = this.declarations[middle];
      if (declaration === undefined) {
        break;
      }
      if (offset < declaration.start) {
        high = middle - 1;
      } else if (offset >= declaration.end) {
        low = middle + 1;
      } else {
        return declaration.name;
      }
    }
    return TOP_LEVEL;
  }
}

// Bounded content-hash cache so repeated attribution across exports parses each source once.
const MAX_INDEX_CACHE = 256;
const declarationIndexes = new Map<string, DeclarationIndex | undefined>();

async function indexDeclarations(
  source: Source,
  content: string | null | undefined,
): Promise<DeclarationIndex | undefined> {
  if (source.path === undefined) {
    return undefined;
  }
  const lang = LANGUAGES[extname(source.path)];
  if (lang === undefined) {
    return undefined;
  }
  let text = content ?? undefined;
  if (text === undefined) {
    try {
      text = await readFile(source.path, "utf8");
    } catch {
      return undefined;
    }
  }
  const key = `${lang}\0${createHash("sha256").update(text).digest("hex")}`;
  if (declarationIndexes.has(key)) {
    return declarationIndexes.get(key);
  }
  const declarations = listDeclarations(text, source.path, lang);
  const index = declarations === undefined ? undefined : new DeclarationIndex(text, declarations);
  if (declarationIndexes.size >= MAX_INDEX_CACHE) {
    declarationIndexes.delete(declarationIndexes.keys().next().value!);
  }
  declarationIndexes.set(key, index);
  return index;
}

function sortByBytes<T>(entries: [string, T][], bytesOf: (value: T) => number): [string, T][] {
  return entries
    .filter(([, value]) => bytesOf(value) > 0)
    .sort(([a, x], [b, y]) => bytesOf(y) - bytesOf(x) || (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * Attributes every byte of a chunk to the source and declaration its map points it at.
 *
 * A byte belongs to the mapping segment that starts at or before it on its
 * line, and within the package's own files to the top-level declaration whose
 * span holds that segment's original position. Bytes before a line's first
 * segment, in a segment with no source, and the line breaks themselves are
 * unattributed, so file counts sum to the chunk's byte length and each file's
 * declarations sum to the file. A dependency, or a file that cannot be read or
 * parsed, has no declarations.
 * @param chunk Chunk generated with a source map whose sources are absolute paths.
 * @param packageDirectory Directory the package's files are named relative to.
 * @returns Bytes by source, largest first.
 */
export async function attributeBytes(
  chunk: OutputChunk,
  packageDirectory: string,
): Promise<Record<string, SourceSize>> {
  const map = chunk.map;
  const sources = (map?.sources ?? []).map((source) => describeSource(source, packageDirectory));
  const indexes = await Promise.all(
    sources.map((source, index) => indexDeclarations(source, map?.sourcesContent?.[index])),
  );
  const files = new Map<string, { bytes: number; declarations?: Map<string, number> }>();
  const addBytes = (sourceIndex: number | undefined, bytes: number, line = 0, column = 0): void => {
    if (bytes <= 0) {
      return;
    }
    const source = sourceIndex === undefined ? undefined : sources[sourceIndex];
    const key = source?.key ?? UNATTRIBUTED;
    const index = sourceIndex === undefined ? undefined : indexes[sourceIndex];
    let file = files.get(key);
    if (file === undefined) {
      file = { bytes: 0, declarations: index === undefined ? undefined : new Map() };
      files.set(key, file);
    }
    file.bytes += bytes;
    if (file.declarations !== undefined && index !== undefined) {
      const name = index.find(line, column);
      file.declarations.set(name, (file.declarations.get(name) ?? 0) + bytes);
    }
  };

  const lines = chunk.code.split("\n");
  const mappings = map?.mappings ?? "";
  // Source index, original line, and original column carry across lines; the
  // generated column restarts on each.
  let [sourceIndex, originalLine, originalColumn] = [0, 0, 0];
  let mapCursor = 0;
  const vlq = [0, 0, 0, 0, 0];
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const text = lines[lineIndex];
    const isAscii = Buffer.byteLength(text, "utf8") === text.length;
    const sliceBytes = (start: number, end: number) => {
      const from = Math.max(0, start);
      const to = Math.min(text.length, end);
      return to <= from ? 0 : isAscii ? to - from : Buffer.byteLength(text.slice(from, to), "utf8");
    };
    const lineEnd = mappings.indexOf(";", mapCursor);
    const mapEnd = lineEnd === -1 ? mappings.length : lineEnd;
    let column = 0;
    let hasPrev = false;
    let prevColumn = 0;
    let prevSource: number | undefined;
    let prevLine = 0;
    let prevOriginalColumn = 0;
    let segStart = mapCursor;
    while (segStart < mapEnd) {
      const comma = mappings.indexOf(",", segStart);
      const segEnd = comma === -1 || comma > mapEnd ? mapEnd : comma;
      if (segEnd > segStart) {
        const count = decodeVlq(mappings, segStart, segEnd, vlq);
        column += count > 0 ? vlq[0] : 0;
        if (!hasPrev) {
          addBytes(undefined, sliceBytes(0, column));
          hasPrev = true;
        } else {
          addBytes(prevSource, sliceBytes(prevColumn, column), prevLine, prevOriginalColumn);
        }
        prevColumn = column;
        if (count >= 2) {
          sourceIndex += vlq[1];
          originalLine += count >= 3 ? vlq[2] : 0;
          originalColumn += count >= 4 ? vlq[3] : 0;
          prevSource = sourceIndex;
          prevLine = originalLine;
          prevOriginalColumn = originalColumn;
        } else {
          prevSource = undefined;
          prevLine = 0;
          prevOriginalColumn = 0;
        }
      }
      segStart = segEnd + 1;
    }
    if (!hasPrev) {
      addBytes(undefined, sliceBytes(0, text.length));
    } else {
      addBytes(prevSource, sliceBytes(prevColumn, text.length), prevLine, prevOriginalColumn);
    }
    if (lineIndex < lines.length - 1) {
      addBytes(undefined, 1);
    }
    mapCursor = lineEnd === -1 ? mappings.length : lineEnd + 1;
  }

  return Object.fromEntries(
    sortByBytes([...files], ({ bytes }) => bytes).map(([key, { bytes, declarations }]) => [
      key,
      declarations === undefined
        ? { bytes }
        : { bytes, declarations: Object.fromEntries(sortByBytes([...declarations], (count) => count)) },
    ]),
  );
}
