import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import type { Plugin } from "rolldown";
import { parseAst } from "rolldown/parseAst";

import type { Expression } from "./factor.ts";

type Statements = ReturnType<typeof parseAst>["body"];
type AnyNode = { type: string; start: number; end: number; [key: string]: unknown };

type Known =
  | { kind: "undef" }
  | { kind: "prim"; value: string | number | boolean | null }
  | { kind: "emptyObj"; frozen: boolean }
  | { kind: "obj"; props: Map<string, Known> }
  | { kind: "arr"; items: Known[] }
  | { kind: "objProto" }
  | { kind: "unknown" };

const UNDEF: Known = { kind: "undef" };
const UNKNOWN: Known = { kind: "unknown" };
const OBJ_PROTO: Known = { kind: "objProto" };
const INTERNAL = "\0optimizer-specialize";

interface HelperFn {
  params: AnyNode[];
  body: AnyNode;
}

function truthiness(value: Known): boolean | undefined {
  switch (value.kind) {
    case "undef":
      return false;
    case "prim":
      return Boolean(value.value);
    case "emptyObj":
    case "obj":
    case "arr":
    case "objProto":
      return true;
    default:
      return undefined;
  }
}

function strictEqual(left: Known, right: Known): boolean | undefined {
  if (left.kind === "unknown" || right.kind === "unknown") {
    return undefined;
  }
  if (left.kind === "undef" && right.kind === "undef") {
    return true;
  }
  if (left.kind === "objProto" && right.kind === "objProto") {
    return true;
  }
  if (left.kind === "prim" && right.kind === "prim") {
    return left.value === right.value;
  }
  if (left.kind !== right.kind) {
    return false;
  }
  return undefined;
}

function typeofKnown(value: Known): string | undefined {
  switch (value.kind) {
    case "undef":
      return "undefined";
    case "prim":
      return typeof value.value;
    case "emptyObj":
    case "obj":
    case "arr":
    case "objProto":
      return "object";
    default:
      return undefined;
  }
}

function isObjectProtoProp(name: string): boolean {
  return name === "__proto__" || name in Object.prototype;
}

function bindPattern(
  pattern: AnyNode,
  value: Known,
  env: Map<string, Known>,
  helpers: Map<string, HelperFn>,
  depth: number,
): boolean {
  switch (pattern.type) {
    case "Identifier":
      env.set(pattern.name as string, value);
      return true;
    case "AssignmentPattern": {
      const resolved = value.kind === "undef" ? evalExpr(pattern.right as AnyNode, env, helpers, depth) : value;
      return bindPattern(pattern.left as AnyNode, resolved, env, helpers, depth);
    }
    case "ArrayPattern": {
      if (value.kind !== "arr") {
        return false;
      }
      const elements = pattern.elements as (AnyNode | null)[];
      for (let i = 0; i < elements.length; i++) {
        const el = elements[i];
        if (!el) {
          continue;
        }
        if (el.type === "RestElement") {
          if (!bindPattern(el.argument as AnyNode, { kind: "arr", items: value.items.slice(i) }, env, helpers, depth)) {
            return false;
          }
          break;
        }
        const item = i < value.items.length ? value.items[i] : UNDEF;
        if (!bindPattern(el, item, env, helpers, depth)) {
          return false;
        }
      }
      return true;
    }
    case "ObjectPattern": {
      if (value.kind !== "emptyObj" && value.kind !== "obj") {
        return false;
      }
      for (const prop of pattern.properties as AnyNode[]) {
        if (prop.type === "RestElement" || prop.computed) {
          return false;
        }
        const key = prop.key as AnyNode;
        const name =
          key.type === "Identifier" ? (key.name as string) : key.type === "Literal" ? String(key.value) : null;
        if (name === null) {
          return false;
        }
        const member =
          value.kind === "emptyObj"
            ? isObjectProtoProp(name)
              ? UNKNOWN
              : UNDEF
            : value.props.has(name)
              ? value.props.get(name)!
              : isObjectProtoProp(name)
                ? UNKNOWN
                : UNDEF;
        if (member.kind === "unknown") {
          return false;
        }
        if (!bindPattern(prop.value as AnyNode, member, env, helpers, depth)) {
          return false;
        }
      }
      return true;
    }
    default:
      return false;
  }
}

function evalExpr(node: AnyNode, env: Map<string, Known>, helpers: Map<string, HelperFn>, depth: number): Known {
  switch (node.type) {
    case "Literal": {
      const value = node.value;
      if (typeof value === "string" || typeof value === "number" || typeof value === "boolean" || value === null) {
        return { kind: "prim", value };
      }
      return UNKNOWN;
    }
    case "Identifier": {
      const name = node.name as string;
      if (name === "undefined") {
        return UNDEF;
      }
      return env.get(name) ?? UNKNOWN;
    }
    case "TemplateLiteral": {
      const quasis = node.quasis as { value: { cooked?: string } }[];
      let text = quasis[0].value.cooked ?? "";
      for (const [index, expr] of (node.expressions as AnyNode[]).entries()) {
        const value = evalExpr(expr, env, helpers, depth);
        if (value.kind !== "prim") {
          return UNKNOWN;
        }
        text += String(value.value) + (quasis[index + 1].value.cooked ?? "");
      }
      return { kind: "prim", value: text };
    }
    case "UnaryExpression": {
      const arg = evalExpr(node.argument as AnyNode, env, helpers, depth);
      if (node.operator === "void") {
        return arg.kind === "unknown" ? UNKNOWN : UNDEF;
      }
      if (node.operator === "!") {
        const truth = truthiness(arg);
        return truth === undefined ? UNKNOWN : { kind: "prim", value: !truth };
      }
      if (node.operator === "typeof") {
        const type = typeofKnown(arg);
        return type === undefined ? UNKNOWN : { kind: "prim", value: type };
      }
      if (node.operator === "-" && arg.kind === "prim" && typeof arg.value === "number") {
        return { kind: "prim", value: -arg.value };
      }
      return UNKNOWN;
    }
    case "BinaryExpression": {
      const left = evalExpr(node.left as AnyNode, env, helpers, depth);
      const right = evalExpr(node.right as AnyNode, env, helpers, depth);
      if (node.operator === "===" || node.operator === "!==") {
        const eq = strictEqual(left, right);
        if (eq === undefined) {
          return UNKNOWN;
        }
        return { kind: "prim", value: node.operator === "===" ? eq : !eq };
      }
      if (node.operator === "==" || node.operator === "!=") {
        if (
          (left.kind === "undef" && (right.kind === "undef" || (right.kind === "prim" && right.value === null))) ||
          (right.kind === "undef" && left.kind === "prim" && left.value === null)
        ) {
          return { kind: "prim", value: node.operator === "==" };
        }
        const eq = strictEqual(left, right);
        if (eq === true) {
          return { kind: "prim", value: node.operator === "==" };
        }
      }
      return UNKNOWN;
    }
    case "LogicalExpression": {
      const left = evalExpr(node.left as AnyNode, env, helpers, depth);
      if (node.operator === "??") {
        if (left.kind === "undef" || (left.kind === "prim" && left.value === null)) {
          return evalExpr(node.right as AnyNode, env, helpers, depth);
        }
        return left.kind === "unknown" ? UNKNOWN : left;
      }
      const truth = truthiness(left);
      if (truth === undefined) {
        return UNKNOWN;
      }
      if (node.operator === "&&") {
        return truth ? evalExpr(node.right as AnyNode, env, helpers, depth) : left;
      }
      if (node.operator === "||") {
        return truth ? left : evalExpr(node.right as AnyNode, env, helpers, depth);
      }
      return UNKNOWN;
    }
    case "ConditionalExpression": {
      const test = truthiness(evalExpr(node.test as AnyNode, env, helpers, depth));
      if (test === undefined) {
        return UNKNOWN;
      }
      return evalExpr((test ? node.consequent : node.alternate) as AnyNode, env, helpers, depth);
    }
    case "ChainExpression":
      return evalExpr(node.expression as AnyNode, env, helpers, depth);
    case "MemberExpression": {
      if (node.computed) {
        return UNKNOWN;
      }
      const prop = node.property as AnyNode;
      if (prop.type !== "Identifier") {
        return UNKNOWN;
      }
      const propName = prop.name as string;
      const objNode = node.object as AnyNode;
      if (
        objNode.type === "Identifier" &&
        objNode.name === "Object" &&
        !env.has("Object") &&
        propName === "prototype"
      ) {
        return OBJ_PROTO;
      }
      const obj = evalExpr(objNode, env, helpers, depth);
      if (obj.kind === "undef") {
        return node.optional ? UNDEF : UNKNOWN;
      }
      if (obj.kind === "emptyObj") {
        return isObjectProtoProp(propName) ? UNKNOWN : UNDEF;
      }
      if (obj.kind === "obj") {
        if (obj.props.has(propName)) {
          return obj.props.get(propName)!;
        }
        return isObjectProtoProp(propName) ? UNKNOWN : UNDEF;
      }
      if (obj.kind === "arr" && propName === "length") {
        return { kind: "prim", value: obj.items.length };
      }
      return UNKNOWN;
    }
    case "ObjectExpression": {
      const props = new Map<string, Known>();
      for (const prop of node.properties as AnyNode[]) {
        if (prop.type === "SpreadElement") {
          const spread = evalExpr(prop.argument as AnyNode, env, helpers, depth);
          if (spread.kind === "emptyObj") {
            continue;
          }
          if (spread.kind === "obj") {
            for (const [k, v] of spread.props) {
              props.set(k, v);
            }
            continue;
          }
          return UNKNOWN;
        }
        if (prop.type !== "Property" || prop.computed || prop.kind !== "init" || prop.method) {
          return UNKNOWN;
        }
        const key = prop.key as AnyNode;
        const name =
          key.type === "Identifier" ? (key.name as string) : key.type === "Literal" ? String(key.value) : null;
        if (name === null || name === "__proto__") {
          return UNKNOWN;
        }
        const value = evalExpr(prop.value as AnyNode, env, helpers, depth);
        if (value.kind === "unknown") {
          return UNKNOWN;
        }
        props.set(name, value);
      }
      return props.size === 0 ? { kind: "emptyObj", frozen: false } : { kind: "obj", props };
    }
    case "ArrayExpression": {
      const items: Known[] = [];
      for (const el of node.elements as (AnyNode | null)[]) {
        if (!el || el.type === "SpreadElement") {
          return UNKNOWN;
        }
        const value = evalExpr(el, env, helpers, depth);
        if (value.kind === "unknown") {
          return UNKNOWN;
        }
        items.push(value);
      }
      return { kind: "arr", items };
    }
    case "CallExpression": {
      if (node.optional) {
        return UNKNOWN;
      }
      const args = node.arguments as AnyNode[];
      if (args.some((arg) => arg.type === "SpreadElement")) {
        return UNKNOWN;
      }
      const callee = node.callee as AnyNode;
      if (callee.type === "Identifier") {
        const helperName = callee.name as string;
        const helper = !env.has(helperName) ? helpers.get(helperName) : undefined;
        if (helper && depth < 5) {
          const evalArgs = args.map((arg) => evalExpr(arg, env, helpers, depth));
          if (evalArgs.some((arg) => arg.kind === "unknown")) {
            return UNKNOWN;
          }
          const result = evalHelper(helper, evalArgs, helpers, depth + 1);
          return result?.ok ? result.value : UNKNOWN;
        }
        return UNKNOWN;
      }
      if (callee.type === "MemberExpression" && !callee.computed && !callee.optional) {
        const objNode = callee.object as AnyNode;
        const prop = callee.property as AnyNode;
        if (prop.type !== "Identifier") {
          return UNKNOWN;
        }
        const method = prop.name as string;
        if (objNode.type === "Identifier" && objNode.name === "Object" && !env.has("Object")) {
          if (method === "freeze" && args.length === 1) {
            const target = evalExpr(args[0], env, helpers, depth);
            return target.kind === "emptyObj" ? { kind: "emptyObj", frozen: true } : target;
          }
          if (method === "keys" && args.length === 1) {
            const target = evalExpr(args[0], env, helpers, depth);
            if (target.kind === "emptyObj") {
              return { kind: "arr", items: [] };
            }
            if (target.kind === "obj") {
              return { kind: "arr", items: [...target.props.keys()].map((k) => ({ kind: "prim", value: k })) };
            }
          }
          if (method === "entries" && args.length === 1) {
            const target = evalExpr(args[0], env, helpers, depth);
            if (target.kind === "emptyObj") {
              return { kind: "arr", items: [] };
            }
            if (target.kind === "obj") {
              return {
                kind: "arr",
                items: [...target.props.entries()].map(([k, v]) => ({
                  kind: "arr",
                  items: [{ kind: "prim", value: k }, v],
                })),
              };
            }
          }
          if (method === "getPrototypeOf" && args.length === 1) {
            const target = evalExpr(args[0], env, helpers, depth);
            if (target.kind === "emptyObj" || target.kind === "obj") {
              return OBJ_PROTO;
            }
          }
        }
        if (
          objNode.type === "Identifier" &&
          objNode.name === "Array" &&
          !env.has("Array") &&
          method === "isArray" &&
          args.length === 1
        ) {
          const target = evalExpr(args[0], env, helpers, depth);
          if (target.kind !== "unknown") {
            return { kind: "prim", value: target.kind === "arr" };
          }
        }
        if (
          objNode.type === "Identifier" &&
          objNode.name === "Number" &&
          !env.has("Number") &&
          method === "isNaN" &&
          args.length === 1
        ) {
          const target = evalExpr(args[0], env, helpers, depth);
          if (target.kind !== "unknown") {
            return {
              kind: "prim",
              value: target.kind === "prim" && typeof target.value === "number" && Number.isNaN(target.value),
            };
          }
        }
        const receiver = evalExpr(objNode, env, helpers, depth);
        if (receiver.kind === "prim" && typeof receiver.value === "string") {
          if (method === "toLowerCase" && args.length === 0) {
            return { kind: "prim", value: receiver.value.toLowerCase() };
          }
          if (method === "split" && args.length === 1) {
            const sep = evalExpr(args[0], env, helpers, depth);
            if (sep.kind === "prim" && typeof sep.value === "string") {
              return { kind: "arr", items: receiver.value.split(sep.value).map((s) => ({ kind: "prim", value: s })) };
            }
          }
        }
        if (receiver.kind === "arr" && receiver.items.length === 0) {
          const first = args[0];
          const callable = first && (first.type === "ArrowFunctionExpression" || first.type === "FunctionExpression");
          const restPure = args.slice(1).every((arg) => evalExpr(arg, env, helpers, depth).kind !== "unknown");
          if (callable && restPure) {
            if (method === "some") {
              return { kind: "prim", value: false };
            }
            if (method === "find") {
              return UNDEF;
            }
          }
        }
      }
      return UNKNOWN;
    }
    default:
      return UNKNOWN;
  }
}

function evalHelper(
  helper: HelperFn,
  args: Known[],
  helpers: Map<string, HelperFn>,
  depth: number,
): { ok: true; value: Known } | undefined {
  const env = new Map<string, Known>();
  for (let i = 0; i < helper.params.length; i++) {
    const param = helper.params[i];
    if (param.type === "RestElement") {
      if (!bindPattern(param.argument as AnyNode, { kind: "arr", items: args.slice(i) }, env, helpers, depth)) {
        return undefined;
      }
      break;
    }
    const arg = i < args.length ? args[i] : UNDEF;
    if (!bindPattern(param, arg, env, helpers, depth)) {
      return undefined;
    }
  }
  if (helper.body.type !== "BlockStatement") {
    const value = evalExpr(helper.body, env, helpers, depth);
    return value.kind === "unknown" ? undefined : { ok: true, value };
  }
  const result = evalBlock(helper.body.body as AnyNode[], env, helpers, depth);
  if (!result) {
    return undefined;
  }
  return { ok: true, value: result.returned ? result.value : UNDEF };
}

function evalBlock(
  statements: AnyNode[],
  env: Map<string, Known>,
  helpers: Map<string, HelperFn>,
  depth: number,
): { returned: boolean; value: Known } | undefined {
  for (const stmt of statements) {
    switch (stmt.type) {
      case "VariableDeclaration": {
        for (const decl of stmt.declarations as AnyNode[]) {
          const val = decl.init ? evalExpr(decl.init as AnyNode, env, helpers, depth) : UNDEF;
          if (val.kind === "unknown" || !bindPattern(decl.id as AnyNode, val, env, helpers, depth)) {
            return undefined;
          }
        }
        break;
      }
      case "IfStatement": {
        const test = truthiness(evalExpr(stmt.test as AnyNode, env, helpers, depth));
        if (test === undefined) {
          return undefined;
        }
        const branch = (test ? stmt.consequent : stmt.alternate) as AnyNode | null;
        if (!branch) {
          break;
        }
        const res = evalBlock(
          branch.type === "BlockStatement" ? (branch.body as AnyNode[]) : [branch],
          env,
          helpers,
          depth,
        );
        if (!res || res.returned) {
          return res;
        }
        break;
      }
      case "ForOfStatement": {
        const iter = evalExpr(stmt.right as AnyNode, env, helpers, depth);
        const left = stmt.left as AnyNode;
        if (iter.kind !== "arr" || iter.items.length > 16 || left.type !== "VariableDeclaration") {
          return undefined;
        }
        const decl = (left.declarations as AnyNode[])[0];
        const body = stmt.body as AnyNode;
        const bodyStmts = body.type === "BlockStatement" ? (body.body as AnyNode[]) : [body];
        for (const item of iter.items) {
          const loopEnv = new Map(env);
          if (!bindPattern(decl.id as AnyNode, item, loopEnv, helpers, depth)) {
            return undefined;
          }
          const res = evalBlock(bodyStmts, loopEnv, helpers, depth);
          if (!res || res.returned) {
            return res;
          }
        }
        break;
      }
      case "ExpressionStatement": {
        const expr = stmt.expression as AnyNode;
        if (expr.type === "CallExpression" && !expr.optional && (expr.callee as AnyNode).type === "Identifier") {
          const args = expr.arguments as AnyNode[];
          const helperName = (expr.callee as AnyNode).name as string;
          const helper = !env.has(helperName) ? helpers.get(helperName) : undefined;
          if (helper && depth < 5 && !args.some((arg) => arg.type === "SpreadElement")) {
            const evalArgs = args.map((arg) => evalExpr(arg, env, helpers, depth));
            if (
              !evalArgs.some((arg) => arg.kind === "unknown") &&
              evalHelper(helper, evalArgs, helpers, depth + 1)?.ok
            ) {
              break;
            }
          }
        }
        return undefined;
      }
      case "TryStatement": {
        if (stmt.finalizer) {
          return undefined;
        }
        const block = stmt.block as AnyNode;
        const res = evalBlock(block.body as AnyNode[], env, helpers, depth);
        if (!res || res.returned) {
          return res;
        }
        break;
      }
      case "ReturnStatement": {
        const val = stmt.argument ? evalExpr(stmt.argument as AnyNode, env, helpers, depth) : UNDEF;
        return { returned: true, value: val };
      }
      case "EmptyStatement":
        break;
      default:
        return undefined;
    }
  }
  return { returned: false, value: UNDEF };
}

function serializePrimitive(value: string | number | boolean | null): string | undefined {
  if (typeof value === "number" && (!Number.isFinite(value) || Object.is(value, -0))) {
    return undefined;
  }
  return JSON.stringify(value);
}

function collectPatternBindingNames(pattern: AnyNode, target: Set<string>): void {
  switch (pattern.type) {
    case "Identifier":
      target.add(pattern.name as string);
      break;
    case "AssignmentPattern":
      collectPatternBindingNames(pattern.left as AnyNode, target);
      break;
    case "RestElement":
      collectPatternBindingNames(pattern.argument as AnyNode, target);
      break;
    case "ArrayPattern":
      for (const el of pattern.elements as (AnyNode | null)[]) {
        if (el) {
          collectPatternBindingNames(el, target);
        }
      }
      break;
    case "ObjectPattern":
      for (const prop of pattern.properties as AnyNode[]) {
        if (prop.type === "RestElement") {
          collectPatternBindingNames(prop.argument as AnyNode, target);
        } else {
          collectPatternBindingNames(prop.value as AnyNode, target);
        }
      }
      break;
    default:
      break;
  }
}

function collectBlockBindingNames(statements: AnyNode[], target: Set<string>): void {
  for (const stmt of statements) {
    if (stmt.type === "VariableDeclaration") {
      for (const decl of stmt.declarations as AnyNode[]) {
        collectPatternBindingNames(decl.id as AnyNode, target);
      }
    } else if ((stmt.type === "FunctionDeclaration" || stmt.type === "ClassDeclaration") && stmt.id) {
      target.add((stmt.id as AnyNode).name as string);
    }
  }
}

function rewriteReturnExpr(
  node: AnyNode,
  code: string,
  env: Map<string, Known>,
  freshNames: Set<string>,
  helpers: Map<string, HelperFn>,
): { text: string; simplified: boolean; usedFresh: Set<string> } | undefined {
  let simplified = false;
  let failed = false;
  const usedFresh = new Set<string>();
  const edits: { start: number; end: number; replacement: string }[] = [];

  function walk(current: AnyNode, shadowed: Set<string>, parent?: AnyNode, parentKey?: string): void {
    if (failed) {
      return;
    }
    if (shadowed.size === 0 && current.type === "ConditionalExpression") {
      const test = truthiness(evalExpr(current.test as AnyNode, env, helpers, 0));
      if (test !== undefined) {
        const branch = (test ? current.consequent : current.alternate) as AnyNode;
        const inner = rewriteReturnExpr(branch, code, env, freshNames, helpers);
        if (!inner) {
          failed = true;
          return;
        }
        for (const name of inner.usedFresh) {
          usedFresh.add(name);
        }
        edits.push({ start: current.start, end: current.end, replacement: `(${inner.text})` });
        simplified = true;
        return;
      }
    }
    if (current.type === "Identifier") {
      if (
        (parent?.type === "MemberExpression" && parentKey === "property" && !parent.computed) ||
        (parent?.type === "Property" && parentKey === "key" && !parent.computed && !parent.shorthand) ||
        ((parent?.type === "MethodDefinition" || parent?.type === "PropertyDefinition") &&
          parentKey === "key" &&
          !parent.computed) ||
        (parent?.type === "VariableDeclarator" && parentKey === "id") ||
        ((parent?.type === "FunctionDeclaration" ||
          parent?.type === "FunctionExpression" ||
          parent?.type === "ClassDeclaration" ||
          parent?.type === "ClassExpression") &&
          parentKey === "id")
      ) {
        return;
      }
      const name = current.name as string;
      if (shadowed.has(name)) {
        return;
      }
      if (freshNames.has(name)) {
        usedFresh.add(name);
        return;
      }
      if (!env.has(name)) {
        return;
      }
      const known = env.get(name)!;
      if (known.kind === "undef") {
        const replacement = parent?.type === "Property" && parent.shorthand ? `${name}: void 0` : "void 0";
        const start = parent?.type === "Property" && parent.shorthand ? parent.start : current.start;
        const end = parent?.type === "Property" && parent.shorthand ? parent.end : current.end;
        edits.push({ start, end, replacement });
        simplified = true;
        return;
      }
      if (known.kind === "prim") {
        const lit = serializePrimitive(known.value);
        if (lit !== undefined) {
          const replacement = parent?.type === "Property" && parent.shorthand ? `${name}: ${lit}` : lit;
          const start = parent?.type === "Property" && parent.shorthand ? parent.start : current.start;
          const end = parent?.type === "Property" && parent.shorthand ? parent.end : current.end;
          edits.push({ start, end, replacement });
          simplified = true;
          return;
        }
      }
      failed = true;
      return;
    }

    let nextShadowed = shadowed;
    if (
      current.type === "FunctionExpression" ||
      current.type === "ArrowFunctionExpression" ||
      current.type === "FunctionDeclaration"
    ) {
      nextShadowed = new Set(shadowed);
      if (current.id && typeof (current.id as AnyNode).name === "string") {
        nextShadowed.add((current.id as AnyNode).name as string);
      }
      for (const param of current.params as AnyNode[]) {
        collectPatternBindingNames(param, nextShadowed);
      }
    } else if (current.type === "BlockStatement") {
      nextShadowed = new Set(shadowed);
      collectBlockBindingNames(current.body as AnyNode[], nextShadowed);
    } else if (current.type === "CatchClause" && current.param) {
      nextShadowed = new Set(shadowed);
      collectPatternBindingNames(current.param as AnyNode, nextShadowed);
    } else if (
      (current.type === "ForStatement" || current.type === "ForInStatement" || current.type === "ForOfStatement") &&
      ((current.init as AnyNode | undefined)?.type === "VariableDeclaration" ||
        (current.left as AnyNode | undefined)?.type === "VariableDeclaration")
    ) {
      nextShadowed = new Set(shadowed);
      const declNode = (current.init ?? current.left) as AnyNode;
      for (const decl of declNode.declarations as AnyNode[]) {
        collectPatternBindingNames(decl.id as AnyNode, nextShadowed);
      }
    }

    for (const [key, value] of Object.entries(current)) {
      if (key === "type" || key === "start" || key === "end") {
        continue;
      }
      if (current.type === "Property" && key === "key" && current.shorthand) {
        continue;
      }
      if (
        (current.type === "VariableDeclarator" && key === "id") ||
        ((current.type === "FunctionDeclaration" ||
          current.type === "FunctionExpression" ||
          current.type === "ArrowFunctionExpression") &&
          key === "params") ||
        (current.type === "CatchClause" && key === "param")
      ) {
        continue;
      }
      for (const item of Array.isArray(value) ? value : [value]) {
        if (item && typeof item === "object" && typeof (item as AnyNode).type === "string") {
          walk(item as AnyNode, nextShadowed, current, key);
        }
      }
    }
  }

  walk(node, new Set());
  if (failed) {
    return undefined;
  }
  edits.sort((a, b) => a.start - b.start);
  let text = "";
  let offset = node.start;
  for (const { start, end, replacement } of edits) {
    if (start < offset) {
      continue;
    }
    text += code.slice(offset, start) + replacement;
    offset = end;
  }
  text += code.slice(offset, node.end);
  return { text, simplified, usedFresh };
}

function deriveZeroArgHelper(
  name: string,
  fn: HelperFn,
  code: string,
  helpers: Map<string, HelperFn>,
): string | undefined {
  if (fn.body.type !== "BlockStatement") {
    return undefined;
  }
  const env = new Map<string, Known>();
  if (fn.params.length === 1 && fn.params[0].type === "RestElement") {
    if (!bindPattern(fn.params[0].argument as AnyNode, { kind: "arr", items: [] }, env, helpers, 0)) {
      return undefined;
    }
  } else {
    for (const param of fn.params) {
      if (!bindPattern(param, UNDEF, env, helpers, 0)) {
        return undefined;
      }
    }
  }

  const freshDecls = new Map<string, string>();
  let eliminated = false;
  const stmts = fn.body.body as AnyNode[];
  let returnStmt: AnyNode | undefined;

  for (const stmt of stmts) {
    if (stmt.type === "VariableDeclaration") {
      for (const decl of stmt.declarations as AnyNode[]) {
        const init = decl.init as AnyNode | null;
        const val = init ? evalExpr(init, env, helpers, 0) : UNDEF;
        if (val.kind === "unknown") {
          return undefined;
        }
        if (init?.type === "CallExpression") {
          eliminated = true;
        }
        const beforeKeys = new Set(env.keys());
        if (!bindPattern(decl.id as AnyNode, val, env, helpers, 0)) {
          return undefined;
        }
        for (const [k, v] of env) {
          if (beforeKeys.has(k)) {
            continue;
          }
          if (v.kind === "emptyObj") {
            freshDecls.set(k, v.frozen ? "Object.freeze({})" : "{}");
          } else if (v.kind === "arr" && v.items.length === 0) {
            freshDecls.set(k, "[]");
          }
        }
      }
      continue;
    }
    if (stmt.type === "IfStatement") {
      const test = truthiness(evalExpr(stmt.test as AnyNode, env, helpers, 0));
      if (test === undefined) {
        return undefined;
      }
      const branch = (test ? stmt.consequent : stmt.alternate) as AnyNode | null;
      eliminated = true;
      if (branch) {
        const res = evalBlock(
          branch.type === "BlockStatement" ? (branch.body as AnyNode[]) : [branch],
          env,
          helpers,
          0,
        );
        if (!res || res.returned) {
          return undefined;
        }
      }
      continue;
    }
    if (stmt.type === "ForOfStatement") {
      const res = evalBlock([stmt], env, helpers, 0);
      if (!res || res.returned) {
        return undefined;
      }
      eliminated = true;
      continue;
    }
    if (stmt.type === "ExpressionStatement") {
      const res = evalBlock([stmt], env, helpers, 0);
      if (!res) {
        return undefined;
      }
      eliminated = true;
      continue;
    }
    if (stmt.type === "ReturnStatement" && stmt.argument) {
      returnStmt = stmt;
      break;
    }
    return undefined;
  }

  if (!returnStmt) {
    return undefined;
  }
  const freshNames = new Set(freshDecls.keys());
  const rewritten = rewriteReturnExpr(returnStmt.argument as AnyNode, code, env, freshNames, helpers);
  if (!rewritten || (!eliminated && !rewritten.simplified)) {
    return undefined;
  }
  const prelude = [...freshDecls.entries()]
    .filter(([k]) => rewritten.usedFresh.has(k))
    .map(([k, expr]) => `const ${k} = ${expr};`)
    .join(" ");
  return `export function __specialize_${name}(){${prelude ? `${prelude} ` : ""}return ${rewritten.text};}`;
}

/** Only visit top-level expressions with no intervening scope that could shadow the import. */
export function specializeCalls(
  code: string,
  packageName = "@codenhub/validation",
  names: ReadonlyMap<string, string> = new Map([
    ["string", "__emptyString"],
    ["number", "__emptyNumber"],
  ]),
) {
  if (!code.includes(packageName) || code.includes("\\u")) {
    return;
  }
  let body: Statements;
  try {
    body = parseAst(code).body;
  } catch {
    return;
  }
  const imports = new Map<string, string>();
  for (const statement of body) {
    if (statement.type !== "ImportDeclaration" || statement.source.value !== packageName) {
      continue;
    }
    for (const specifier of statement.specifiers) {
      if (
        specifier.type === "ImportSpecifier" &&
        specifier.imported.type === "Identifier" &&
        names.has(specifier.imported.name)
      ) {
        imports.set(specifier.local.name, specifier.imported.name);
      }
    }
  }
  const bindings = new Map<string, string>();
  const edits: { start: number; end: number; replacement: string; factory: string }[] = [];
  function visit(node: Expression) {
    if (node.type === "CallExpression") {
      if (!node.optional && node.arguments.length === 0 && node.callee.type === "Identifier") {
        const factory = imports.get(node.callee.name);
        if (factory) {
          let replacement = bindings.get(factory) ?? names.get(factory)!;
          while (code.includes(replacement)) {
            replacement += "_";
          }
          bindings.set(factory, replacement);
          edits.push({ start: node.callee.start, end: node.callee.end, replacement, factory });
        }
      }
      for (const arg of node.arguments) {
        if (arg.type !== "SpreadElement") {
          visit(arg);
        }
      }
    } else if (node.type === "ObjectExpression") {
      for (const property of node.properties) {
        if (property.type === "Property" && property.kind === "init" && !property.method) {
          visit(property.value);
        }
      }
    } else if (node.type === "ArrayExpression") {
      for (const item of node.elements) {
        if (item && item.type !== "SpreadElement") {
          visit(item);
        }
      }
    }
  }
  for (const statement of body) {
    const declaration = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
    if (declaration?.type === "VariableDeclaration") {
      for (const { init } of declaration.declarations) {
        if (init) {
          visit(init);
        }
      }
    } else if (declaration?.type === "ExportDefaultDeclaration" && declaration.declaration.type === "CallExpression") {
      visit(declaration.declaration);
    }
  }
  if (!edits.length) {
    return;
  }
  const bindingsList = [...bindings].map(([factory, local]) => names.get(factory) + " as " + local);
  let text = "";
  let offset = 0;
  for (const { start, end, replacement } of edits) {
    text += code.slice(offset, start) + replacement;
    offset = end;
  }
  return {
    code: text + code.slice(offset) + "\nimport {" + bindingsList.join() + "} from " + JSON.stringify(INTERNAL) + ";",
    calls: edits.map((edit) => edit.factory),
  };
}

function inspectEntry(code: string) {
  const body = parseAst(code).body;
  const exposed: string[] = [];
  const helpers = new Map<string, HelperFn>();
  for (const statement of body) {
    if (statement.type === "ExportNamedDeclaration" && !statement.source && !statement.declaration) {
      for (const { local, exported } of statement.specifiers) {
        if (exported.type !== "Identifier" || local.type !== "Identifier" || local.name !== exported.name) {
          return;
        }
        exposed.push(exported.name);
      }
      continue;
    }
    if (statement.type.startsWith("Export") || statement.type === "ImportDeclaration") {
      return;
    }
    if (statement.type === "FunctionDeclaration" && statement.id && !statement.async && !statement.generator) {
      helpers.set(statement.id.name, {
        params: statement.params as unknown as AnyNode[],
        body: statement.body as unknown as AnyNode,
      });
    } else if (statement.type === "VariableDeclaration" && statement.kind === "const") {
      for (const decl of statement.declarations) {
        if (decl.id.type === "Identifier" && decl.init) {
          const init = decl.init as unknown as AnyNode;
          if (
            (init.type === "ArrowFunctionExpression" || init.type === "FunctionExpression") &&
            !init.async &&
            !init.generator
          ) {
            helpers.set(decl.id.name, {
              params: init.params as AnyNode[],
              body: init.body as AnyNode,
            });
          }
        }
      }
    }
  }
  return exposed.length ? { exposed, helpers } : undefined;
}

/** Hide derived zero-arg helpers behind a facade so namespace imports keep exactly their original keys. */
export async function planSpecialization(file: string, packageName = "@codenhub/validation", sideEffectFree = false) {
  const code = (await readFile(file, "utf8")).replaceAll("\r\n", "\n");
  if (code.includes("import.meta")) {
    return;
  }
  const entry = inspectEntry(code);
  if (!entry) {
    return;
  }
  const specialized = new Map<string, string>();
  const helperDefs: string[] = [];
  for (const name of entry.exposed) {
    const fn = entry.helpers.get(name);
    if (!fn) {
      continue;
    }
    const helperName = `__specialize_${name}`;
    if (code.includes(helperName)) {
      continue;
    }
    const derived = deriveZeroArgHelper(name, fn, code, entry.helpers);
    if (derived) {
      specialized.set(name, helperName);
      helperDefs.push(derived);
    }
  }
  if (!specialized.size) {
    return;
  }
  const helperCode = "\n" + helperDefs.join("\n");
  const calls: string[] = [];
  const plugin: Plugin = {
    name: "static-specialize",
    resolveId(id) {
      if (id !== INTERNAL) {
        return null;
      }
      return sideEffectFree ? { id: INTERNAL, moduleSideEffects: false } : INTERNAL;
    },
    load(id) {
      if (id === INTERNAL) {
        return code + helperCode;
      }
      return resolve(id) === resolve(file)
        ? "export {" + entry.exposed.join() + "} from " + JSON.stringify(INTERNAL) + ";"
        : null;
    },
    transform(source, id) {
      if (id.startsWith("\0") || !/\.m?js$/u.test(id) || id.replaceAll("\\", "/").includes("/node_modules/")) {
        return null;
      }
      const result = specializeCalls(source, packageName, specialized);
      if (result) {
        for (const call of result.calls) {
          calls.push(call);
        }
        return result.code;
      }
      return null;
    },
  };
  return { plugin, calls };
}
