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

function readBooleanLiteral(node: AnyNode): boolean | undefined {
  if (node.type === "Literal" && typeof node.value === "boolean") {
    return node.value;
  }
  if (
    node.type === "UnaryExpression" &&
    node.operator === "!" &&
    (node.argument as AnyNode).type === "Literal" &&
    ((node.argument as AnyNode).value === 0 || (node.argument as AnyNode).value === 1)
  ) {
    return (node.argument as AnyNode).value === 0;
  }
  return undefined;
}

function readPrimitiveLiteral(node: AnyNode): string | number | boolean | null | undefined {
  const bool = readBooleanLiteral(node);
  if (bool !== undefined) {
    return bool;
  }
  if (node.type === "Literal") {
    const val = node.value;
    if (typeof val === "string" || typeof val === "number") {
      return Number.isFinite(val) || typeof val === "string" ? val : undefined;
    }
    if (val === null && node.raw === "null") {
      return null;
    }
  }
  if (node.type === "UnaryExpression" && node.operator === "-" && (node.argument as AnyNode).type === "Literal") {
    const val = (node.argument as AnyNode).value;
    if (typeof val === "number" && Number.isFinite(val) && val !== 0) {
      return -val;
    }
  }
  return undefined;
}

function readPlainLiteralObject(node: AnyNode): Record<string, string | number | boolean | null> | undefined {
  if (node.type !== "ObjectExpression") {
    return undefined;
  }
  const out: Record<string, string | number | boolean | null> = {};
  for (const prop of node.properties as AnyNode[]) {
    if (prop.type !== "Property" || prop.computed || prop.kind !== "init" || prop.method) {
      return undefined;
    }
    const key = prop.key as AnyNode;
    const name = key.type === "Identifier" ? (key.name as string) : key.type === "Literal" ? String(key.value) : null;
    if (name === null || name === "__proto__") {
      return undefined;
    }
    const val = readPrimitiveLiteral(prop.value as AnyNode);
    if (val === undefined) {
      return undefined;
    }
    out[name] = val;
  }
  return out;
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
    const bool = readBooleanLiteral(value);
    if (bool === undefined) {
      return undefined;
    }
    if (name === "fatal") {
      fatal = bool;
    } else if (name === "ignoreBOM") {
      ignoreBOM = bool;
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
    if (name !== "stream" || readBooleanLiteral(value) !== false) {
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
const STRING_REGEXP_METHODS = new Set(["match", "replace", "replaceAll", "search", "split"]);
const SET_READ_METHODS = new Set(["has"]);
const MAP_READ_METHODS = new Set(["get", "has"]);
const INTL_CONSTRUCTORS: Record<string, ReadonlySet<string>> = {
  Collator: new Set(["compare"]),
  NumberFormat: new Set(["format", "formatToParts"]),
  PluralRules: new Set(["select"]),
  DateTimeFormat: new Set(["format", "formatToParts"]),
  Segmenter: new Set(["segment"]),
};

function isStringRegExpArg(parent: AnyNode | undefined, node: AnyNode): boolean {
  if (!parent || parent.type !== "CallExpression" || parent.optional) {
    return false;
  }
  const callee = parent.callee as AnyNode;
  if (
    callee.type !== "MemberExpression" ||
    callee.computed ||
    callee.optional ||
    (callee.property as AnyNode).type !== "Identifier" ||
    !STRING_REGEXP_METHODS.has((callee.property as AnyNode).name as string)
  ) {
    return false;
  }
  const args = parent.arguments as AnyNode[];
  return args.length >= 1 && args[0] === node;
}

function isReadOnlyCollectionUse(
  parent: AnyNode | undefined,
  grandparent: AnyNode | undefined,
  node: AnyNode,
  methods: ReadonlySet<string>,
): boolean {
  if (isDirectMethodCall(parent, grandparent, node, methods)) {
    return true;
  }
  return Boolean(
    parent &&
    parent.type === "MemberExpression" &&
    parent.object === node &&
    !parent.computed &&
    !parent.optional &&
    (parent.property as AnyNode).type === "Identifier" &&
    (parent.property as AnyNode).name === "size",
  );
}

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

interface HoistSpec {
  kind: string;
  key: string;
  expr: string;
  isSafeUse: (parent: AnyNode | undefined, grandparent: AnyNode | undefined, ref: AnyNode) => boolean;
}

function parseHoistSpec(
  node: AnyNode,
  shadowed: Set<string>,
  localShadowed: Set<string>,
  topStrings: Map<string, string>,
): HoistSpec | undefined {
  if (node.type !== "NewExpression") {
    return undefined;
  }
  const args = node.arguments as AnyNode[];
  if (args.some((arg) => arg.type === "SpreadElement")) {
    return undefined;
  }
  const callee = node.callee as AnyNode;
  if (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    !callee.optional &&
    (callee.object as AnyNode).type === "Identifier" &&
    (callee.object as AnyNode).name === "Intl" &&
    !shadowed.has("Intl") &&
    (callee.property as AnyNode).type === "Identifier"
  ) {
    const ctorName = (callee.property as AnyNode).name as string;
    const methods = INTL_CONSTRUCTORS[ctorName];
    if (!methods || args.length > 2) {
      return undefined;
    }
    let locale: string | undefined;
    if (args.length >= 1) {
      locale = readStringValue(args[0], topStrings, localShadowed);
      if (locale === undefined) {
        return undefined;
      }
    }
    let opts: Record<string, string | number | boolean | null> | undefined;
    if (args.length === 2) {
      opts = readPlainLiteralObject(args[1]);
      if (!opts) {
        return undefined;
      }
    }
    try {
      const Ctor = (Intl as unknown as Record<string, new (l?: string, o?: object) => unknown>)[ctorName];
      if (typeof Ctor !== "function") {
        return undefined;
      }
      void new Ctor(locale, opts);
      const argSrc =
        args.length === 0
          ? ""
          : args.length === 1
            ? JSON.stringify(locale)
            : `${JSON.stringify(locale)}, ${JSON.stringify(opts)}`;
      return {
        kind: `Intl.${ctorName}`,
        key: `Intl.${ctorName}(${argSrc})`,
        expr: `new Intl.${ctorName}(${argSrc})`,
        isSafeUse: (p, gp, ref) => isDirectMethodCall(p, gp, ref, methods),
      };
    } catch {
      return undefined;
    }
  }
  if (callee.type !== "Identifier") {
    return undefined;
  }
  const name = callee.name as string;
  if (shadowed.has(name)) {
    return undefined;
  }
  if (name === "TextEncoder") {
    if (args.length !== 0) {
      return undefined;
    }
    return {
      kind: "TextEncoder",
      key: "TextEncoder()",
      expr: "new TextEncoder()",
      isSafeUse: (p, gp, ref) => isDirectMethodCall(p, gp, ref, TEXT_ENCODER_METHODS),
    };
  }
  if (name === "TextDecoder") {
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
        isSafeUse: (p, gp, ref) => isNonStreamingDecodeCall(p, gp, ref),
      };
    } catch {
      return undefined;
    }
  }
  if (name === "RegExp") {
    if (args.length < 1 || args.length > 2) {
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
      return {
        kind: "RegExp",
        key: `RegExp(${JSON.stringify(check.source)},${JSON.stringify(check.flags)})`,
        expr,
        isSafeUse: (p, gp, ref) => isDirectMethodCall(p, gp, ref, REGEXP_METHODS) || isStringRegExpArg(p, ref),
      };
    } catch {
      return undefined;
    }
  }
  if (name === "URL") {
    if (args.length !== 1) {
      return undefined;
    }
    const raw = readStringValue(args[0], topStrings, localShadowed);
    if (raw === undefined) {
      return undefined;
    }
    try {
      const check = new URL(raw);
      return {
        kind: "URL",
        key: `URL(${JSON.stringify(check.href)})`,
        expr: `new URL(${JSON.stringify(raw)})`,
        isSafeUse: (p, _gp, ref) => isReadOnlyBaseUrl(p, ref, shadowed),
      };
    } catch {
      return undefined;
    }
  }
  if (name === "Set") {
    if (args.length !== 1 || args[0].type !== "ArrayExpression") {
      return undefined;
    }
    const elements = args[0].elements as (AnyNode | null)[];
    const items: (string | number | boolean | null)[] = [];
    for (const el of elements) {
      if (!el || el.type === "SpreadElement") {
        return undefined;
      }
      const val = readPrimitiveLiteral(el);
      if (val === undefined) {
        return undefined;
      }
      items.push(val);
    }
    const serialized = JSON.stringify(items);
    return {
      kind: "Set",
      key: `Set(${serialized})`,
      expr: `new Set(${serialized})`,
      isSafeUse: (p, gp, ref) => isReadOnlyCollectionUse(p, gp, ref, SET_READ_METHODS),
    };
  }
  if (name === "Map") {
    if (args.length !== 1 || args[0].type !== "ArrayExpression") {
      return undefined;
    }
    const elements = args[0].elements as (AnyNode | null)[];
    const pairs: [string | number | boolean | null, string | number | boolean | null][] = [];
    for (const el of elements) {
      if (!el || el.type !== "ArrayExpression" || (el.elements as (AnyNode | null)[]).length !== 2) {
        return undefined;
      }
      const [kNode, vNode] = el.elements as (AnyNode | null)[];
      if (!kNode || !vNode) {
        return undefined;
      }
      const k = readPrimitiveLiteral(kNode);
      const v = readPrimitiveLiteral(vNode);
      if (k === undefined || v === undefined) {
        return undefined;
      }
      pairs.push([k, v]);
    }
    const serialized = JSON.stringify(pairs);
    return {
      kind: "Map",
      key: `Map(${serialized})`,
      expr: `new Map(${serialized})`,
      isSafeUse: (p, gp, ref) => isReadOnlyCollectionUse(p, gp, ref, MAP_READ_METHODS),
    };
  }
  return undefined;
}

function isConfinedLocalConst(block: AnyNode, declNode: AnyNode, varName: string, spec: HoistSpec): boolean {
  let uses = 0;
  let unsafe = false;

  function scan(node: AnyNode, parent: AnyNode | undefined, grandparent: AnyNode | undefined, shadowed: boolean): void {
    if (unsafe || node === declNode) {
      return;
    }
    let nextShadowed = shadowed;
    if (
      !shadowed &&
      (node.type === "FunctionDeclaration" ||
        node.type === "FunctionExpression" ||
        node.type === "ArrowFunctionExpression")
    ) {
      const bound = new Set<string>();
      if (node.id && typeof (node.id as AnyNode).name === "string") {
        bound.add((node.id as AnyNode).name as string);
      }
      for (const param of node.params as AnyNode[]) {
        collectPatternNames(param, bound);
      }
      if ((node.body as AnyNode).type === "BlockStatement") {
        collectVarNames(node.body as AnyNode, bound);
      }
      if (bound.has(varName)) {
        nextShadowed = true;
      }
    } else if (!shadowed && node.type === "BlockStatement" && node !== block) {
      const bound = new Set<string>();
      collectDeclaredNames(node.body as AnyNode[], bound);
      if (bound.has(varName)) {
        nextShadowed = true;
      }
    }
    if (!nextShadowed && node.type === "Identifier" && node.name === varName) {
      const isPropKey =
        (parent?.type === "MemberExpression" && parent.property === node && !parent.computed) ||
        (parent?.type === "Property" && parent.key === node && !parent.computed && !parent.shorthand) ||
        ((parent?.type === "MethodDefinition" || parent?.type === "PropertyDefinition") &&
          parent.key === node &&
          !parent.computed);
      if (!isPropKey) {
        uses += 1;
        if (!spec.isSafeUse(parent, grandparent, node)) {
          unsafe = true;
          return;
        }
      }
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === "type" || key === "start" || key === "end") {
        continue;
      }
      for (const item of Array.isArray(value) ? value : [value]) {
        if (item && typeof item === "object" && typeof (item as AnyNode).type === "string") {
          scan(item as AnyNode, node, parent, nextShadowed);
        }
      }
    }
  }

  scan(block, undefined, undefined, false);
  return !unsafe && uses > 0;
}

function matchHoistable(
  node: AnyNode,
  parent: AnyNode | undefined,
  grandparent: AnyNode | undefined,
  enclosingBlock: AnyNode | undefined,
  shadowed: Set<string>,
  localShadowed: Set<string>,
  topStrings: Map<string, string>,
): { kind: string; key: string; expr: string } | undefined {
  const spec = parseHoistSpec(node, shadowed, localShadowed, topStrings);
  if (!spec) {
    return undefined;
  }
  if (spec.isSafeUse(parent, grandparent, node)) {
    return { kind: spec.kind, key: spec.key, expr: spec.expr };
  }
  if (
    enclosingBlock &&
    parent?.type === "VariableDeclarator" &&
    parent.init === node &&
    (parent.id as AnyNode).type === "Identifier" &&
    grandparent?.type === "VariableDeclaration" &&
    grandparent.kind === "const" &&
    isConfinedLocalConst(enclosingBlock, parent, (parent.id as AnyNode).name as string, spec)
  ) {
    return { kind: spec.kind, key: spec.key, expr: spec.expr };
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
    enclosingBlock: AnyNode | undefined,
    shadowed: Set<string>,
    localShadowed: Set<string>,
    inFunction: boolean,
  ): void {
    let nextShadowed = shadowed;
    let nextLocalShadowed = localShadowed;
    let nextInFunction = inFunction;
    let nextBlock = enclosingBlock;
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
      nextBlock = node;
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
      const matched = matchHoistable(node, parent, grandparent, nextBlock, nextShadowed, nextLocalShadowed, topStrings);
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
          walk(item as AnyNode, node, parent, nextBlock, nextShadowed, nextLocalShadowed, nextInFunction);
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
    walk(statement as unknown as AnyNode, undefined, undefined, undefined, topShadowed, new Set(), false);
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
