import { readFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve } from "node:path";

import type { Plugin } from "rolldown";
import { parseAst } from "rolldown/parseAst";

import { analyzePureModule, annotatePure, type ImportedPure } from "./annotate-pure.ts";
import { readDeclaredPrivate, type DeclaredPrivate } from "./declared-private.ts";
import { factor, type Expression } from "./factor.ts";
import { hoistInvariants } from "./hoist-invariants.ts";
import { manglePrivate } from "./mangle-private.ts";
import { minifyEmbedded } from "./minify-embedded.ts";
import { evaluate } from "./static-evaluate.ts";

type Statements = ReturnType<typeof parseAst>["body"];
type AnyNode = { type: string; start: number; end: number; [key: string]: unknown };

const OBJECT_MUTATORS = new Set(["defineProperty", "defineProperties", "freeze", "seal", "assign", "setPrototypeOf"]);
const PURE_EMPTY_CONSTRUCTORS = new Set(["WeakSet", "WeakMap", "Set", "Map"]);
const PURE_COMMENT = /\/\*[\s*]*[@#]__PURE__[\s*]*\*\//u;

// A factory is a hypothesis to test, never a purity assertion. Exclude computed keys,
// methods, spreads, nested calls, mutable bindings and references to later statements.
function dataDependencies(value: Expression, names: string[]): boolean {
  switch (value.type) {
    case "Literal":
      return true;
    case "Identifier":
      names.push(value.name);
      return true;
    case "MemberExpression":
      return (
        !value.computed &&
        !value.optional &&
        value.object.type === "Identifier" &&
        dataDependencies(value.object, names)
      );
    case "ObjectExpression":
      return value.properties.every(
        (property) =>
          property.type === "Property" &&
          !property.computed &&
          property.kind === "init" &&
          !property.method &&
          dataDependencies(property.value, names),
      );
    case "ArrayExpression":
      return value.elements.every(
        (item) => item !== null && item.type !== "SpreadElement" && dataDependencies(item, names),
      );
    default:
      return false;
  }
}

export interface Variant {
  kind:
    | "pure"
    | "split"
    | "split+pure"
    | "factor"
    | "split+factor"
    | "evaluate"
    | "split+evaluate"
    | "mangle-private"
    | "minify-embedded"
    | "hoist";
  records: number;
  file: string;
  names: string[];
  plugin: Plugin;
  source?: string;
  apply?: (code: string) => string | undefined;
}

function collectExportedNames(statements: Statements): Map<string, string> {
  const exported = new Map<string, string>();
  for (const statement of statements) {
    if (statement.type === "ExportNamedDeclaration" && !statement.source) {
      for (const spec of statement.specifiers) {
        if (spec.local.type === "Identifier" && spec.exported.type === "Identifier") {
          exported.set(spec.exported.name, spec.local.name);
        }
      }
      const decl = statement.declaration;
      if (decl?.type === "VariableDeclaration") {
        for (const item of decl.declarations) {
          if (item.id.type === "Identifier") {
            exported.set(item.id.name, item.id.name);
          }
        }
      } else if ((decl?.type === "FunctionDeclaration" || decl?.type === "ClassDeclaration") && decl.id) {
        exported.set(decl.id.name, decl.id.name);
      }
    }
  }
  return exported;
}

function resolveImportedPure(
  file: string,
  statements: Statements,
  pureByFile: Map<string, { bindings: Set<string>; functions: Set<string> }>,
): ImportedPure | undefined {
  const bindings = new Set<string>();
  const functions = new Set<string>();
  const dir = dirname(file);
  for (const statement of statements) {
    if (statement.type !== "ImportDeclaration") {
      continue;
    }
    const source = statement.source.value;
    if (typeof source !== "string" || !source.startsWith(".")) {
      continue;
    }
    const target = resolve(dir, source);
    const info = pureByFile.get(target);
    if (!info) {
      continue;
    }
    for (const spec of statement.specifiers) {
      if (spec.type === "ImportSpecifier" && spec.imported.type === "Identifier") {
        if (info.bindings.has(spec.imported.name)) {
          bindings.add(spec.local.name);
        }
        if (info.functions.has(spec.imported.name)) {
          functions.add(spec.local.name);
        }
      }
    }
  }
  return bindings.size || functions.size ? { bindings, functions } : undefined;
}

export async function planModuleVariants(
  files: readonly string[],
  root: string,
  sideEffectFree = true,
  sources?: string,
): Promise<Variant[]> {
  const eligible: { file: string; path: string; code: string; statements: Statements; exports: Map<string, string> }[] =
    [];
  await Promise.all(
    files.map(async (file) => {
      const path = relative(root, file).replaceAll("\\", "/");
      if (path.startsWith("../") || isAbsolute(path) || path.includes("node_modules/") || !/\.m?js$/u.test(path)) {
        return;
      }
      const code = await readFile(file, "utf8");
      const statements = parseAst(code).body;
      eligible.push({ file: resolve(file), path, code, statements, exports: collectExportedNames(statements) });
    }),
  );
  eligible.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const hasClass = eligible.some(({ code }) => /\bclass\b/u.test(code));
  const declaredPrivate = sources !== undefined && hasClass ? await readDeclaredPrivate(sources) : undefined;

  const pureByFile = new Map<string, { bindings: Set<string>; functions: Set<string> }>();
  if (sideEffectFree) {
    // Propagate exported pure bindings and pure functions across local modules (fixed point, max 4 rounds).
    for (let round = 0; round < 4; round++) {
      let changed = false;
      for (const mod of eligible) {
        const imported = resolveImportedPure(mod.file, mod.statements, pureByFile);
        const analysis = analyzePureModule(mod.code, mod.statements, imported);
        let entry = pureByFile.get(mod.file);
        if (!entry) {
          entry = { bindings: new Set(), functions: new Set() };
          pureByFile.set(mod.file, entry);
        }
        for (const [exportedName, localName] of mod.exports) {
          if (analysis.pureBindings.has(localName) && !entry.bindings.has(exportedName)) {
            entry.bindings.add(exportedName);
            changed = true;
          }
          if (analysis.pureFunctions.has(localName) && !entry.functions.has(exportedName)) {
            entry.functions.add(exportedName);
            changed = true;
          }
        }
      }
      if (!changed) {
        break;
      }
    }
  }

  return eligible.flatMap((mod) =>
    planVariantsFromParsed(
      mod.file,
      mod.path,
      mod.code,
      mod.statements,
      sideEffectFree ? resolveImportedPure(mod.file, mod.statements, pureByFile) : undefined,
      sideEffectFree,
      declaredPrivate,
    ),
  );
}

export async function planVariants(file: string, root: string): Promise<Variant[]> {
  const path = relative(root, file).replaceAll("\\", "/");
  if (path.startsWith("../") || isAbsolute(path) || path.includes("node_modules/") || !/\.m?js$/u.test(path)) {
    return [];
  }
  const code = await readFile(file, "utf8");
  const statements = parseAst(code).body;
  return planVariantsFromParsed(file, path, code, statements);
}

function planVariantsFromParsed(
  file: string,
  path: string,
  code: string,
  statements: Statements,
  importedPure?: ImportedPure,
  sideEffectFree = true,
  declaredPrivate?: DeclaredPrivate,
): Variant[] {
  const variants: Variant[] = [];
  const split = sideEffectFree ? partition(file, code, statements) : undefined;
  const original = new Map([[file, code]]);
  function add(
    kind: Variant["kind"],
    modules: Map<string, string>,
    records: number,
    names: string[],
    apply?: (source: string) => string | undefined,
  ) {
    variants.push({
      kind,
      records,
      file: path,
      names,
      ...(apply ? { source: code, apply } : {}),
      plugin: {
        name: "isolated-" + kind,
        resolveId(id) {
          return id !== file && modules.has(id) ? { id, moduleSideEffects: false } : null;
        },
        load(id) {
          return modules.get(resolve(id)) ?? null;
        },
      },
    });
  }
  if (sideEffectFree) {
    // Try purity annotation before splitting so a one-line `/* @__PURE__ */` wins deduplication when bytes match.
    const pure = annotatePure(code, statements, importedPure);
    if (pure) {
      add(
        "pure",
        new Map([[file, pure.code]]),
        pure.records,
        pure.names,
        (s) => annotatePure(s, undefined, importedPure)?.code,
      );
    }
  }
  if (split) {
    add("split", split.modules, 0, split.names);
    const next = new Map(split.modules);
    const pureNames: string[] = [];
    let pureRecords = 0;
    for (const [id, source] of split.modules) {
      const result = annotatePure(source, undefined, importedPure);
      if (result) {
        pureRecords += result.records;
        pureNames.push(...result.names);
        next.set(id, result.code);
      }
    }
    if (pureRecords) {
      add("split+pure", next, pureRecords, [...new Set([...split.names, ...pureNames])]);
    }
  }
  for (const [name, transform] of [
    ["factor", factor],
    ["evaluate", evaluate],
  ] as const) {
    for (const modules of split ? [original, split.modules] : [original]) {
      const next = new Map(modules);
      let records = 0;
      for (const [id, source] of modules) {
        const result = transform(source, modules === original ? statements : undefined);
        if (result) {
          records += result.records;
          next.set(id, result.code);
        }
      }
      if (records) {
        add(
          modules === original ? name : `split+${name}`,
          next,
          records,
          modules === original ? [] : split!.names,
          modules === original ? (s) => transform(s)?.code : undefined,
        );
      }
    }
  }
  const mangled = manglePrivate(code, statements, declaredPrivate);
  if (mangled) {
    add(
      "mangle-private",
      new Map([[file, mangled.code]]),
      mangled.records,
      mangled.names,
      (s) => manglePrivate(s, undefined, declaredPrivate)?.code,
    );
  }
  const embedded = minifyEmbedded(code, statements);
  if (embedded) {
    add(
      "minify-embedded",
      new Map([[file, embedded.code]]),
      embedded.records,
      embedded.names,
      (s) => minifyEmbedded(s)?.code,
    );
  }
  const hoisted = hoistInvariants(code, statements);
  if (hoisted) {
    add("hoist", new Map([[file, hoisted.code]]), hoisted.records, hoisted.names, (s) => hoistInvariants(s)?.code);
  }
  return variants;
}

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

function collectBlockDeclared(statements: AnyNode[], target: Set<string>): void {
  for (const stmt of statements) {
    if (stmt.type === "VariableDeclaration") {
      for (const decl of stmt.declarations as AnyNode[]) {
        collectPatternNames(decl.id as AnyNode, target);
      }
    } else if ((stmt.type === "FunctionDeclaration" || stmt.type === "ClassDeclaration") && stmt.id) {
      target.add((stmt.id as AnyNode).name as string);
    }
  }
}

// Walk a top-level statement collecting free references to module-level names and any writes to them.
function analyzeReferences(root: AnyNode, topNames: Set<string>, refs: Set<string>, mutated: Set<string>): void {
  function walkPatternExpressions(pattern: AnyNode, shadowed: Set<string>): void {
    switch (pattern.type) {
      case "AssignmentPattern":
        walk(pattern.right as AnyNode, shadowed, pattern, "right");
        walkPatternExpressions(pattern.left as AnyNode, shadowed);
        break;
      case "RestElement":
        walkPatternExpressions(pattern.argument as AnyNode, shadowed);
        break;
      case "ArrayPattern":
        for (const el of pattern.elements as (AnyNode | null)[]) {
          if (el) {
            walkPatternExpressions(el, shadowed);
          }
        }
        break;
      case "ObjectPattern":
        for (const prop of pattern.properties as AnyNode[]) {
          if (prop.type === "RestElement") {
            walkPatternExpressions(prop.argument as AnyNode, shadowed);
          } else {
            if (prop.computed) {
              walk(prop.key as AnyNode, shadowed, prop, "key");
            }
            walkPatternExpressions(prop.value as AnyNode, shadowed);
          }
        }
        break;
      default:
        break;
    }
  }

  function walk(node: AnyNode, shadowed: Set<string>, parent?: AnyNode, parentKey?: string): void {
    if (node.type === "Identifier") {
      // Skip non-computed property keys, declaration names, labels, and import/export specifiers.
      if (
        (parent?.type === "MemberExpression" && parentKey === "property" && !parent.computed) ||
        (parent?.type === "Property" && parentKey === "key" && !parent.computed && !parent.shorthand) ||
        (parent?.type === "MethodDefinition" && parentKey === "key" && !parent.computed) ||
        (parent?.type === "PropertyDefinition" && parentKey === "key" && !parent.computed) ||
        ((parent?.type === "VariableDeclarator" ||
          parent?.type === "FunctionDeclaration" ||
          parent?.type === "FunctionExpression" ||
          parent?.type === "ClassDeclaration" ||
          parent?.type === "ClassExpression") &&
          parentKey === "id") ||
        (parent?.type === "LabeledStatement" && parentKey === "label") ||
        ((parent?.type === "BreakStatement" || parent?.type === "ContinueStatement") && parentKey === "label")
      ) {
        return;
      }
      const name = node.name as string;
      if (!shadowed.has(name) && topNames.has(name)) {
        refs.add(name);
      }
      return;
    }

    if (node.type === "AssignmentExpression") {
      const left = node.left as AnyNode;
      if (left.type === "Identifier") {
        const name = left.name as string;
        if (!shadowed.has(name) && topNames.has(name)) {
          mutated.add(name);
        }
      } else {
        const assigned = new Set<string>();
        collectPatternNames(left, assigned);
        for (const name of assigned) {
          if (!shadowed.has(name) && topNames.has(name)) {
            mutated.add(name);
          }
        }
      }
    } else if (node.type === "UpdateExpression" && (node.argument as AnyNode).type === "Identifier") {
      const name = (node.argument as AnyNode).name as string;
      if (!shadowed.has(name) && topNames.has(name)) {
        mutated.add(name);
      }
    }

    let nextShadowed = shadowed;
    if (
      node.type === "FunctionDeclaration" ||
      node.type === "FunctionExpression" ||
      node.type === "ArrowFunctionExpression"
    ) {
      nextShadowed = new Set(shadowed);
      if (node.id && typeof (node.id as AnyNode).name === "string" && node !== root) {
        nextShadowed.add((node.id as AnyNode).name as string);
      }
      for (const param of node.params as AnyNode[]) {
        collectPatternNames(param, nextShadowed);
      }
    } else if (node.type === "BlockStatement") {
      nextShadowed = new Set(shadowed);
      collectBlockDeclared(node.body as AnyNode[], nextShadowed);
    } else if (node.type === "CatchClause" && node.param) {
      nextShadowed = new Set(shadowed);
      collectPatternNames(node.param as AnyNode, nextShadowed);
    } else if (
      (node.type === "ForStatement" || node.type === "ForInStatement" || node.type === "ForOfStatement") &&
      ((node.init as AnyNode | undefined)?.type === "VariableDeclaration" ||
        (node.left as AnyNode | undefined)?.type === "VariableDeclaration")
    ) {
      nextShadowed = new Set(shadowed);
      const declNode = (node.init ?? node.left) as AnyNode;
      for (const decl of declNode.declarations as AnyNode[]) {
        collectPatternNames(decl.id as AnyNode, nextShadowed);
      }
    }

    for (const [key, value] of Object.entries(node)) {
      if (key === "type" || key === "start" || key === "end") {
        continue;
      }
      // Do not walk parameter/binding patterns as value references, except default values and computed keys.
      if (
        (node.type === "VariableDeclarator" && key === "id") ||
        ((node.type === "FunctionDeclaration" ||
          node.type === "FunctionExpression" ||
          node.type === "ArrowFunctionExpression") &&
          key === "params") ||
        (node.type === "CatchClause" && key === "param")
      ) {
        if (key === "params") {
          for (const param of value as AnyNode[]) {
            walkPatternExpressions(param, nextShadowed);
          }
        } else if (value && typeof value === "object") {
          walkPatternExpressions(value as AnyNode, nextShadowed);
        }
        continue;
      }
      for (const item of Array.isArray(value) ? value : [value]) {
        if (item && typeof item === "object" && typeof (item as AnyNode).type === "string") {
          walk(item as AnyNode, nextShadowed, node, key);
        }
      }
    }
  }
  walk(root, new Set());
}

function rootIdentifier(node: AnyNode): string | undefined {
  let current = node;
  while (current.type === "MemberExpression") {
    current = current.object as AnyNode;
  }
  return current.type === "Identifier" ? (current.name as string) : undefined;
}

function collectPinnedInExpr(expr: AnyNode, pinned: Set<string>): void {
  if (expr.type === "AssignmentExpression") {
    const target = rootIdentifier(expr.left as AnyNode);
    if (target) {
      pinned.add(target);
    }
    return;
  }
  if (expr.type === "UpdateExpression") {
    const target = rootIdentifier(expr.argument as AnyNode);
    if (target) {
      pinned.add(target);
    }
    return;
  }
  if (expr.type === "CallExpression") {
    const callee = expr.callee as AnyNode;
    if (callee.type === "MemberExpression" && !callee.computed && !callee.optional) {
      const obj = callee.object as AnyNode;
      const prop = callee.property as AnyNode;
      if (
        obj.type === "Identifier" &&
        obj.name === "Object" &&
        prop.type === "Identifier" &&
        OBJECT_MUTATORS.has(prop.name as string)
      ) {
        const firstArg = (expr.arguments as AnyNode[])[0];
        const target = firstArg ? rootIdentifier(firstArg) : undefined;
        if (target) {
          pinned.add(target);
        }
        return;
      }
      const receiver = rootIdentifier(obj);
      if (receiver) {
        pinned.add(receiver);
      }
      return;
    }
    if (callee.type === "Identifier") {
      // A bare top-level call like `populate(TABLE)` can mutate its identifier arguments.
      for (const arg of expr.arguments as AnyNode[]) {
        const target = rootIdentifier(arg);
        if (target) {
          pinned.add(target);
        }
      }
    }
  }
}

function collectPinnedNames(statement: AnyNode, pinned: Set<string>): void {
  switch (statement.type) {
    case "ExpressionStatement":
      collectPinnedInExpr(statement.expression as AnyNode, pinned);
      break;
    case "BlockStatement":
      for (const child of statement.body as AnyNode[]) {
        collectPinnedNames(child, pinned);
      }
      break;
    case "IfStatement":
      collectPinnedNames(statement.consequent as AnyNode, pinned);
      if (statement.alternate) {
        collectPinnedNames(statement.alternate as AnyNode, pinned);
      }
      break;
    case "ForStatement":
    case "ForInStatement":
    case "ForOfStatement":
    case "WhileStatement":
    case "DoWhileStatement":
      collectPinnedNames(statement.body as AnyNode, pinned);
      break;
    case "TryStatement":
      collectPinnedNames(statement.block as AnyNode, pinned);
      if (statement.handler) {
        collectPinnedNames((statement.handler as AnyNode).body as AnyNode, pinned);
      }
      if (statement.finalizer) {
        collectPinnedNames(statement.finalizer as AnyNode, pinned);
      }
      break;
    case "SwitchStatement":
      for (const item of statement.cases as AnyNode[]) {
        for (const child of item.consequent as AnyNode[]) {
          collectPinnedNames(child, pinned);
        }
      }
      break;
    default:
      break;
  }
}

function isPureClassLike(node: {
  superClass?: Expression | null;
  body: { body: { type: string; computed?: boolean }[] };
}): boolean {
  return (
    (!node.superClass || node.superClass.type === "Identifier") &&
    node.body.body.every((member) => member.type === "MethodDefinition" && !member.computed)
  );
}

function isPureConstInit(init: Expression, code: string, declIdEnd: number): boolean {
  if (init.type === "ArrowFunctionExpression" || init.type === "FunctionExpression") {
    return true;
  }
  if (init.type === "ClassExpression") {
    return isPureClassLike(init as unknown as Parameters<typeof isPureClassLike>[0]);
  }
  if (PURE_COMMENT.test(code.slice(declIdEnd, init.start))) {
    return true;
  }
  if (
    init.type === "NewExpression" &&
    init.callee.type === "Identifier" &&
    PURE_EMPTY_CONSTRUCTORS.has(init.callee.name) &&
    init.arguments.length === 0
  ) {
    return true;
  }
  return dataDependencies(init, []);
}

function isPureStatement(statement: Statements[number], code: string): boolean {
  const inner =
    statement.type === "ExportNamedDeclaration" || statement.type === "ExportDefaultDeclaration"
      ? statement.declaration
      : statement;
  if (!inner) {
    return true;
  }
  if (inner.type === "FunctionDeclaration") {
    return true;
  }
  if (inner.type === "ClassDeclaration") {
    return isPureClassLike(inner as unknown as Parameters<typeof isPureClassLike>[0]);
  }
  if (inner.type === "VariableDeclaration") {
    return inner.declarations.every((decl) => decl.init === null || isPureConstInit(decl.init, code, decl.id.end));
  }
  return false;
}

interface StatementNode {
  index: number;
  start: number;
  end: number;
  declStart: number;
  names: string[];
  exported: boolean;
  pure: boolean;
  hasCall: boolean;
  extractable: boolean;
  refs: Set<string>;
}

/** Extract independent declarations and shared constants once, preserving reference identity. */
function partition(file: string, code: string, statements: Statements) {
  const imports = new Map<string, string>();
  const exposed = new Set<string>();
  const topNames = new Set<string>();
  const mutable = new Set<string>();
  const pinned = new Set<string>();

  for (const statement of statements) {
    if (statement.type === "ImportDeclaration") {
      for (const specifier of statement.specifiers) {
        imports.set(specifier.local.name, code.slice(statement.start, statement.end));
        topNames.add(specifier.local.name);
      }
      continue;
    }
    if (statement.type === "ExportNamedDeclaration" && !statement.source) {
      for (const { local } of statement.specifiers) {
        if (local.type === "Identifier") {
          exposed.add(local.name);
        }
      }
      if (!statement.declaration) {
        continue;
      }
    }
    const exported = statement.type === "ExportNamedDeclaration";
    const defaultExport = statement.type === "ExportDefaultDeclaration";
    const inner = exported || defaultExport ? statement.declaration : statement;
    if (!inner) {
      continue;
    }
    if (inner.type === "VariableDeclaration") {
      for (const decl of inner.declarations) {
        const names = new Set<string>();
        collectPatternNames(decl.id as unknown as AnyNode, names);
        for (const name of names) {
          topNames.add(name);
          if (inner.kind !== "const") {
            mutable.add(name);
          }
          if (exported) {
            exposed.add(name);
          }
        }
      }
    } else if ((inner.type === "FunctionDeclaration" || inner.type === "ClassDeclaration") && inner.id) {
      topNames.add(inner.id.name);
      if (exported) {
        exposed.add(inner.id.name);
      }
    }
    collectPinnedNames(statement as unknown as AnyNode, pinned);
  }

  const nodes: StatementNode[] = [];
  const ownerOf = new Map<string, number>();

  for (const statement of statements) {
    if (statement.type === "ImportDeclaration") {
      continue;
    }
    if (statement.type === "ExportNamedDeclaration" && !statement.declaration) {
      continue;
    }
    if (statement.type === "ExportAllDeclaration") {
      continue;
    }
    const exported = statement.type === "ExportNamedDeclaration";
    const defaultExport = statement.type === "ExportDefaultDeclaration";
    const inner = exported || defaultExport ? statement.declaration! : statement;
    const names: string[] = [];
    if (inner.type === "VariableDeclaration") {
      for (const decl of inner.declarations) {
        if (decl.id.type === "Identifier") {
          names.push(decl.id.name);
        }
      }
    } else if ((inner.type === "FunctionDeclaration" || inner.type === "ClassDeclaration") && inner.id) {
      names.push(inner.id.name);
    }

    const refs = new Set<string>();
    analyzeReferences(inner as unknown as AnyNode, topNames, refs, mutable);
    for (const name of names) {
      refs.delete(name);
    }

    const pure = isPureStatement(statement, code);
    let hasCall = false;
    let importedFactoryCall = false;
    if (
      !pure &&
      inner.type === "VariableDeclaration" &&
      inner.kind === "const" &&
      inner.declarations.length === 1 &&
      inner.declarations[0].id.type === "Identifier" &&
      inner.declarations[0].init?.type === "CallExpression"
    ) {
      const init = inner.declarations[0].init;
      const deps: string[] = [];
      if (
        !init.optional &&
        init.callee.type === "Identifier" &&
        imports.has(init.callee.name) &&
        init.arguments.length === 1 &&
        init.arguments[0].type === "ObjectExpression" &&
        dataDependencies(init.arguments[0], deps)
      ) {
        hasCall = true;
        importedFactoryCall = true;
      }
    }

    const index = nodes.length;
    const extractable =
      !defaultExport &&
      names.length > 0 &&
      (inner.type !== "VariableDeclaration" || inner.declarations.length === names.length) &&
      (pure || importedFactoryCall);
    nodes.push({
      index,
      start: statement.start,
      end: statement.end,
      declStart: inner.start,
      names,
      exported,
      pure,
      hasCall,
      extractable,
      refs,
    });
    for (const name of names) {
      ownerOf.set(name, index);
    }
  }

  for (const node of nodes) {
    if (node.names.some((name) => mutable.has(name) || pinned.has(name))) {
      node.extractable = false;
    }
    for (const ref of node.refs) {
      if (mutable.has(ref)) {
        node.extractable = false;
      }
    }
  }

  // Compute strongly connected components (Tarjan) over all statements so cycles stay together.
  let nextTarjan = 0;
  const indices = new Int32Array(nodes.length).fill(-1);
  const lowlink = new Int32Array(nodes.length);
  const onStack = new Uint8Array(nodes.length);
  const stack: number[] = [];
  const sccs: number[][] = [];
  const sccOf = new Int32Array(nodes.length).fill(-1);

  function strongConnect(v: number) {
    indices[v] = nextTarjan;
    lowlink[v] = nextTarjan;
    nextTarjan++;
    stack.push(v);
    onStack[v] = 1;
    for (const ref of nodes[v].refs) {
      const w = ownerOf.get(ref);
      if (w === undefined) {
        continue;
      }
      if (indices[w] === -1) {
        strongConnect(w);
        lowlink[v] = Math.min(lowlink[v], lowlink[w]);
      } else if (onStack[w]) {
        lowlink[v] = Math.min(lowlink[v], indices[w]);
      }
    }
    if (lowlink[v] === indices[v]) {
      const component: number[] = [];
      let w: number;
      do {
        w = stack.pop()!;
        onStack[w] = 0;
        sccOf[w] = sccs.length;
        component.push(w);
      } while (w !== v);
      component.sort((a, b) => a - b);
      sccs.push(component);
    }
  }

  for (let i = 0; i < nodes.length; i++) {
    if (indices[i] === -1) {
      strongConnect(i);
    }
  }

  // Tarjan emits SCCs in reverse topological order (dependencies first).
  const cleanScc = new Uint8Array(sccs.length);
  for (let id = 0; id < sccs.length; id++) {
    const component = sccs[id];
    const allExtractable = component.every((idx) => nodes[idx].extractable);
    if (!allExtractable) {
      continue;
    }
    let depsOk = true;
    for (const idx of component) {
      for (const ref of nodes[idx].refs) {
        const depNode = ownerOf.get(ref);
        if (depNode !== undefined && sccOf[depNode] !== id && !cleanScc[sccOf[depNode]]) {
          depsOk = false;
          break;
        }
      }
      if (!depsOk) {
        break;
      }
    }
    if (depsOk) {
      cleanScc[id] = 1;
    }
  }

  const movedSccs = new Set<number>();
  const splitExports: string[] = [];
  for (const node of nodes) {
    const id = sccOf[node.index];
    if (!cleanScc[id]) {
      continue;
    }
    for (const name of node.names) {
      if (exposed.has(name)) {
        splitExports.push(name);
        movedSccs.add(id);
      }
    }
  }
  if (!splitExports.length) {
    return;
  }
  for (const id of movedSccs) {
    for (const idx of sccs[id]) {
      for (const ref of nodes[idx].refs) {
        const depNode = ownerOf.get(ref);
        if (depNode !== undefined) {
          movedSccs.add(sccOf[depNode]);
        }
      }
    }
  }

  const movedIndices = new Set<number>();
  for (const id of movedSccs) {
    for (const idx of sccs[id]) {
      movedIndices.add(idx);
    }
  }

  // Splitting only isolates code when something in the module runs at load and cannot already tree-shake.
  const hasUnmoved = movedIndices.size < nodes.length;
  const hasMovedCall = [...movedIndices].some((idx) => nodes[idx].hasCall);
  const hasImpureUnmoved = nodes.some((node) => !movedIndices.has(node.index) && !node.pure);
  if ((!hasUnmoved && (movedSccs.size < 2 || !hasMovedCall)) || (!hasMovedCall && !hasImpureUnmoved)) {
    return;
  }

  const sccKey = new Map<number, string>();
  const sccFile = (id: number) => `${file}.split-${sccKey.get(id)!}.js`;
  for (const id of movedSccs) {
    const firstNames = sccs[id].flatMap((idx) => nodes[idx].names);
    sccKey.set(id, firstNames[0]);
  }

  const modules = new Map<string, string>();
  for (const id of movedSccs) {
    const component = sccs[id];
    const header = new Set<string>();
    const depImports = new Map<number, Set<string>>();
    const ownNames: string[] = [];
    const bodies: string[] = [];
    for (const idx of component) {
      const node = nodes[idx];
      ownNames.push(...node.names);
      bodies.push(code.slice(node.declStart, node.end));
      for (const ref of node.refs) {
        const depNode = ownerOf.get(ref);
        if (depNode !== undefined) {
          const depScc = sccOf[depNode];
          if (depScc !== id) {
            let set = depImports.get(depScc);
            if (!set) {
              set = new Set();
              depImports.set(depScc, set);
            }
            set.add(ref);
          }
        } else if (imports.has(ref)) {
          header.add(imports.get(ref)!);
        }
      }
    }
    for (const [depScc, names] of depImports) {
      header.add(`import { ${[...names].join(", ")} } from ${JSON.stringify(sccFile(depScc))};`);
    }
    modules.set(sccFile(id), [...header, ...bodies, `export { ${ownNames.join(", ")} };`].join("\n"));
  }

  let replacement = "";
  let offset = 0;
  const importedSccs = new Set<number>();
  for (const node of nodes) {
    if (!movedIndices.has(node.index)) {
      continue;
    }
    const id = sccOf[node.index];
    let chunk = "";
    if (!importedSccs.has(id)) {
      importedSccs.add(id);
      const allNames = sccs[id].flatMap((idx) => nodes[idx].names);
      chunk += `import { ${allNames.join(", ")} } from ${JSON.stringify(sccFile(id))};`;
    }
    if (node.exported) {
      chunk += `export { ${node.names.join(", ")} };`;
    }
    replacement += code.slice(offset, node.start) + chunk;
    offset = node.end;
  }
  replacement += code.slice(offset);
  modules.set(file, replacement);
  return { names: splitExports, modules };
}
