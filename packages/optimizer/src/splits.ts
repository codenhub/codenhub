import { readFile } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";

import type { Plugin } from "rolldown";
import { parseAst } from "rolldown/parseAst";

import { factor, type Expression } from "./factor.ts";
import { prevalidate } from "./prevalidate.ts";
import { evaluate } from "./static-evaluate.ts";

interface Declaration {
  start: number;
  end: number;
  name: string;
  exported: boolean;
  dependencies: string[];
}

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
  kind: "split" | "factor" | "split+factor" | "split+prevalidate" | "evaluate" | "split+evaluate";
  records: number;
  file: string;
  names: string[];
  plugin: Plugin;
}

export async function planVariants(file: string, root: string, packageName?: string): Promise<Variant[]> {
  const path = relative(root, file).replaceAll("\\", "/");
  if (path.startsWith("../") || isAbsolute(path) || path.includes("node_modules/") || !/\.m?js$/u.test(path)) {
    return [];
  }
  const code = await readFile(file, "utf8");
  const variants: Variant[] = [];
  const split = partition(file, code);
  const original = new Map([[file, code]]);
  function add(kind: Variant["kind"], modules: Map<string, string>, records: number) {
    variants.push({
      kind,
      records,
      file: path,
      names: kind === "factor" || kind === "evaluate" ? [] : split!.names,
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
  if (split) {
    add("split", split.modules, 0);
    if (packageName === "@codenhub/error" && path === "dist/registries/supabase.js") {
      const generated = await prevalidate(file, code, split.modules);
      if (generated) {
        add("split+prevalidate", generated.modules, generated.records);
      }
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
        const result = transform(source);
        if (result) {
          records += result.records;
          next.set(id, result.code);
        }
      }
      if (records) {
        add(modules === original ? name : `split+${name}`, next, records);
      }
    }
  }
  return variants;
}

/** Extract shared constants once, preserving reference identity. */
function partition(file: string, code: string) {
  const statements = parseAst(code).body;
  const imports = new Map<string, string>();
  const constants = new Map<string, Declaration>();
  const exposed = new Set<string>();
  for (const statement of statements) {
    if (statement.type === "ImportDeclaration") {
      for (const specifier of statement.specifiers) {
        imports.set(specifier.local.name, code.slice(statement.start, statement.end));
      }
      continue;
    }
    if (statement.type === "ExportNamedDeclaration" && !statement.source) {
      for (const { local } of statement.specifiers) {
        if (local.type === "Identifier") {
          exposed.add(local.name);
        }
      }
    }
    const exported = statement.type === "ExportNamedDeclaration";
    const variable = exported ? statement.declaration : statement;
    if (variable?.type !== "VariableDeclaration" || variable.kind !== "const" || variable.declarations.length !== 1) {
      continue;
    }
    const { id, init } = variable.declarations[0];
    if (id.type !== "Identifier" || !init) {
      continue;
    }
    const dependencies: string[] = [];
    if (init.type === "CallExpression") {
      if (
        init.optional ||
        init.callee.type !== "Identifier" ||
        !imports.has(init.callee.name) ||
        init.arguments.length !== 1
      ) {
        continue;
      }
      const argument = init.arguments[0];
      if (argument.type !== "ObjectExpression" || !dataDependencies(argument, dependencies)) {
        continue;
      }
      dependencies.push(init.callee.name);
    } else if (!dataDependencies(init, dependencies)) {
      continue;
    }
    if (!dependencies.every((name) => imports.has(name) || constants.has(name))) {
      continue;
    }
    constants.set(id.name, {
      start: statement.start,
      end: statement.end,
      name: id.name,
      exported,
      dependencies: [...new Set(dependencies)],
    });
    if (exported) {
      exposed.add(id.name);
    }
  }
  const names = [...constants.keys()].filter((name) => exposed.has(name));
  if (!names.length) {
    return;
  }
  const moved = new Set(names);
  for (const name of moved) {
    for (const dependency of constants.get(name)!.dependencies) {
      if (constants.has(dependency)) {
        moved.add(dependency);
      }
    }
  }

  const modules = new Map<string, string>();
  const fromSplit = (name: string) => `import { ${name} } from ${JSON.stringify(`${file}.split-${name}.js`)};`;
  let replacement = "";
  let offset = 0;
  for (const { name, start, end, dependencies, exported } of constants.values()) {
    if (!moved.has(name)) {
      continue;
    }
    const header = new Set(dependencies.map((dependency) => imports.get(dependency) ?? fromSplit(dependency)));
    const body = (exported ? "" : "export ") + code.slice(start, end);
    modules.set(`${file}.split-${name}.js`, [...header, body].join("\n"));
    replacement += code.slice(offset, start) + fromSplit(name) + (exported ? `export { ${name} };` : "");
    offset = end;
  }
  replacement += code.slice(offset);
  modules.set(file, replacement);
  return { names, modules };
}
