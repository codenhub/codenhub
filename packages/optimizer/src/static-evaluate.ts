import { parseAst } from "rolldown/parseAst";

import type { Expression } from "./factor.ts";

type Primitive = string | number | boolean | null;
type Value = Primitive | { array: Value[] } | { object: [string, Value][] } | { frozen: Value };
type Scope = Map<string, Primitive>;
type ConstPrimitives = Map<string, { value: Primitive; end: number }>;

interface Factory {
  hoisted: boolean;
  end: number;
  params: string[];
  body: Expression;
}

interface AnyNode {
  type: string;
  start: number;
  end: number;
  [key: string]: unknown;
}

// Children reached from a top-level statement without entering a new scope, so a
// name there always resolves to the module binding. Unlisted nodes stop the walk.
const SCOPES = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
  "ClassDeclaration",
  "ClassExpression",
  "BlockStatement",
  "StaticBlock",
  "ForStatement",
  "ForInStatement",
  "ForOfStatement",
  "SwitchStatement",
  "CatchClause",
]);

const OPERATORS: Record<string, (left: Primitive, right: Primitive) => Primitive> = {
  // Primitive operands only, so this is the language's own `+`: concatenate if either is a string.
  "+": (left, right) =>
    typeof left === "string" || typeof right === "string" ? String(left) + String(right) : Number(left) + Number(right),
  "-": (left, right) => Number(left) - Number(right),
  "*": (left, right) => Number(left) * Number(right),
  "/": (left, right) => Number(left) / Number(right),
  "%": (left, right) => Number(left) % Number(right),
  "===": (left, right) => left === right,
  "!==": (left, right) => left !== right,
};

function primitive(node: Expression): Primitive | undefined {
  if (node.type === "Literal") {
    const { value } = node;
    if ("regex" in node && node.regex) {
      return undefined;
    }
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      return value;
    }
    return value === null && node.raw === "null" ? null : undefined;
  }
  if (node.type === "UnaryExpression" && node.operator === "-" && node.argument.type === "Literal") {
    const value = primitive(node.argument);
    return typeof value === "number" ? -value : undefined;
  }
  return undefined;
}

function resolvePrimitive(node: Expression, consts: ConstPrimitives, callStart: number): Primitive | undefined {
  const direct = primitive(node);
  if (direct !== undefined) {
    return direct;
  }
  if (node.type === "Identifier") {
    const entry = consts.get(node.name);
    if (entry && callStart >= entry.end) {
      return entry.value;
    }
  }
  return undefined;
}

interface InterpretContext {
  scope: Scope;
  consts: ConstPrimitives;
  callStart: number;
  objectShadowed: boolean;
}

/**
 * Interpret a whitelisted data expression. Only literals, parameters, earlier const
 * primitives, plain objects, dense arrays, Object.freeze, templates, conditionals and
 * arithmetic/equality on primitives qualify.
 */
function interpret(node: Expression, ctx: InterpretContext): Value | undefined {
  const literal = primitive(node);
  if (literal !== undefined) {
    return literal;
  }
  switch (node.type) {
    case "Identifier": {
      if (ctx.scope.has(node.name)) {
        return ctx.scope.get(node.name);
      }
      const entry = ctx.consts.get(node.name);
      return entry && ctx.callStart >= entry.end ? entry.value : undefined;
    }
    case "UnaryExpression": {
      if (node.operator === "-") {
        const value = interpret(node.argument, ctx);
        return value === undefined || isComposite(value) ? undefined : -Number(value);
      }
      if (node.operator === "!") {
        const value = interpret(node.argument, ctx);
        return value === undefined || isComposite(value) ? undefined : !value;
      }
      return undefined;
    }
    case "ConditionalExpression": {
      const test = interpret(node.test, ctx);
      if (test === undefined || isComposite(test)) {
        return undefined;
      }
      return interpret(test ? node.consequent : node.alternate, ctx);
    }
    case "LogicalExpression": {
      const left = interpret(node.left, ctx);
      if (left === undefined || isComposite(left)) {
        return undefined;
      }
      if (node.operator === "??") {
        return left === null ? interpret(node.right, ctx) : left;
      }
      if (node.operator === "||") {
        return left ? left : interpret(node.right, ctx);
      }
      if (node.operator === "&&") {
        return left ? interpret(node.right, ctx) : left;
      }
      return undefined;
    }
    case "CallExpression": {
      if (
        !ctx.objectShadowed &&
        !node.optional &&
        node.arguments.length === 1 &&
        node.arguments[0].type !== "SpreadElement" &&
        node.callee.type === "MemberExpression" &&
        !node.callee.computed &&
        !node.callee.optional &&
        node.callee.object.type === "Identifier" &&
        node.callee.object.name === "Object" &&
        !ctx.scope.has("Object") &&
        node.callee.property.type === "Identifier" &&
        node.callee.property.name === "freeze"
      ) {
        const inner = interpret(node.arguments[0], ctx);
        return inner !== undefined && isComposite(inner) ? { frozen: inner } : inner;
      }
      return undefined;
    }
    case "ObjectExpression": {
      const entries: [string, Value][] = [];
      for (const property of node.properties) {
        if (property.type !== "Property" || property.computed || property.kind !== "init" || property.method) {
          return undefined;
        }
        const { key } = property;
        const name = key.type === "Identifier" ? key.name : key.type === "Literal" ? key.value : undefined;
        if (
          (typeof name !== "string" && typeof name !== "number") ||
          String(name) === "__proto__" ||
          entries.some(([seen]) => seen === String(name))
        ) {
          return undefined;
        }
        const value = interpret(property.value, ctx);
        if (value === undefined) {
          return undefined;
        }
        entries.push([String(name), value]);
      }
      return { object: entries };
    }
    case "ArrayExpression": {
      const items: Value[] = [];
      for (const item of node.elements) {
        const value = item && item.type !== "SpreadElement" ? interpret(item, ctx) : undefined;
        if (value === undefined) {
          return undefined;
        }
        items.push(value);
      }
      return { array: items };
    }
    case "TemplateLiteral": {
      // An untagged template always has cooked text.
      let text = node.quasis[0].value.cooked ?? "";
      for (const [index, expression] of node.expressions.entries()) {
        const value = interpret(expression, ctx);
        if (value === undefined || isComposite(value)) {
          return undefined;
        }
        text += String(value) + (node.quasis[index + 1].value.cooked ?? "");
      }
      return text;
    }
    case "BinaryExpression": {
      const operation = OPERATORS[node.operator];
      if (!operation || node.left.type === "PrivateIdentifier") {
        return undefined;
      }
      const left = interpret(node.left, ctx);
      const right = interpret(node.right, ctx);
      if (left === undefined || right === undefined || isComposite(left) || isComposite(right)) {
        return undefined;
      }
      return operation(left, right);
    }
    default:
      return undefined;
  }
}

function isComposite(value: Value): value is { array: Value[] } | { object: [string, Value][] } | { frozen: Value } {
  return typeof value === "object" && value !== null;
}

/** Emit a fresh literal, or nothing when the value has no exact unshadowable spelling. */
function emit(value: Value): string | undefined {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || Object.is(value, -0)) {
      return undefined;
    }
    return String(value);
  }
  if (typeof value === "string" || typeof value === "boolean" || value === null) {
    return JSON.stringify(value);
  }
  if ("frozen" in value) {
    const inner = emit(value.frozen);
    return inner === undefined ? undefined : `/* @__PURE__ */ Object.freeze(${inner})`;
  }
  const parts: string[] = [];
  for (const item of "array" in value ? value.array : value.object) {
    const text = emit(Array.isArray(item) ? item[1] : item);
    if (text === undefined) {
      return undefined;
    }
    parts.push(Array.isArray(item) ? `${JSON.stringify(item[0])}: ${text}` : text);
  }
  return "array" in value ? `[${parts.join(", ")}]` : `{ ${parts.join(", ")} }`;
}

function singleReturnExpression(body: AnyNode): Expression | undefined {
  if (body.type !== "BlockStatement") {
    return body as unknown as Expression;
  }
  const stmts = body.body as AnyNode[];
  if (stmts.length === 1 && stmts[0].type === "ReturnStatement" && stmts[0].argument) {
    return stmts[0].argument as unknown as Expression;
  }
  return undefined;
}

function collectReassigned(statements: ReturnType<typeof parseAst>["body"]): Set<string> {
  const names = new Set<string>();
  function walk(node: AnyNode): void {
    if (node.type === "AssignmentExpression" && (node.left as AnyNode).type === "Identifier") {
      names.add((node.left as AnyNode).name as string);
    } else if (node.type === "UpdateExpression" && (node.argument as AnyNode).type === "Identifier") {
      names.add((node.argument as AnyNode).name as string);
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === "type" || key === "start" || key === "end") {
        continue;
      }
      for (const item of Array.isArray(value) ? value : [value]) {
        if (item && typeof item === "object" && typeof (item as AnyNode).type === "string") {
          walk(item as AnyNode);
        }
      }
    }
  }
  for (const statement of statements) {
    walk(statement as unknown as AnyNode);
  }
  return names;
}

function collectModuleInfo(statements: ReturnType<typeof parseAst>["body"]) {
  const reassigned = collectReassigned(statements);
  const found = new Map<string, Factory>();
  const consts: ConstPrimitives = new Map();
  let objectShadowed = false;

  for (const statement of statements) {
    if (statement.type === "ImportDeclaration") {
      for (const spec of statement.specifiers) {
        if (spec.local.name === "Object") {
          objectShadowed = true;
        }
      }
      continue;
    }
    const inner = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
    if (!inner) {
      continue;
    }
    if (inner.type === "FunctionDeclaration" && inner.id) {
      if (inner.id.name === "Object") {
        objectShadowed = true;
      }
      if (
        !inner.async &&
        !inner.generator &&
        !reassigned.has(inner.id.name) &&
        inner.params.every((param) => param.type === "Identifier")
      ) {
        const body = singleReturnExpression(inner.body as unknown as AnyNode);
        const params = inner.params.map((param) => (param as { name: string }).name);
        if (body && new Set(params).size === params.length) {
          found.set(inner.id.name, { hoisted: true, end: statement.end, params, body });
        }
      }
      continue;
    }
    if (inner.type === "ClassDeclaration" && inner.id?.name === "Object") {
      objectShadowed = true;
      continue;
    }
    if (inner.type !== "VariableDeclaration") {
      continue;
    }
    for (const { id, init } of inner.declarations) {
      if (id.type !== "Identifier") {
        continue;
      }
      if (id.name === "Object") {
        objectShadowed = true;
      }
      if (inner.kind !== "const" || !init) {
        continue;
      }
      const constValue = primitive(init);
      if (constValue !== undefined) {
        consts.set(id.name, { value: constValue, end: statement.end });
        continue;
      }
      if (
        init.type === "ArrowFunctionExpression" &&
        !init.async &&
        init.params.every((param) => param.type === "Identifier")
      ) {
        const body = singleReturnExpression(init.body as unknown as AnyNode);
        const params = init.params.map((param) => (param as { name: string }).name);
        if (body && new Set(params).size === params.length) {
          found.set(id.name, { hoisted: false, end: statement.end, params, body });
        }
      }
    }
  }
  return { found, consts, objectShadowed };
}

/** Replace calls to local constant data factories with the literal each returns. */
export function evaluate(
  code: string,
  parsed?: ReturnType<typeof parseAst>["body"],
): { code: string; records: number } | undefined {
  const statements = parsed ?? parseAst(code).body;
  const { found: known, consts, objectShadowed } = collectModuleInfo(statements);
  if (!known.size) {
    return undefined;
  }
  const edits: { start: number; end: number; text: string }[] = [];
  const visit = (node: AnyNode) => {
    if (SCOPES.has(node.type)) {
      return;
    }
    if (node.type === "CallExpression" && tryCall(node)) {
      return;
    }
    for (const child of Object.values(node)) {
      for (const item of Array.isArray(child) ? child : [child]) {
        if (item && typeof item === "object" && typeof (item as AnyNode).type === "string") {
          visit(item as AnyNode);
        }
      }
    }
  };
  const tryCall = (node: AnyNode) => {
    const call = node as unknown as Extract<Expression, { type: "CallExpression" }>;
    const factory = call.callee.type === "Identifier" ? known.get(call.callee.name) : undefined;
    // A call before a non-hoisted const declaration throws in the original, so it stays.
    if (
      !factory ||
      call.optional ||
      (!factory.hoisted && call.start < factory.end) ||
      call.arguments.length !== factory.params.length
    ) {
      return false;
    }
    const scope: Scope = new Map();
    for (const [index, argument] of call.arguments.entries()) {
      const value = argument.type === "SpreadElement" ? undefined : resolvePrimitive(argument, consts, call.start);
      if (value === undefined) {
        return false;
      }
      scope.set(factory.params[index], value);
    }
    const value = interpret(factory.body, { scope, consts, callStart: call.start, objectShadowed });
    const text = value === undefined ? undefined : emit(value);
    if (text === undefined) {
      return false;
    }
    edits.push({ start: call.start, end: call.end, text: `(${text})` });
    return true;
  };
  for (const statement of statements) {
    if (statement.type !== "ImportDeclaration") {
      visit(statement as unknown as AnyNode);
    }
  }
  if (!edits.length) {
    return undefined;
  }
  let result = "";
  let offset = 0;
  for (const { start, end, text } of edits.sort((a, b) => a.start - b.start)) {
    result += code.slice(offset, start) + text;
    offset = end;
  }
  return { code: result + code.slice(offset), records: edits.length };
}
