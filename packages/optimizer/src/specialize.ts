import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import type { Plugin } from "rolldown";
import { parseAst } from "rolldown/parseAst";

import { hash } from "./analysis.ts";
import type { Expression } from "./factor.ts";

// These exact emitted declarations establish the no-options branch, metadata and local bindings.
// Any factory or argument handling change requires a new differential check before opting back in.
const reviewed = new Map([
  ["split", "f1a05df1c20aa9688875fb0a2143549023dcceb1b1d0552a48c863e77b13b82f"],
  ["string", "ffe8f030d8bea15436cdaa40e07e124acc7acee01183f53b1a9ff87daa334003"],
  ["number", "c41a3c99366c39faf3c43c9815cdb7c29a98721642e6622e39f698aa15a79031"],
]);

export const internal = "\0optimizer-validation";
const helpers = `
export function __emptyString(){
  const checks=[];
  return toValidator(leaf("string",isString,void 0,checks),
    {kind:"string",options:Object.freeze({}),checks},SIZE_WORDS);
}
export function __emptyNumber(){
  const checks=[];
  return toValidator(leaf("number",isNumber$1,void 0,checks),
    {kind:"number",options:Object.freeze({}),checks},WORDS);
}`;

const names = new Map([
  ["string", "__emptyString"],
  ["number", "__emptyNumber"],
]);

/** Only visit top-level expressions with no intervening scope that could shadow the import. */
export function specializeCalls(code: string) {
  if (!code.includes("@codenhub/validation") || code.includes("\\u")) {
    return;
  }
  let body: ReturnType<typeof parseAst>["body"];
  try {
    body = parseAst(code).body;
  } catch {
    // Left unchanged, so Rolldown builds or reports the module as it would without this step.
    return;
  }
  const imports = new Map<string, string>();
  for (const statement of body) {
    if (statement.type !== "ImportDeclaration" || statement.source.value !== "@codenhub/validation") {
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
    code: text + code.slice(offset) + "\nimport {" + bindingsList.join() + "} from " + JSON.stringify(internal) + ";",
    calls: edits.map((edit) => edit.factory),
  };
}

/**
 * The names a library exports, when it is one module of declarations ending in a plain export list and
 * every reviewed declaration has its reviewed hash, so a facade can re-export exactly those names.
 */
export function reviewLibrary(code: string, reviewed: ReadonlyMap<string, string>) {
  const remaining = new Map(reviewed);
  const exposed: string[] = [];
  for (const statement of parseAst(code).body) {
    if (statement.type === "ExportNamedDeclaration" && !statement.source && !statement.declaration) {
      for (const { local, exported } of statement.specifiers) {
        if (exported.type !== "Identifier" || local.type !== "Identifier" || local.name !== exported.name) {
          return;
        }
        exposed.push(exported.name);
      }
    } else if (statement.type.startsWith("Export") || statement.type === "ImportDeclaration") {
      return;
    }
    const id =
      statement.type === "VariableDeclaration"
        ? statement.declarations[0].id
        : statement.type === "FunctionDeclaration"
          ? statement.id
          : undefined;
    if (
      id?.type === "Identifier" &&
      remaining.has(id.name) &&
      hash(code.slice(statement.start, statement.end)) === remaining.get(id.name)
    ) {
      remaining.delete(id.name);
    }
  }
  return remaining.size ? undefined : exposed;
}

/** Hide the private helpers behind a facade so namespace imports keep exactly their original keys. */
export async function planSpecialization(file: string) {
  const code = (await readFile(file, "utf8")).replaceAll("\r\n", "\n");
  if ([...names.values()].some((name) => code.includes(name)) || code.includes("import.meta")) {
    return;
  }
  const exposed = reviewLibrary(code, reviewed);
  if (!exposed?.includes("string") || !exposed.includes("number")) {
    return;
  }
  const calls: string[] = [];
  const plugin: Plugin = {
    name: "static-validation",
    resolveId(id) {
      return id === internal ? internal : null;
    },
    load(id) {
      if (id === internal) {
        return code + helpers;
      }
      return resolve(id) === resolve(file)
        ? "export {" + exposed.join() + "} from " + JSON.stringify(internal) + ";"
        : null;
    },
    transform(source, id) {
      if (id.startsWith("\0") || !/\.m?js$/u.test(id) || id.replaceAll("\\", "/").includes("/node_modules/")) {
        return null;
      }
      const result = specializeCalls(source);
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
