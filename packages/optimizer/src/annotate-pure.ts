import { parseAst } from "rolldown/parseAst";

type Statements = ReturnType<typeof parseAst>["body"];
type AnyNode = { type: string; start: number; end: number; [key: string]: unknown };

const FRESH_OBJECT_METHODS = new Set(["freeze", "seal", "preventExtensions"]);

const PURE_OBJECT_METHODS = new Set(["fromEntries", "keys", "values", "entries", "getPrototypeOf", "create"]);

const PURE_COLLECTION_METHODS = new Set([
  "split",
  "join",
  "slice",
  "concat",
  "map",
  "filter",
  "flatMap",
  "toSorted",
  "trim",
  "toLowerCase",
  "toUpperCase",
]);

const SAFE_INTRINSICS = new Set([
  "Object",
  "Array",
  "String",
  "Number",
  "Boolean",
  "Math",
  "Symbol",
  "RegExp",
  "Date",
  "Error",
  "Map",
  "Set",
  "WeakMap",
  "WeakSet",
  "Uint8Array",
  "Int8Array",
  "Uint8ClampedArray",
  "Uint16Array",
  "Int16Array",
  "Uint32Array",
  "Int32Array",
  "Float32Array",
  "Float64Array",
  "BigInt64Array",
  "BigUint64Array",
  "ArrayBuffer",
  "SharedArrayBuffer",
  "DataView",
  "Promise",
  "URL",
  "URLSearchParams",
  "TextEncoder",
  "TextDecoder",
]);

const PURE_TYPED_ARRAYS = new Set([
  "Uint8Array",
  "Int8Array",
  "Uint8ClampedArray",
  "Uint16Array",
  "Int16Array",
  "Uint32Array",
  "Int32Array",
  "Float32Array",
  "Float64Array",
]);

const MAX_PURE_TYPED_ARRAY_LENGTH = 65_536;

const PURE_MATH_METHODS = new Set([
  "abs",
  "acos",
  "acosh",
  "asin",
  "asinh",
  "atan",
  "atan2",
  "atanh",
  "cbrt",
  "ceil",
  "clz32",
  "cos",
  "cosh",
  "exp",
  "expm1",
  "floor",
  "fround",
  "hypot",
  "imul",
  "log",
  "log1p",
  "log10",
  "log2",
  "max",
  "min",
  "pow",
  "round",
  "sign",
  "sin",
  "sinh",
  "sqrt",
  "tan",
  "tanh",
  "trunc",
]);

const PURE_CONSTRUCTORS = new Set([
  "Set",
  "Map",
  "WeakSet",
  "WeakMap",
  "RegExp",
  "TextEncoder",
  "TextDecoder",
  "URL",
  ...PURE_TYPED_ARRAYS,
]);

const PURE_COMMENT = /\/\*[\s*]*[@#]__PURE__[\s*]*\*\//u;

function collectPatternNames(pattern: AnyNode, target: Set<string>): boolean {
  switch (pattern.type) {
    case "Identifier":
      target.add(pattern.name as string);
      return true;
    case "AssignmentPattern":
      return collectPatternNames(pattern.left as AnyNode, target);
    case "RestElement":
      return collectPatternNames(pattern.argument as AnyNode, target);
    case "ArrayPattern":
      return (pattern.elements as (AnyNode | null)[]).every((el) => el === null || collectPatternNames(el, target));
    case "ObjectPattern":
      return (pattern.properties as AnyNode[]).every((prop) =>
        prop.type === "RestElement"
          ? collectPatternNames(prop.argument as AnyNode, target)
          : collectPatternNames(prop.value as AnyNode, target),
      );
    default:
      return false;
  }
}

function collectTopLevelBindings(statements: Statements): Set<string> {
  const names = new Set<string>();
  for (const statement of statements) {
    if (statement.type === "ImportDeclaration") {
      for (const specifier of statement.specifiers) {
        names.add(specifier.local.name);
      }
      continue;
    }
    const inner =
      statement.type === "ExportNamedDeclaration" || statement.type === "ExportDefaultDeclaration"
        ? statement.declaration
        : statement;
    if (!inner) {
      continue;
    }
    if (inner.type === "VariableDeclaration") {
      for (const decl of inner.declarations) {
        collectPatternNames(decl.id as unknown as AnyNode, names);
      }
    } else if ((inner.type === "FunctionDeclaration" || inner.type === "ClassDeclaration") && inner.id) {
      names.add(inner.id.name);
    }
  }
  return names;
}

function containsCall(node: AnyNode): boolean {
  if (node.type === "CallExpression" || node.type === "NewExpression") {
    return true;
  }
  if (
    node.type === "FunctionExpression" ||
    node.type === "ArrowFunctionExpression" ||
    node.type === "ClassExpression"
  ) {
    return false;
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === "type" || key === "start" || key === "end") {
      continue;
    }
    for (const item of Array.isArray(value) ? value : [value]) {
      if (
        item &&
        typeof item === "object" &&
        typeof (item as AnyNode).type === "string" &&
        containsCall(item as AnyNode)
      ) {
        return true;
      }
    }
  }
  return false;
}

function isStringLiteral(node: AnyNode): boolean {
  return node.type === "Literal" && typeof node.value === "string";
}

function isBooleanLiteral(node: AnyNode): boolean {
  return (
    (node.type === "Literal" && typeof node.value === "boolean") ||
    (node.type === "UnaryExpression" &&
      node.operator === "!" &&
      (node.argument as AnyNode).type === "Literal" &&
      ((node.argument as AnyNode).value === 0 || (node.argument as AnyNode).value === 1))
  );
}

function resolveStaticString(node: AnyNode, locals: Set<string>, ctx: PureContext): string | undefined {
  if (node.type === "Literal" && typeof node.value === "string") {
    return node.value;
  }
  if (node.type === "Identifier" && !locals.has(node.name as string)) {
    return ctx.constStrings.get(node.name as string);
  }
  if (node.type === "TemplateLiteral") {
    const quasis = node.quasis as { value: { cooked?: string } }[];
    let out = quasis[0]?.value.cooked ?? "";
    for (const [index, expr] of (node.expressions as AnyNode[]).entries()) {
      const part = resolveStaticString(expr, locals, ctx);
      if (part === undefined) {
        return undefined;
      }
      out += part + (quasis[index + 1]?.value.cooked ?? "");
    }
    return out;
  }
  if (node.type === "TaggedTemplateExpression") {
    const tag = node.tag as AnyNode;
    if (
      tag.type === "MemberExpression" &&
      !tag.computed &&
      !tag.optional &&
      isGlobal(tag.object as AnyNode, "String", locals, ctx) &&
      (tag.property as AnyNode).type === "Identifier" &&
      (tag.property as AnyNode).name === "raw"
    ) {
      const quasi = node.quasi as AnyNode;
      const quasis = quasi.quasis as { value: { raw?: string } }[];
      let out = quasis[0]?.value.raw ?? "";
      for (const [index, expr] of (quasi.expressions as AnyNode[]).entries()) {
        const part = resolveStaticString(expr, locals, ctx);
        if (part === undefined) {
          return undefined;
        }
        out += part + (quasis[index + 1]?.value.raw ?? "");
      }
      return out;
    }
  }
  if (node.type === "BinaryExpression" && node.operator === "+") {
    const left = resolveStaticString(node.left as AnyNode, locals, ctx);
    const right = resolveStaticString(node.right as AnyNode, locals, ctx);
    if (left !== undefined && right !== undefined) {
      return left + right;
    }
  }
  return undefined;
}

function isSafeTextDecoderOptions(node: AnyNode): boolean {
  if (node.type !== "ObjectExpression") {
    return false;
  }
  for (const prop of node.properties as AnyNode[]) {
    if (prop.type !== "Property" || prop.computed || prop.kind !== "init" || prop.method) {
      return false;
    }
    const key = prop.key as AnyNode;
    const name = key.type === "Identifier" ? (key.name as string) : key.type === "Literal" ? String(key.value) : null;
    if ((name !== "fatal" && name !== "ignoreBOM") || !isBooleanLiteral(prop.value as AnyNode)) {
      return false;
    }
  }
  return true;
}

interface PureContext {
  shadowed: Set<string>;
  pureBindings: Set<string>;
  pureFunctions: Set<string>;
  constStrings: Map<string, string>;
}

export interface ImportedPure {
  bindings?: ReadonlySet<string>;
  functions?: ReadonlySet<string>;
}

function isGlobal(node: AnyNode, name: string, locals: Set<string>, ctx: PureContext): boolean {
  return node.type === "Identifier" && node.name === name && !locals.has(name) && !ctx.shadowed.has(name);
}

function isSafeIntrinsicTarget(node: AnyNode, locals: Set<string>, ctx: PureContext): boolean {
  if (
    node.type === "Identifier" &&
    SAFE_INTRINSICS.has(node.name as string) &&
    !locals.has(node.name as string) &&
    !ctx.shadowed.has(node.name as string)
  ) {
    return true;
  }
  if (
    node.type === "MemberExpression" &&
    !node.computed &&
    !node.optional &&
    (node.property as AnyNode).type === "Identifier" &&
    (node.property as AnyNode).name === "prototype"
  ) {
    return isSafeIntrinsicTarget(node.object as AnyNode, locals, ctx);
  }
  if (
    node.type === "CallExpression" &&
    !node.optional &&
    (node.arguments as AnyNode[]).length === 1 &&
    (node.callee as AnyNode).type === "MemberExpression"
  ) {
    const callee = node.callee as AnyNode;
    if (
      !callee.computed &&
      !callee.optional &&
      isGlobal(callee.object as AnyNode, "Object", locals, ctx) &&
      (callee.property as AnyNode).type === "Identifier" &&
      (callee.property as AnyNode).name === "getPrototypeOf"
    ) {
      return isSafeIntrinsicTarget((node.arguments as AnyNode[])[0], locals, ctx);
    }
  }
  return false;
}

function collectPurePattern(
  pattern: AnyNode,
  target: Set<string>,
  locals: Set<string>,
  ctx: PureContext,
  ownedMutable?: Set<string>,
): boolean {
  switch (pattern.type) {
    case "Identifier":
      target.add(pattern.name as string);
      return true;
    case "AssignmentPattern":
      return (
        isPureExpression(pattern.right as AnyNode, locals, ctx, ownedMutable) &&
        collectPurePattern(pattern.left as AnyNode, target, locals, ctx, ownedMutable)
      );
    case "RestElement":
      return collectPurePattern(pattern.argument as AnyNode, target, locals, ctx, ownedMutable);
    case "ArrayPattern":
      return (pattern.elements as (AnyNode | null)[]).every(
        (el) => el === null || collectPurePattern(el, target, locals, ctx, ownedMutable),
      );
    case "ObjectPattern":
      return (pattern.properties as AnyNode[]).every((prop) => {
        if (prop.type === "RestElement") {
          return collectPurePattern(prop.argument as AnyNode, target, locals, ctx, ownedMutable);
        }
        if (prop.computed && !isPureExpression(prop.key as AnyNode, locals, ctx, ownedMutable)) {
          return false;
        }
        return collectPurePattern(prop.value as AnyNode, target, locals, ctx, ownedMutable);
      });
    default:
      return false;
  }
}

function isPureFunctionNode(fn: AnyNode, outerLocals: Set<string>, ctx: PureContext): boolean {
  if (fn.async || fn.generator) {
    return false;
  }
  const locals = new Set(outerLocals);
  for (const param of fn.params as AnyNode[]) {
    if (!collectPurePattern(param, locals, locals, ctx)) {
      return false;
    }
  }
  const body = fn.body as AnyNode;
  if (body.type !== "BlockStatement") {
    return isPureExpression(body, locals, ctx);
  }
  return isPureBlock(body.body as AnyNode[], locals, ctx);
}

function isPureBlock(statements: AnyNode[], outerLocals: Set<string>, ctx: PureContext): boolean {
  const locals = new Set(outerLocals);
  const ownedMutable = new Set<string>();
  for (const stmt of statements) {
    switch (stmt.type) {
      case "VariableDeclaration": {
        for (const decl of stmt.declarations as AnyNode[]) {
          const declNames = new Set<string>();
          if (!collectPurePattern(decl.id as AnyNode, declNames, locals, ctx, ownedMutable)) {
            return false;
          }
          if (decl.init && !isPureExpression(decl.init as AnyNode, locals, ctx, ownedMutable)) {
            return false;
          }
          for (const name of declNames) {
            locals.add(name);
            ownedMutable.add(name);
          }
        }
        break;
      }
      case "ReturnStatement":
        if (stmt.argument && !isPureExpression(stmt.argument as AnyNode, locals, ctx, ownedMutable)) {
          return false;
        }
        break;
      case "IfStatement": {
        if (!isPureExpression(stmt.test as AnyNode, locals, ctx)) {
          return false;
        }
        const consequent = stmt.consequent as AnyNode;
        const okConsequent =
          consequent.type === "BlockStatement"
            ? isPureBlock(consequent.body as AnyNode[], locals, ctx)
            : isPureBlock([consequent], locals, ctx);
        if (!okConsequent) {
          return false;
        }
        if (stmt.alternate) {
          const alternate = stmt.alternate as AnyNode;
          const okAlternate =
            alternate.type === "BlockStatement"
              ? isPureBlock(alternate.body as AnyNode[], locals, ctx)
              : isPureBlock([alternate], locals, ctx);
          if (!okAlternate) {
            return false;
          }
        }
        break;
      }
      case "ExpressionStatement": {
        const expr = stmt.expression as AnyNode;
        if (
          expr.type === "AssignmentExpression" &&
          (expr.left as AnyNode).type === "Identifier" &&
          ownedMutable.has((expr.left as AnyNode).name as string) &&
          isPureExpression(expr.right as AnyNode, locals, ctx)
        ) {
          break;
        }
        if (!isPureExpression(expr, locals, ctx)) {
          return false;
        }
        break;
      }
      case "EmptyStatement":
        break;
      default:
        return false;
    }
  }
  return true;
}

function isPureExpression(node: AnyNode, locals: Set<string>, ctx: PureContext, ownedMutable?: Set<string>): boolean {
  switch (node.type) {
    case "Literal":
      return true;
    case "Identifier": {
      const name = node.name as string;
      return (
        name === "undefined" ||
        locals.has(name) ||
        ctx.pureBindings.has(name) ||
        ctx.pureFunctions.has(name) ||
        (SAFE_INTRINSICS.has(name) && !ctx.shadowed.has(name))
      );
    }
    case "TemplateLiteral":
      return (node.expressions as AnyNode[]).every((expr) => isPureExpression(expr, locals, ctx));
    case "UnaryExpression":
      return node.operator !== "delete" && isPureExpression(node.argument as AnyNode, locals, ctx);
    case "BinaryExpression":
    case "LogicalExpression":
      return (
        isPureExpression(node.left as AnyNode, locals, ctx) && isPureExpression(node.right as AnyNode, locals, ctx)
      );
    case "ConditionalExpression":
      return (
        isPureExpression(node.test as AnyNode, locals, ctx) &&
        isPureExpression(node.consequent as AnyNode, locals, ctx) &&
        isPureExpression(node.alternate as AnyNode, locals, ctx)
      );
    case "ArrayExpression":
      return (node.elements as (AnyNode | null)[]).every((item) => {
        if (item === null) {
          return true;
        }
        return item.type === "SpreadElement"
          ? isPureExpression(item.argument as AnyNode, locals, ctx)
          : isPureExpression(item, locals, ctx);
      });
    case "ObjectExpression":
      return (node.properties as AnyNode[]).every((prop) => {
        if (prop.type === "SpreadElement") {
          return isPureExpression(prop.argument as AnyNode, locals, ctx);
        }
        if (prop.type !== "Property" || prop.kind !== "init") {
          return false;
        }
        if (prop.computed && !isPureExpression(prop.key as AnyNode, locals, ctx)) {
          return false;
        }
        return isPureExpression(prop.value as AnyNode, locals, ctx);
      });
    case "ArrowFunctionExpression":
    case "FunctionExpression":
      return isPureFunctionNode(node, locals, ctx);
    case "ChainExpression":
      return isPureExpression(node.expression as AnyNode, locals, ctx);
    case "MemberExpression": {
      if (!isPureExpression(node.object as AnyNode, locals, ctx)) {
        return false;
      }
      if (node.computed) {
        return isPureExpression(node.property as AnyNode, locals, ctx);
      }
      return true;
    }
    case "NewExpression":
      return isPureNew(node, locals, ctx);
    case "CallExpression":
      return isPureCall(node, locals, ctx, ownedMutable);
    default:
      return false;
  }
}

function canConstructRegExp(args: AnyNode[], locals: Set<string>, ctx: PureContext): boolean {
  if (args.length < 1 || args.length > 2) {
    return false;
  }
  const pattern = resolveStaticString(args[0], locals, ctx);
  const flags = args.length === 2 ? resolveStaticString(args[1], locals, ctx) : "";
  if (pattern === undefined || flags === undefined) {
    return false;
  }
  try {
    void new RegExp(pattern, flags || undefined);
    return true;
  } catch {
    return false;
  }
}

function canConstructUrl(args: AnyNode[], locals: Set<string>, ctx: PureContext): boolean {
  if (args.length < 1 || args.length > 2) {
    return false;
  }
  const first = resolveStaticString(args[0], locals, ctx);
  const second = args.length === 2 ? resolveStaticString(args[1], locals, ctx) : undefined;
  if (first === undefined || (args.length === 2 && second === undefined)) {
    return false;
  }
  try {
    void new URL(first, second);
    return true;
  } catch {
    return false;
  }
}

function canConstructTextDecoder(args: AnyNode[], locals: Set<string>, ctx: PureContext): boolean {
  if (args.length === 0) {
    return true;
  }
  const encoding = resolveStaticString(args[0], locals, ctx);
  if (encoding === undefined) {
    return false;
  }
  if (args.length > 2 || (args.length === 2 && !isSafeTextDecoderOptions(args[1]))) {
    return false;
  }
  try {
    void new TextDecoder(encoding);
    return true;
  } catch {
    return false;
  }
}

function canConstructTypedArray(args: AnyNode[]): boolean {
  if (args.length === 0) {
    return true;
  }
  if (args.length !== 1) {
    return false;
  }
  const arg = args[0];
  if (arg.type === "Literal" && typeof arg.value === "number") {
    return Number.isInteger(arg.value) && arg.value >= 0 && arg.value <= MAX_PURE_TYPED_ARRAY_LENGTH;
  }
  if (arg.type === "ArrayExpression") {
    const elements = arg.elements as (AnyNode | null)[];
    return (
      elements.length <= MAX_PURE_TYPED_ARRAY_LENGTH &&
      elements.every((el) => el !== null && el.type === "Literal" && typeof el.value === "number")
    );
  }
  return false;
}

function isPureNew(node: AnyNode, locals: Set<string>, ctx: PureContext): boolean {
  const callee = node.callee as AnyNode;
  if (callee.type !== "Identifier") {
    return false;
  }
  const name = callee.name as string;
  if (!PURE_CONSTRUCTORS.has(name) || locals.has(name) || ctx.shadowed.has(name)) {
    return false;
  }
  const args = node.arguments as AnyNode[];
  if (args.some((arg) => arg.type === "SpreadElement")) {
    return false;
  }
  if (PURE_TYPED_ARRAYS.has(name)) {
    return canConstructTypedArray(args);
  }
  switch (name) {
    case "WeakSet":
    case "WeakMap":
    case "TextEncoder":
      return args.length === 0;
    case "Set":
    case "Map":
      return args.length <= 1 && (args.length === 0 || isPureExpression(args[0], locals, ctx));
    case "RegExp":
      return canConstructRegExp(args, locals, ctx);
    case "URL":
      return canConstructUrl(args, locals, ctx);
    case "TextDecoder":
      return canConstructTextDecoder(args, locals, ctx);
    default:
      return false;
  }
}

function isFreshAllocation(node: AnyNode, locals: Set<string>, ctx: PureContext, ownedMutable?: Set<string>): boolean {
  if (node.type === "ObjectExpression" || node.type === "ArrayExpression" || node.type === "NewExpression") {
    return true;
  }
  if (node.type === "Identifier") {
    return ownedMutable?.has(node.name as string) ?? false;
  }
  if (node.type === "CallExpression" && !node.optional) {
    const callee = node.callee as AnyNode;
    if (callee.type === "MemberExpression" && !callee.computed && !callee.optional) {
      const prop = callee.property as AnyNode;
      if (prop.type !== "Identifier") {
        return false;
      }
      const method = prop.name as string;
      if (isGlobal(callee.object as AnyNode, "Object", locals, ctx)) {
        return PURE_OBJECT_METHODS.has(method) || FRESH_OBJECT_METHODS.has(method);
      }
      return PURE_COLLECTION_METHODS.has(method);
    }
  }
  return false;
}

function isPureCall(node: AnyNode, locals: Set<string>, ctx: PureContext, ownedMutable?: Set<string>): boolean {
  const callee = node.callee as AnyNode;
  const args = node.arguments as AnyNode[];
  if (args.some((arg) => arg.type === "SpreadElement")) {
    return false;
  }
  if (callee.type === "Identifier") {
    const name = callee.name as string;
    if (isGlobal(callee, "Symbol", locals, ctx)) {
      return args.length <= 1 && (args.length === 0 || isStringLiteral(args[0]));
    }
    if (ctx.pureFunctions.has(name) && !locals.has(name)) {
      return args.every((arg) => isPureExpression(arg, locals, ctx));
    }
    return false;
  }
  if (callee.type !== "MemberExpression" || callee.computed || callee.optional) {
    return false;
  }
  const prop = callee.property as AnyNode;
  if (prop.type !== "Identifier") {
    return false;
  }
  const method = prop.name as string;
  const obj = callee.object as AnyNode;
  if (isGlobal(obj, "Symbol", locals, ctx)) {
    return method === "for" && args.length === 1 && isStringLiteral(args[0]);
  }
  if (isGlobal(obj, "Math", locals, ctx)) {
    return PURE_MATH_METHODS.has(method) && args.every((arg) => isPureExpression(arg, locals, ctx));
  }
  if (isGlobal(obj, "Object", locals, ctx)) {
    if (method === "getOwnPropertyDescriptor") {
      return args.length === 2 && isSafeIntrinsicTarget(args[0], locals, ctx) && isStringLiteral(args[1]);
    }
    if (method === "create") {
      return args.length === 1 && args[0].type === "Literal" && args[0].value === null;
    }
    if (FRESH_OBJECT_METHODS.has(method)) {
      return (
        args.length === 1 &&
        isFreshAllocation(args[0], locals, ctx, ownedMutable) &&
        isPureExpression(args[0], locals, ctx, ownedMutable)
      );
    }
    if (PURE_OBJECT_METHODS.has(method)) {
      return args.length === 1 && isPureExpression(args[0], locals, ctx);
    }
    return false;
  }
  if (PURE_COLLECTION_METHODS.has(method)) {
    return isPureExpression(obj, locals, ctx) && args.every((arg) => isPureExpression(arg, locals, ctx));
  }
  return false;
}

// Mark provably pure top-level initializers with a pure IIFE so Rolldown drops unused bindings without leaving comments.
export function annotatePure(
  code: string,
  parsed?: Statements,
  importedPure?: ImportedPure,
):
  | { code: string; names: string[]; records: number; pureBindings: Set<string>; pureFunctions: Set<string> }
  | undefined {
  const analysis = analyzePureModule(code, parsed, importedPure);
  if (!analysis.edits.length) {
    return undefined;
  }

  let output = "";
  let offset = 0;
  for (const { start, end } of analysis.edits) {
    output += `${code.slice(offset, start)}/* @__PURE__ */ (() => (${code.slice(start, end)}))()`;
    offset = end;
  }
  output += code.slice(offset);
  return {
    code: output,
    names: analysis.edits.map((edit) => edit.name),
    records: analysis.edits.length,
    pureBindings: analysis.pureBindings,
    pureFunctions: analysis.pureFunctions,
  };
}

export function analyzePureModule(
  code: string,
  parsed?: Statements,
  importedPure?: ImportedPure,
): {
  edits: { start: number; end: number; name: string }[];
  pureBindings: Set<string>;
  pureFunctions: Set<string>;
} {
  const statements = parsed ?? parseAst(code).body;
  const shadowed = collectTopLevelBindings(statements);
  const ctx: PureContext = {
    shadowed,
    pureBindings: new Set(importedPure?.bindings),
    pureFunctions: new Set(importedPure?.functions),
    constStrings: new Map(),
  };

  // First pass: register module-level function declarations whose bodies are pure.
  // Repeat to fixed point for small helper chains (bounded by function count).
  const fnDecls: { name: string; node: AnyNode }[] = [];
  for (const statement of statements) {
    const inner = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
    if (inner?.type === "FunctionDeclaration" && inner.id) {
      fnDecls.push({ name: inner.id.name, node: inner as unknown as AnyNode });
    }
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const { name, node } of fnDecls) {
      if (!ctx.pureFunctions.has(name) && isPureFunctionNode(node, new Set(), ctx)) {
        ctx.pureFunctions.add(name);
        changed = true;
      }
    }
  }

  const edits: { start: number; end: number; name: string }[] = [];
  const emptyLocals = new Set<string>();

  for (const statement of statements) {
    const inner = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
    if (inner?.type !== "VariableDeclaration" || inner.kind !== "const") {
      continue;
    }
    for (const decl of inner.declarations) {
      if (decl.id.type !== "Identifier" || !decl.init) {
        continue;
      }
      const name = decl.id.name;
      const init = decl.init as unknown as AnyNode;
      if (
        (init.type === "ArrowFunctionExpression" || init.type === "FunctionExpression") &&
        isPureFunctionNode(init, emptyLocals, ctx)
      ) {
        ctx.pureFunctions.add(name);
        ctx.pureBindings.add(name);
        continue;
      }
      if (!containsCall(init)) {
        const staticString = resolveStaticString(init, emptyLocals, ctx);
        if (staticString !== undefined) {
          ctx.constStrings.set(name, staticString);
        }
        if (isPureExpression(init, emptyLocals, ctx)) {
          ctx.pureBindings.add(name);
        }
        continue;
      }
      const prefix = code.slice(decl.id.end, init.start);
      if (PURE_COMMENT.test(prefix)) {
        ctx.pureBindings.add(name);
        continue;
      }
      if (isPureExpression(init, emptyLocals, ctx)) {
        ctx.pureBindings.add(name);
        edits.push({ start: init.start, end: init.end, name });
      }
    }
  }

  return { edits, pureBindings: ctx.pureBindings, pureFunctions: ctx.pureFunctions };
}
