import { parseAst } from "rolldown/parseAst";

type Statements = ReturnType<typeof parseAst>["body"];
type AnyNode = { type: string; start: number; end: number; [key: string]: unknown };

const MIN_LENGTH = 120;
const MIN_SAVING = 32;
const CSS_DECLARATION = /[a-z-]+\s*:\s*[^;{}\n]+;/u;
const CSS_SELECTOR_OR_AT = /(?:^|[\n}])\s*(?:@(?:media|keyframes|layer|supports)|:host|:root|\.[a-z_-]|#[a-z_-])/iu;
const JS_PREFIX = /^\s*(?:\(\s*(?:function\b|\(\s*\)\s*=>)|["']use strict["'])/u;

function minifyCss(input: string): string {
  let out = "";
  let quote = "";
  let i = 0;
  let pendingSpace = false;
  while (i < input.length) {
    const ch = input[i];
    if (quote) {
      out += ch;
      if (ch === "\\" && i + 1 < input.length) {
        out += input[i + 1];
        i += 2;
        continue;
      }
      if (ch === quote) {
        quote = "";
      }
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      if (pendingSpace && out.length > 0 && !"{}:;,>~(".includes(out[out.length - 1])) {
        out += " ";
      }
      pendingSpace = false;
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "/" && input[i + 1] === "*") {
      const end = input.indexOf("*/", i + 2);
      if (end === -1) {
        break;
      }
      i = end + 2;
      continue;
    }
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f") {
      pendingSpace = true;
      i += 1;
      continue;
    }
    if ("{};,>~".includes(ch)) {
      if (ch === ";" && pendingSpace && out.endsWith(":")) {
        // Preserve whitespace-only custom property values (e.g. `--flag: ;`).
        const propStart = Math.max(out.lastIndexOf("{"), out.lastIndexOf(";")) + 1;
        if (out.slice(propStart).startsWith("--")) {
          out += " ";
        }
      }
      if (ch === "}" && out.endsWith(";")) {
        out = out.slice(0, -1);
      }
      pendingSpace = false;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === ":") {
      // Keep leading whitespace before `:` so descendant pseudo-selectors (`.a :hover`) stay distinct.
      if (pendingSpace && out.length > 0 && !"{}:;,>~(".includes(out[out.length - 1])) {
        out += " ";
      }
      pendingSpace = false;
      out += ch;
      i += 1;
      continue;
    }
    if (pendingSpace && out.length > 0 && !"{}:;,>~(".includes(out[out.length - 1])) {
      out += " ";
    }
    pendingSpace = false;
    out += ch;
    i += 1;
  }
  return out.trim();
}

function stripJsWhitespaceAndComments(input: string): string {
  let out = "";
  let quote = "";
  let i = 0;
  let pendingSpace = false;
  let pendingNewline = false;
  while (i < input.length) {
    const ch = input[i];
    if (quote) {
      out += ch;
      if (ch === "\\" && i + 1 < input.length) {
        out += input[i + 1];
        i += 2;
        continue;
      }
      if (ch === quote) {
        quote = "";
      }
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      if (pendingNewline && out.length > 0 && !"{};,([:".includes(out[out.length - 1])) {
        out += "\n";
      } else if (pendingSpace && out.length > 0 && /[\w$)]$/u.test(out)) {
        out += " ";
      }
      pendingSpace = false;
      pendingNewline = false;
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "/" && input[i + 1] === "/") {
      const end = input.indexOf("\n", i + 2);
      i = end === -1 ? input.length : end;
      pendingNewline = true;
      continue;
    }
    if (ch === "/" && input[i + 1] === "*") {
      const end = input.indexOf("*/", i + 2);
      if (end === -1) {
        break;
      }
      i = end + 2;
      pendingSpace = true;
      continue;
    }
    if (ch === "\n" || ch === "\r") {
      pendingNewline = true;
      pendingSpace = true;
      i += 1;
      continue;
    }
    if (ch === " " || ch === "\t") {
      pendingSpace = true;
      i += 1;
      continue;
    }
    if (pendingSpace && out.length > 0) {
      const prev = out[out.length - 1];
      const needSep =
        (/[\w$]/u.test(prev) && /[\w$]/u.test(ch)) ||
        (prev === "+" && ch === "+") ||
        (prev === "-" && ch === "-") ||
        (pendingNewline && !"{};,([".includes(prev) && !"}]);,.".includes(ch));
      if (needSep) {
        out += pendingNewline ? "\n" : " ";
      }
    }
    pendingSpace = false;
    pendingNewline = false;
    out += ch;
    i += 1;
  }
  return out.trim();
}

function tryMinifyEmbedded(raw: string): string | undefined {
  if (raw.length < MIN_LENGTH || !raw.includes("\n")) {
    return undefined;
  }
  if (JS_PREFIX.test(raw)) {
    try {
      parseAst(raw);
    } catch {
      return undefined;
    }
    const compact = stripJsWhitespaceAndComments(raw);
    if (raw.length - compact.length < MIN_SAVING) {
      return undefined;
    }
    try {
      parseAst(compact);
      return compact;
    } catch {
      return undefined;
    }
  }
  if (raw.includes("{") && raw.includes("}") && CSS_DECLARATION.test(raw) && CSS_SELECTOR_OR_AT.test(raw)) {
    const compact = minifyCss(raw);
    return raw.length - compact.length >= MIN_SAVING ? compact : undefined;
  }
  return undefined;
}

function formatLiteral(text: string): string {
  if (!text.includes("`") && !text.includes("${") && !text.includes("\\") && !text.includes("\r")) {
    return "`" + text + "`";
  }
  return JSON.stringify(text);
}

// Deterministically minify multi-line embedded CSS and inline JS string/template literals.
export function minifyEmbedded(
  code: string,
  parsed?: Statements,
): { code: string; names: string[]; records: number } | undefined {
  const statements = parsed ?? parseAst(code).body;
  const edits: { start: number; end: number; replacement: string }[] = [];
  const names: string[] = [];

  function walk(node: AnyNode, ownerName?: string, parent?: AnyNode): void {
    let nextOwner = ownerName;
    if (node.type === "VariableDeclarator" && (node.id as AnyNode).type === "Identifier") {
      nextOwner = (node.id as AnyNode).name as string;
    }
    if (
      node.type === "TemplateLiteral" &&
      parent?.type !== "TaggedTemplateExpression" &&
      (node.expressions as AnyNode[]).length === 0
    ) {
      const cooked = (node.quasis as { value: { cooked?: string } }[])[0]?.value.cooked ?? "";
      const compact = tryMinifyEmbedded(cooked);
      if (compact !== undefined) {
        edits.push({ start: node.start, end: node.end, replacement: formatLiteral(compact) });
        if (nextOwner && !names.includes(nextOwner)) {
          names.push(nextOwner);
        }
      }
      return;
    }
    if (node.type === "Literal" && typeof node.value === "string") {
      const compact = tryMinifyEmbedded(node.value);
      if (compact !== undefined) {
        edits.push({ start: node.start, end: node.end, replacement: formatLiteral(compact) });
        if (nextOwner && !names.includes(nextOwner)) {
          names.push(nextOwner);
        }
      }
      return;
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === "type" || key === "start" || key === "end") {
        continue;
      }
      for (const item of Array.isArray(value) ? value : [value]) {
        if (item && typeof item === "object" && typeof (item as AnyNode).type === "string") {
          walk(item as AnyNode, nextOwner, node);
        }
      }
    }
  }

  for (const statement of statements) {
    walk(statement as unknown as AnyNode);
  }

  if (!edits.length) {
    return undefined;
  }

  edits.sort((a, b) => a.start - b.start);
  let output = "";
  let offset = 0;
  for (const { start, end, replacement } of edits) {
    output += code.slice(offset, start) + replacement;
    offset = end;
  }
  output += code.slice(offset);
  return { code: output, names, records: edits.length };
}
