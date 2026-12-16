import { parseAst } from "rolldown/parseAst";

type Statements = ReturnType<typeof parseAst>["body"];
type AnyNode = { type: string; start: number; end: number; [key: string]: unknown };

function collectPatternNames(pattern: AnyNode, target: Set<string>): void {
  switch (pattern.type) {
    case "Identifier":
      target.add(pattern.name as string);
      break;
    case "AssignmentPattern":
      collectPatternNames(pattern.left as AnyNode, target);
      break;
    case "RestElement":
      collectPatternNames(pattern.argument as AnyNode, target);
      break;
    case "ArrayPattern":
      for (const el of pattern.elements as (AnyNode | null)[]) {
        if (el) {
          collectPatternNames(el, target);
        }
      }
      break;
    case "ObjectPattern":
      for (const prop of pattern.properties as AnyNode[]) {
        collectPatternNames((prop.type === "RestElement" ? prop.argument : prop.value) as AnyNode, target);
      }
      break;
    default:
      break;
  }
}

function collectDeclaredNames(statements: AnyNode[], target: Set<string>): void {
  for (const stmt of statements) {
    if (stmt.type === "ImportDeclaration") {
      for (const spec of stmt.specifiers as AnyNode[]) {
        target.add((spec.local as AnyNode).name as string);
      }
      continue;
    }
    const inner =
      stmt.type === "ExportNamedDeclaration" || stmt.type === "ExportDefaultDeclaration"
        ? (stmt.declaration as AnyNode | null)
        : stmt;
    if (!inner) {
      continue;
    }
    if (inner.type === "VariableDeclaration") {
      for (const decl of inner.declarations as AnyNode[]) {
        collectPatternNames(decl.id as AnyNode, target);
      }
    } else if ((inner.type === "FunctionDeclaration" || inner.type === "ClassDeclaration") && inner.id) {
      target.add((inner.id as AnyNode).name as string);
    }
  }
}

function collectVarNames(node: AnyNode, target: Set<string>): void {
  if (
    node.type === "FunctionDeclaration" ||
    node.type === "FunctionExpression" ||
    node.type === "ArrowFunctionExpression"
  ) {
    return;
  }
  if (node.type === "VariableDeclaration" && node.kind === "var") {
    for (const decl of node.declarations as AnyNode[]) {
      collectPatternNames(decl.id as AnyNode, target);
    }
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === "type" || key === "start" || key === "end") {
      continue;
    }
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item && typeof item === "object" && typeof (item as AnyNode).type === "string") {
        collectVarNames(item as AnyNode, target);
      }
    }
  }
}

function readStringValue(
  node: AnyNode,
  topStrings: Map<string, string>,
  localShadowed: Set<string>,
): string | undefined {
  if (node.type === "Literal" && typeof node.value === "string") {
    return node.value;
  }
  if (node.type === "Identifier" && !localShadowed.has(node.name as string)) {
    return topStrings.get(node.name as string);
  }
  return undefined;
}

function isBooleanLiteral(node: AnyNode): boolean {
  return node.type === "Literal" && typeof node.value === "boolean";
}

function readTextDecoderOptions(node: AnyNode): { fatal: boolean; ignoreBOM: boolean } | undefined {
  if (node.type !== "ObjectExpression") {
    return undefined;
  }
  let fatal = false;
  let ignoreBOM = false;
  for (const prop of node.properties as AnyNode[]) {
    if (prop.type !== "Property" || prop.computed || prop.kind !== "init" || prop.method) {
      return undefined;
    }
    const key = prop.key as AnyNode;
    const value = prop.value as AnyNode;
    const name = key.type === "Identifier" ? (key.name as string) : key.type === "Literal" ? String(key.value) : null;
    if (!isBooleanLiteral(value)) {
      return undefined;
    }
    if (name === "fatal") {
      fatal = value.value as boolean;
    } else if (name === "ignoreBOM") {
      ignoreBOM = value.value as boolean;
    } else {
      return undefined;
    }
  }
  return { fatal, ignoreBOM };
}

function isNonStreamingDecodeCall(
  parent: AnyNode | undefined,
  grandparent: AnyNode | undefined,
  node: AnyNode,
): boolean {
  if (
    !parent ||
    !grandparent ||
    parent.type !== "MemberExpression" ||
    parent.object !== node ||
    parent.computed ||
    parent.optional ||
    (parent.property as AnyNode).type !== "Identifier" ||
    (parent.property as AnyNode).name !== "decode" ||
    grandparent.type !== "CallExpression" ||
    grandparent.callee !== parent ||
    grandparent.optional
  ) {
    return false;
  }
  const args = grandparent.arguments as AnyNode[];
  if (args.some((arg) => arg.type === "SpreadElement")) {
    return false;
  }
  if (args.length <= 1) {
    return true;
  }
  if (args.length > 2) {
    return false;
  }
  // Only allow an explicit `{ stream: false }` or empty options literal on `.decode(bytes, opts)`.
  const opts = args[1];
  if (opts.type !== "ObjectExpression") {
    return false;
  }
  for (const prop of opts.properties as AnyNode[]) {
    if (prop.type !== "Property" || prop.computed || prop.kind !== "init" || prop.method) {
      return false;
    }
    const key = prop.key as AnyNode;
    const value = prop.value as AnyNode;
    const name = key.type === "Identifier" ? (key.name as string) : key.type === "Literal" ? String(key.value) : null;
    if (name !== "stream" || !isBooleanLiteral(value) || value.value !== false) {
      return false;
    }
  }
  return true;
}

function isDirectMethodCall(
  parent: AnyNode | undefined,
  grandparent: AnyNode | undefined,
  node: AnyNode,
  methods: ReadonlySet<string>,
): boolean {
  return Boolean(
    parent &&
    grandparent &&
    parent.type === "MemberExpression" &&
    parent.object === node &&
    !parent.computed &&
    !parent.optional &&
    (parent.property as AnyNode).type === "Identifier" &&
    methods.has((parent.property as AnyNode).name as string) &&
    grandparent.type === "CallExpression" &&
    grandparent.callee === parent &&
    !grandparent.optional,
  );
}

const TEXT_ENCODER_METHODS = new Set(["encode", "encodeInto"]);
const REGEXP_METHODS = new Set(["test", "exec"]);

function isReadOnlyBaseUrl(parent: AnyNode | undefined, node: AnyNode, shadowed: Set<string>): boolean {
  if (!parent || parent.type !== "NewExpression") {
    return false;
  }
  const callee = parent.callee as AnyNode;
  if (callee.type !== "Identifier" || callee.name !== "URL" || shadowed.has("URL")) {
    return false;
  }
  const args = parent.arguments as AnyNode[];
  return args.length === 2 && args[1] === node;
}

function matchHoistable(
  node: AnyNode,
  parent: AnyNode | undefined,
  grandparent: AnyNode | undefined,
  shadowed: Set<string>,
  localShadowed: Set<string>,
  topStrings: Map<string, string>,
): { kind: string; key: string; expr: string } | undefined {
  if (node.type !== "NewExpression") {
    return undefined;
  }
  const callee = node.callee as AnyNode;
  if (callee.type !== "Identifier") {
    return undefined;
  }
  const name = callee.name as string;
  if (shadowed.has(name)) {
    return undefined;
  }
  const args = node.arguments as AnyNode[];
  if (args.some((arg) => arg.type === "SpreadElement")) {
    return undefined;
  }
  if (name === "TextEncoder") {
    if (args.length !== 0 || !isDirectMethodCall(parent, grandparent, node, TEXT_ENCODER_METHODS)) {
      return undefined;
    }
    return { kind: "TextEncoder", key: "TextEncoder()", expr: "new TextEncoder()" };
  }
  if (name === "TextDecoder") {
    if (!isNonStreamingDecodeCall(parent, grandparent, node)) {
      return undefined;
    }
    let encoding = "utf-8";
    let opts: { fatal: boolean; ignoreBOM: boolean } | undefined;
    if (args.length >= 1) {
      const resolved = readStringValue(args[0], topStrings, localShadowed);
      if (resolved === undefined) {
        return undefined;
      }
      encoding = resolved;
    }
    if (args.length === 2) {
      opts = readTextDecoderOptions(args[1]);
      if (!opts) {
        return undefined;
      }
    } else if (args.length > 2) {
      return undefined;
    }
    try {
      const check = new TextDecoder(encoding, opts);
      const optEntries: string[] = [];
      if (opts?.fatal) {
        optEntries.push("fatal: true");
      }
      if (opts?.ignoreBOM) {
        optEntries.push("ignoreBOM: true");
      }
      const expr =
        optEntries.length > 0
          ? `new TextDecoder(${JSON.stringify(encoding)}, { ${optEntries.join(", ")} })`
          : args.length === 0
            ? "new TextDecoder()"
            : `new TextDecoder(${JSON.stringify(encoding)})`;
      return {
        kind: "TextDecoder",
        key: `TextDecoder(${JSON.stringify(check.encoding)},${Boolean(opts?.fatal)},${Boolean(opts?.ignoreBOM)})`,
        expr,
      };
    } catch {
      return undefined;
    }
  }
  if (name === "RegExp") {
    if (args.length < 1 || args.length > 2 || !isDirectMethodCall(parent, grandparent, node, REGEXP_METHODS)) {
      return undefined;
    }
    const pattern = readStringValue(args[0], topStrings, localShadowed);
    const flags = args.length === 2 ? readStringValue(args[1], topStrings, localShadowed) : "";
    if (pattern === undefined || flags === undefined || flags.includes("g") || flags.includes("y")) {
      return undefined;
    }
    try {
      const check = new RegExp(pattern, flags);
      const expr =
        flags.length > 0
          ? `new RegExp(${JSON.stringify(pattern)}, ${JSON.stringify(flags)})`
          : `new RegExp(${JSON.stringify(pattern)})`;
      return { kind: "RegExp", key: `RegExp(${JSON.stringify(check.source)},${JSON.stringify(check.flags)})`, expr };
    } catch {
      return undefined;
    }
  }
  if (name === "URL") {
    if (!isReadOnlyBaseUrl(parent, node, shadowed) || args.length !== 1) {
      return undefined;
    }
    const raw = readStringValue(args[0], topStrings, localShadowed);
    if (raw === undefined) {
      return undefined;
    }
    try {
      const check = new URL(raw);
      return { kind: "URL", key: `URL(${JSON.stringify(check.href)})`, expr: `new URL(${JSON.stringify(raw)})` };
    } catch {
      return undefined;
    }
  }
  return undefined;
}

// Hoist stateless invariant allocations (non-streaming TextDecoder, TextEncoder, non-g/y RegExp, read-only base URL)
// out of function bodies into deduplicated module-scope pure bindings.
export function hoistInvariants(
  code: string,
  parsed?: Statements,
): { code: string; names: string[]; records: number } | undefined {
  const statements = parsed ?? parseAst(code).body;
  const topShadowed = new Set<string>();
  collectDeclaredNames(statements as unknown as AnyNode[], topShadowed);
  const topStrings = new Map<string, string>();
  for (const statement of statements) {
    const inner = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
    if (inner?.type === "VariableDeclaration" && inner.kind === "const") {
      for (const decl of inner.declarations) {
        if (decl.id.type === "Identifier" && decl.init?.type === "Literal" && typeof decl.init.value === "string") {
          topStrings.set(decl.id.name, decl.init.value);
        }
      }
    }
  }

  const hoisted = new Map<string, { varName: string; source: string; kind: string }>();
  const edits: { start: number; end: number; replacement: string }[] = [];
  const kinds: string[] = [];
  let nextId = 0;

  function allocateName(): string {
    let candidate = `__hoisted${nextId++}`;
    while (code.includes(candidate)) {
      candidate = `__hoisted${nextId++}`;
    }
    return candidate;
  }

  function walk(
    node: AnyNode,
    parent: AnyNode | undefined,
    grandparent: AnyNode | undefined,
    shadowed: Set<string>,
    localShadowed: Set<string>,
    inFunction: boolean,
  ): void {
    let nextShadowed = shadowed;
    let nextLocalShadowed = localShadowed;
    let nextInFunction = inFunction;
    if (
      node.type === "FunctionDeclaration" ||
      node.type === "FunctionExpression" ||
      node.type === "ArrowFunctionExpression"
    ) {
      nextShadowed = new Set(shadowed);
      nextLocalShadowed = new Set(localShadowed);
      if (node.id && typeof (node.id as AnyNode).name === "string") {
        const fnName = (node.id as AnyNode).name as string;
        nextShadowed.add(fnName);
        nextLocalShadowed.add(fnName);
      }
      for (const param of node.params as AnyNode[]) {
        collectPatternNames(param, nextShadowed);
        collectPatternNames(param, nextLocalShadowed);
      }
      if ((node.body as AnyNode).type === "BlockStatement") {
        collectVarNames(node.body as AnyNode, nextShadowed);
        collectVarNames(node.body as AnyNode, nextLocalShadowed);
      }
      nextInFunction = true;
    } else if (node.type === "BlockStatement") {
      nextShadowed = new Set(shadowed);
      nextLocalShadowed = new Set(localShadowed);
      collectDeclaredNames(node.body as AnyNode[], nextShadowed);
      collectDeclaredNames(node.body as AnyNode[], nextLocalShadowed);
    } else if (node.type === "CatchClause" && node.param) {
      nextShadowed = new Set(shadowed);
      nextLocalShadowed = new Set(localShadowed);
      collectPatternNames(node.param as AnyNode, nextShadowed);
      collectPatternNames(node.param as AnyNode, nextLocalShadowed);
    } else if (
      (node.type === "ForStatement" || node.type === "ForInStatement" || node.type === "ForOfStatement") &&
      ((node.init as AnyNode | undefined)?.type === "VariableDeclaration" ||
        (node.left as AnyNode | undefined)?.type === "VariableDeclaration")
    ) {
      nextShadowed = new Set(shadowed);
      nextLocalShadowed = new Set(localShadowed);
      const declNode = (node.init ?? node.left) as AnyNode;
      for (const decl of declNode.declarations as AnyNode[]) {
        collectPatternNames(decl.id as AnyNode, nextShadowed);
        collectPatternNames(decl.id as AnyNode, nextLocalShadowed);
      }
    }

    if (nextInFunction) {
      const matched = matchHoistable(node, parent, grandparent, nextShadowed, nextLocalShadowed, topStrings);
      if (matched) {
        let entry = hoisted.get(matched.key);
        if (!entry) {
          entry = { varName: allocateName(), source: matched.expr, kind: matched.kind };
          hoisted.set(matched.key, entry);
          if (!kinds.includes(matched.kind)) {
            kinds.push(matched.kind);
          }
        }
        edits.push({ start: node.start, end: node.end, replacement: entry.varName });
        return;
      }
    }

    for (const [key, value] of Object.entries(node)) {
      if (key === "type" || key === "start" || key === "end") {
        continue;
      }
      for (const item of Array.isArray(value) ? value : [value]) {
        if (item && typeof item === "object" && typeof (item as AnyNode).type === "string") {
          walk(item as AnyNode, node, parent, nextShadowed, nextLocalShadowed, nextInFunction);
        }
      }
    }
  }

  let insertAt = 0;
  let leadingImports = true;
  for (const statement of statements) {
    if (statement.type === "ImportDeclaration") {
      if (leadingImports) {
        insertAt = statement.end;
      }
      continue;
    }
    leadingImports = false;
    walk(statement as unknown as AnyNode, undefined, undefined, topShadowed, new Set(), false);
  }

  if (!edits.length) {
    return undefined;
  }

  const declarations = [...hoisted.values()]
    .map(({ varName, source }) => `const ${varName} = /* @__PURE__ */ ${source};`)
    .join("\n");

  edits.sort((a, b) => a.start - b.start);
  let output = code.slice(0, insertAt) + (insertAt > 0 ? "\n" : "") + declarations + "\n";
  let offset = insertAt;
  for (const { start, end, replacement } of edits) {
    output += code.slice(offset, start) + replacement;
    offset = end;
  }
  output += code.slice(offset);
  return { code: output, names: kinds, records: edits.length };
}
