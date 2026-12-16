import { parseAst } from "rolldown/parseAst";

import type { Expression } from "./factor.ts";

type Primitive = string | number | boolean | null;
type Value = Primitive | { array: Value[] } | { object: [string, Value][] };
type Scope = Map<string, Primitive>;

interface Factory {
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

/**
 * Interpret a whitelisted data expression. Only literals, parameters, plain objects,
 * dense arrays, templates and arithmetic on primitives qualify, none of which can
 * throw, read state or reach an object the caller could already hold.
 */
function interpret(node: Expression, scope: Scope): Value | undefined {
  const literal = primitive(node);
  if (literal !== undefined) {
    return literal;
  }
  switch (node.type) {
    case "Identifier":
      return scope.has(node.name) ? scope.get(node.name) : undefined;
    case "UnaryExpression": {
      const value = node.operator === "-" ? interpret(node.argument, scope) : undefined;
      return value === undefined || isComposite(value) ? undefined : -Number(value);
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
        const value = interpret(property.value, scope);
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
        const value = item && item.type !== "SpreadElement" ? interpret(item, scope) : undefined;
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
        const value = interpret(expression, scope);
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
      const left = interpret(node.left, scope);
      const right = interpret(node.right, scope);
      if (left === undefined || right === undefined || isComposite(left) || isComposite(right)) {
        return undefined;
      }
      return operation(left, right);
    }
    default:
      return undefined;
  }
}

function isComposite(value: Value): value is { array: Value[] } | { object: [string, Value][] } {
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

function factories(statements: ReturnType<typeof parseAst>["body"]) {
  const found = new Map<string, Factory>();
  for (const statement of statements) {
    const variable = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
    if (variable?.type !== "VariableDeclaration" || variable.kind !== "const") {
      continue;
    }
    for (const { id, init } of variable.declarations) {
      if (
        id.type !== "Identifier" ||
        init?.type !== "ArrowFunctionExpression" ||
        !init.expression ||
        init.async ||
        init.body.type === "BlockStatement" ||
        !init.params.every((param) => param.type === "Identifier")
      ) {
        continue;
      }
      const params = init.params.map((param) => (param as { name: string }).name);
      if (new Set(params).size === params.length) {
        found.set(id.name, { end: statement.end, params, body: init.body as Expression });
      }
    }
  }
  return found;
}

/** Replace calls to local constant arrow data factories with the literal each returns. */
export function evaluate(
  code: string,
  parsed?: ReturnType<typeof parseAst>["body"],
): { code: string; records: number } | undefined {
  const statements = parsed ?? parseAst(code).body;
  const known = factories(statements);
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
    // A call before the declaration throws in the original, so it stays.
    if (!factory || call.optional || call.start < factory.end || call.arguments.length !== factory.params.length) {
      return false;
    }
    const scope: Scope = new Map();
    for (const [index, argument] of call.arguments.entries()) {
      const value = argument.type === "SpreadElement" ? undefined : primitive(argument);
      if (value === undefined) {
        return false;
      }
      scope.set(factory.params[index], value);
    }
    const value = interpret(factory.body, scope);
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
