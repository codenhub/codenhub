import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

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
  // An argument read from a top-level `const` binding of the same module, forwarded by name.
  | { kind: "ref"; name: string }
  | { kind: "unknown" };

const UNDEF: Known = { kind: "undef" };
const UNKNOWN: Known = { kind: "unknown" };
const OBJ_PROTO: Known = { kind: "objProto" };
const INTERNAL = "\0optimizer-specialize";
const INTERNAL_PREFIX = "\0optimizer-specialize:";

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
  if (left.kind === "unknown" || right.kind === "unknown" || left.kind === "ref" || right.kind === "ref") {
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
      // A forwarded binding may hold undefined at run time, which would select the default.
      if (value.kind === "ref") {
        return false;
      }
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
        return left.kind === "unknown" || left.kind === "ref" ? UNKNOWN : left;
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
            if (target.kind === "ref") {
              return UNKNOWN;
            }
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
          if (target.kind !== "unknown" && target.kind !== "ref") {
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
          if (target.kind !== "unknown" && target.kind !== "ref") {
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
    // Substituting a value or a forwarded name into a write target would assign something else.
    const written =
      current.type === "AssignmentExpression"
        ? (current.left as AnyNode)
        : current.type === "UpdateExpression"
          ? (current.argument as AnyNode)
          : (current.type === "ForInStatement" || current.type === "ForOfStatement") &&
              (current.left as AnyNode).type !== "VariableDeclaration"
            ? (current.left as AnyNode)
            : undefined;
    if (written && written.type !== "MemberExpression") {
      const targets = new Set<string>();
      collectPatternBindingNames(written, targets);
      if ([...targets].some((target) => !shadowed.has(target) && (env.has(target) || freshNames.has(target)))) {
        failed = true;
        return;
      }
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
      if (known.kind === "ref") {
        const replacement = parent?.type === "Property" && parent.shorthand ? `${name}: ${known.name}` : known.name;
        const start = parent?.type === "Property" && parent.shorthand ? parent.start : current.start;
        const end = parent?.type === "Property" && parent.shorthand ? parent.end : current.end;
        edits.push({ start, end, replacement });
        if (known.name !== name) {
          simplified = true;
        }
        return;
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

function collectRefs(value: Known, target: Set<string>): void {
  if (value.kind === "ref") {
    target.add(value.name);
  } else if (value.kind === "obj") {
    for (const item of value.props.values()) {
      collectRefs(item, target);
    }
  } else if (value.kind === "arr") {
    for (const item of value.items) {
      collectRefs(item, target);
    }
  }
}

function mentions(node: unknown, names: ReadonlySet<string>): boolean {
  if (!node || typeof node !== "object") {
    return false;
  }
  if (Array.isArray(node)) {
    return node.some((item) => mentions(item, names));
  }
  const current = node as AnyNode;
  if (current.type === "Identifier" && names.has(current.name as string)) {
    return true;
  }
  return Object.entries(current).some(([key, value]) => key !== "type" && mentions(value, names));
}

function deriveZeroArgHelper(
  name: string,
  fn: HelperFn,
  code: string,
  helpers: Map<string, HelperFn>,
  consts: ReadonlySet<string>,
  initialEnv?: Map<string, Known>,
  depth = 0,
): string | undefined {
  if (fn.body.type !== "BlockStatement") {
    return undefined;
  }
  const env = initialEnv ? new Map(initialEnv) : new Map<string, Known>();
  if (!initialEnv) {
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
  }

  const stmts = fn.body.body as AnyNode[];
  // Inline `return target(...args)` so the target's body folds with the known arguments.
  if (depth < 3 && stmts.length === 1 && stmts[0].type === "ReturnStatement" && stmts[0].argument) {
    const arg = stmts[0].argument as AnyNode;
    if (arg.type === "CallExpression" && !arg.optional && (arg.callee as AnyNode).type === "Identifier") {
      const targetName = (arg.callee as AnyNode).name as string;
      const target = !env.has(targetName) ? helpers.get(targetName) : undefined;
      const callArgs = arg.arguments as AnyNode[];
      if (target && !callArgs.some((a) => a.type === "SpreadElement")) {
        const evaluated: Known[] = [];
        // The derived helper takes no arguments, and a forwarded name must still mean the same binding inside it.
        const reserved = new Set(["arguments"]);
        let ok = true;
        for (const callArg of callArgs) {
          const val = evalExpr(callArg, env, helpers, 0);
          if (val.kind !== "unknown") {
            evaluated.push(val);
            collectRefs(val, reserved);
          } else if (
            callArg.type === "Identifier" &&
            !env.has(callArg.name as string) &&
            consts.has(callArg.name as string)
          ) {
            evaluated.push({ kind: "ref", name: callArg.name as string });
            reserved.add(callArg.name as string);
          } else {
            ok = false;
            break;
          }
        }
        if (ok && !mentions([target.params, target.body], reserved)) {
          const targetEnv = new Map<string, Known>();
          let bound = true;
          for (let i = 0; i < target.params.length; i++) {
            const param = target.params[i];
            if (param.type === "RestElement") {
              bound = bindPattern(
                param.argument as AnyNode,
                { kind: "arr", items: evaluated.slice(i) },
                targetEnv,
                helpers,
                0,
              );
              break;
            }
            const value = i < evaluated.length ? evaluated[i] : UNDEF;
            if (!bindPattern(param, value, targetEnv, helpers, 0)) {
              bound = false;
              break;
            }
          }
          if (bound) {
            const derived = deriveZeroArgHelper(name, target, code, helpers, consts, targetEnv, depth + 1);
            if (derived) {
              return derived;
            }
          }
        }
      }
    }
  }

  const freshDecls = new Map<string, string>();
  const keptDecls: { name: string; expr: string }[] = [];
  const keptNames = new Set<string>();
  const keptUsedFresh = new Set<string>();
  let keptSimplified = false;
  let eliminated = false;
  let returnStmt: AnyNode | undefined;

  for (const stmt of stmts) {
    if (stmt.type === "VariableDeclaration") {
      for (const decl of stmt.declarations as AnyNode[]) {
        const init = decl.init as AnyNode | null;
        const val = init ? evalExpr(init, env, helpers, 0) : UNDEF;
        if (val.kind === "unknown") {
          if (stmt.kind === "const" && (decl.id as AnyNode).type === "Identifier" && init && eliminated) {
            const localName = (decl.id as AnyNode).name as string;
            const currentFresh = new Set([...freshDecls.keys(), ...keptNames]);
            const rewrittenInit = rewriteReturnExpr(init, code, env, currentFresh, helpers);
            if (rewrittenInit) {
              keptDecls.push({ name: localName, expr: rewrittenInit.text });
              keptNames.add(localName);
              // Opaque, not deleted, so the local still shadows a same-named helper.
              env.set(localName, UNKNOWN);
              for (const used of rewrittenInit.usedFresh) {
                keptUsedFresh.add(used);
                // Unknown code may mutate a fresh object it received, so stop folding reads of it.
                if (freshDecls.has(used)) {
                  env.set(used, UNKNOWN);
                }
              }
              if (rewrittenInit.simplified) {
                keptSimplified = true;
              }
              continue;
            }
          }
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
  const freshNames = new Set([...freshDecls.keys(), ...keptNames]);
  const rewritten = rewriteReturnExpr(returnStmt.argument as AnyNode, code, env, freshNames, helpers);
  if (!rewritten || (!eliminated && !rewritten.simplified && !keptSimplified)) {
    return undefined;
  }
  const usedFresh = new Set([...rewritten.usedFresh, ...keptUsedFresh]);
  const preludeParts = [
    ...[...freshDecls.entries()].filter(([k]) => usedFresh.has(k)).map(([k, expr]) => `const ${k} = ${expr};`),
    ...keptDecls.map(({ name: k, expr }) => `const ${k} = ${expr};`),
  ];
  const prelude = preludeParts.join(" ");
  return `export function __specialize_${name}(){${prelude ? `${prelude} ` : ""}return ${rewritten.text};}`;
}

export type SpecializedTarget = string | { internalId: string; helperName: string };

/** Only visit top-level expressions with no intervening scope that could shadow the import. */
export function specializeCalls(
  code: string,
  packageName = "@codenhub/validation",
  names: ReadonlyMap<string, SpecializedTarget> = new Map([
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
          const target = names.get(factory)!;
          let replacement = bindings.get(factory) ?? (typeof target === "string" ? target : target.helperName);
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
  const byModule = new Map<string, string[]>();
  for (const [factory, local] of bindings) {
    const target = names.get(factory)!;
    const internalId = typeof target === "string" ? INTERNAL : target.internalId;
    const helperName = typeof target === "string" ? target : target.helperName;
    const list = byModule.get(internalId) ?? [];
    list.push(helperName + " as " + local);
    byModule.set(internalId, list);
  }
  const importLines = [...byModule.entries()].map(
    ([internalId, specifiers]) => "\nimport {" + specifiers.join() + "} from " + JSON.stringify(internalId) + ";",
  );
  let text = "";
  let offset = 0;
  for (const { start, end, replacement } of edits) {
    text += code.slice(offset, start) + replacement;
    offset = end;
  }
  return {
    code: text + code.slice(offset) + importLines.join(""),
    calls: edits.map((edit) => edit.factory),
  };
}

interface ModuleInfo {
  file: string;
  code: string;
  helpers: Map<string, HelperFn>;
  consts: Set<string>;
  localExports: Map<string, string>;
  reexports: Map<string, { source: string; imported: string }>;
  starReexports: string[];
  allExportNames: string[];
  hasDefault: boolean;
}

function collectFunctionHelper(decl: AnyNode, helpers: Map<string, HelperFn>): void {
  if (decl.type === "FunctionDeclaration" && decl.id && !decl.async && !decl.generator) {
    helpers.set((decl.id as AnyNode).name as string, {
      params: decl.params as AnyNode[],
      body: decl.body as AnyNode,
    });
  } else if (decl.type === "VariableDeclaration" && decl.kind === "const") {
    for (const item of decl.declarations as AnyNode[]) {
      if ((item.id as AnyNode).type === "Identifier" && item.init) {
        const init = item.init as AnyNode;
        if (
          (init.type === "ArrowFunctionExpression" || init.type === "FunctionExpression") &&
          !init.async &&
          !init.generator
        ) {
          helpers.set((item.id as AnyNode).name as string, {
            params: init.params as AnyNode[],
            body: init.body as AnyNode,
          });
        }
      }
    }
  }
}

async function inspectModule(file: string): Promise<ModuleInfo | undefined> {
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch {
    return undefined;
  }
  const code = raw.replaceAll("\r\n", "\n");
  if (code.includes("import.meta")) {
    return undefined;
  }
  let body: Statements;
  try {
    body = parseAst(code).body;
  } catch {
    return undefined;
  }
  const helpers = new Map<string, HelperFn>();
  const imports = new Map<string, { source: string; imported: string }>();
  const localExports = new Map<string, string>();
  const reexports = new Map<string, { source: string; imported: string }>();
  const starReexports: string[] = [];
  const allExportNames = new Set<string>();
  const consts = new Set<string>();
  let hasDefault = false;

  for (const statement of body) {
    if (statement.type === "ImportDeclaration") {
      const source = statement.source.value;
      if (typeof source === "string" && source.startsWith(".")) {
        for (const spec of statement.specifiers) {
          if (spec.type === "ImportSpecifier" && spec.imported.type === "Identifier") {
            imports.set(spec.local.name, { source, imported: spec.imported.name });
          }
        }
      }
      continue;
    }
    if (statement.type === "ExportAllDeclaration") {
      const source = statement.source.value;
      if (typeof source !== "string") {
        return undefined;
      }
      if (statement.exported) {
        // `export * as name` is one named export, which the facade forwards from the copy.
        if (statement.exported.type !== "Identifier") {
          return undefined;
        }
        allExportNames.add(statement.exported.name);
      } else {
        starReexports.push(source);
      }
      continue;
    }
    if (statement.type === "ExportDefaultDeclaration") {
      hasDefault = true;
      continue;
    }
    if (statement.type === "ExportNamedDeclaration") {
      // The facade lists every name the module exports, so one it cannot spell would drop an export.
      if (statement.specifiers.some(({ exported }) => exported.type !== "Identifier")) {
        return undefined;
      }
      if (statement.source) {
        const source = statement.source.value;
        for (const { local, exported } of statement.specifiers) {
          if (exported.type !== "Identifier") {
            continue;
          }
          allExportNames.add(exported.name);
          if (typeof source === "string" && source.startsWith(".") && local.type === "Identifier") {
            reexports.set(exported.name, { source, imported: local.name });
          }
        }
      } else if (statement.declaration) {
        const decl = statement.declaration as unknown as AnyNode;
        collectFunctionHelper(decl, helpers);
        if ((decl.type === "FunctionDeclaration" || decl.type === "ClassDeclaration") && decl.id) {
          const name = (decl.id as AnyNode).name as string;
          localExports.set(name, name);
          allExportNames.add(name);
        } else if (decl.type === "VariableDeclaration") {
          const declared = new Set<string>();
          for (const item of decl.declarations as AnyNode[]) {
            collectPatternBindingNames(item.id as AnyNode, declared);
          }
          for (const name of declared) {
            localExports.set(name, name);
            allExportNames.add(name);
            if (decl.kind === "const") {
              consts.add(name);
            }
          }
        }
      } else {
        for (const { local, exported } of statement.specifiers) {
          if (exported.type !== "Identifier" || local.type !== "Identifier") {
            continue;
          }
          allExportNames.add(exported.name);
          const imported = imports.get(local.name);
          if (imported) {
            reexports.set(exported.name, imported);
          } else {
            localExports.set(exported.name, local.name);
          }
        }
      }
      continue;
    }
    collectFunctionHelper(statement as unknown as AnyNode, helpers);
    if (statement.type === "VariableDeclaration" && statement.kind === "const") {
      for (const item of statement.declarations) {
        collectPatternBindingNames(item.id as unknown as AnyNode, consts);
      }
    }
  }
  return {
    file,
    code,
    helpers,
    consts,
    localExports,
    reexports,
    starReexports,
    allExportNames: [...allExportNames],
    hasDefault,
  };
}

/** Hide derived zero-arg helpers behind facades so namespace imports keep exactly their original keys. */
export async function planSpecialization(file: string, packageName = "@codenhub/validation", sideEffectFree = false) {
  const entryPath = resolve(file);
  const modules = new Map<string, ModuleInfo | undefined>();
  const pending = new Map<string, Promise<ModuleInfo | undefined>>();
  function loadModule(abs: string): Promise<ModuleInfo | undefined> {
    let loading = pending.get(abs);
    if (!loading) {
      loading = (async () => {
        const mod = await inspectModule(abs);
        modules.set(abs, mod);
        return mod;
      })();
      pending.set(abs, loading);
    }
    return loading;
  }
  async function resolveExports(
    target: string,
    visited = new Set<string>(),
  ): Promise<Map<string, { file: string; localName: string }>> {
    const abs = resolve(target);
    if (visited.has(abs)) {
      return new Map();
    }
    visited.add(abs);
    const mod = await loadModule(abs);
    if (!mod) {
      return new Map();
    }
    const result = new Map<string, { file: string; localName: string }>();
    for (const [exported, localName] of mod.localExports) {
      result.set(exported, { file: abs, localName });
    }
    const named = [...mod.reexports];
    const stars = mod.starReexports.filter((source) => source.startsWith("."));
    const [namedExports, starExports] = await Promise.all([
      Promise.all(named.map(([, { source }]) => resolveExports(resolve(dirname(abs), source), new Set(visited)))),
      Promise.all(stars.map((source) => resolveExports(resolve(dirname(abs), source), new Set(visited)))),
    ]);
    for (const [i, [exported, { imported }]] of named.entries()) {
      const found = namedExports[i].get(imported);
      if (found) {
        result.set(exported, found);
      }
    }
    for (const subExports of starExports) {
      for (const [exported, targetInfo] of subExports) {
        if (!result.has(exported)) {
          result.set(exported, targetInfo);
        }
      }
    }
    return result;
  }

  const exportsMap = await resolveExports(entryPath);
  if (!exportsMap.size) {
    return;
  }
  const specialized = new Map<string, { internalId: string; helperName: string }>();
  const helpersByModule = new Map<string, string[]>();
  for (const [exportedName, { file: defFile, localName }] of exportsMap) {
    const mod = modules.get(defFile);
    if (!mod) {
      continue;
    }
    const fn = mod.helpers.get(localName);
    if (!fn) {
      continue;
    }
    const helperName = `__specialize_${exportedName}`;
    if (mod.code.includes(helperName)) {
      continue;
    }
    const derived = deriveZeroArgHelper(exportedName, fn, mod.code, mod.helpers, mod.consts);
    if (derived) {
      const internalId = INTERNAL_PREFIX + defFile;
      specialized.set(exportedName, { internalId, helperName });
      const list = helpersByModule.get(defFile) ?? [];
      list.push(derived);
      helpersByModule.set(defFile, list);
    }
  }
  if (!specialized.size) {
    return;
  }
  const internalCodes = new Map<string, string>();
  const facades = new Map<string, string>();
  for (const [defFile, defs] of helpersByModule) {
    const mod = modules.get(defFile)!;
    const internalId = INTERNAL_PREFIX + defFile;
    internalCodes.set(internalId, mod.code + "\n" + defs.join("\n"));
    const facadeParts: string[] = [];
    if (mod.allExportNames.length) {
      facadeParts.push("export {" + mod.allExportNames.join() + "} from " + JSON.stringify(internalId) + ";");
    }
    if (mod.hasDefault) {
      facadeParts.push("export {default} from " + JSON.stringify(internalId) + ";");
    }
    for (const src of mod.starReexports) {
      facadeParts.push("export * from " + JSON.stringify(src) + ";");
    }
    facades.set(defFile, facadeParts.join("\n"));
  }
  const calls: string[] = [];
  const plugin: Plugin = {
    name: "static-specialize",
    async resolveId(id, importer) {
      if (id.startsWith(INTERNAL_PREFIX)) {
        return sideEffectFree ? { id, moduleSideEffects: false } : id;
      }
      if (importer?.startsWith(INTERNAL_PREFIX)) {
        const realImporter = importer.slice(INTERNAL_PREFIX.length);
        return this.resolve(id, realImporter, { skipSelf: true });
      }
      return null;
    },
    load(id) {
      if (internalCodes.has(id)) {
        return internalCodes.get(id)!;
      }
      const facade = facades.get(resolve(id));
      return facade ?? null;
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
