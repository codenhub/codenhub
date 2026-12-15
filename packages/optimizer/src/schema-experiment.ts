import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import type { Plugin } from "rolldown";
import { parseAst } from "rolldown/parseAst";

import type { Expression } from "./factor.ts";
import { internal, reviewLibrary } from "./specialize.ts";

// The compiled object is objectOf evaluated for `object(shape)` with no options or checks. These hashes
// pin what that evaluation assumes: `object` passes no unknown keys or way, and `fieldFailureOf` finds
// no failure hook among no checks. Everything else the compiled code calls is called as objectOf calls it.
// A change to any of them requires a new differential check before opting back in.
const reviewed = new Map([
  ["object", "352386d5ccc9e394febcbb85a633c77d23aa1160044ee6a6967d5b13bd33b47c"],
  ["objectOf", "a72dca3bcc24a6c7e44b97964cee843201a00a1cbf0bc9ae11bffc366ab0fb42"],
  ["fieldFailureOf", "409eab31496f6202a767e6fd470ac31764359cf7e6caf60c97b67305435b3ab2"],
]);

// Module bindings the compiled object shares with objectOf, exported under private names.
const used = [
  "FAIL",
  "TYPE_WORDS",
  "accepter",
  "assertShape",
  "count",
  "isPlainObject",
  "objectOf",
  "refuseObject",
  "runOf",
  "setOwn",
  "split",
  "toValidator",
  "toolsOf",
  "under",
  "waitsOf",
];
const prefix = "__schema_";
// The specifier a rewritten module imports a compiled factory from. It carries no backslash, which would
// stop the leaf specialization from reading the module after this plugin rewrote it.
const shapes = "optimizer-schema:";

// Zero-argument leaves have no checks, so none of their runs waits. A field outside this subset, such as
// one with options, checks, a default or a validator from a variable, leaves its object uncompiled.
const leaves = new Set(["boolean", "email", "number", "string"]);
const wrappers = new Set(["nullable", "optional"]);

/** Generate one factory for an ordered key list, unrolling the synchronous path of objectOf. */
export function compileShape(keys: readonly string[]) {
  const text = JSON.stringify;
  const reads = keys.map(
    (key, i) => `const v${i} = shape[${text(key)}];
  const r${i} = runOf(v${i}, ${text("shape." + key)});
  setOwn(read, ${text(key)}, v${i});`,
  );
  const fields = keys.map(
    (key, i) => `const p${i} = Object.hasOwn(input, ${text(key)});
    const o${i} = r${i}(p${i} ? input[${text(key)}] : void 0);
    if (o${i} === FAIL) mark = under(mark, ${text(key)});
    else if (o${i} !== void 0 || p${i}) setOwn(output, ${text(key)}, o${i});`,
  );
  return `import { ${used.map((name) => prefix + name + " as " + name).join(", ")} } from ${text(internal)};
export function compiled(shape) {
  assertShape(shape);
  const read = {};
  ${reads.join("\n  ")}
  const [options, checks] = split([]);
  const { message } = options;
  const tools = toolsOf([${keys.map((_, i) => "r" + i + ", ").join("")}void 0], waitsOf(checks));
  if (tools !== void 0) throw new TypeError("A compiled object cannot wait for a property");
  const accept = accepter(checks, message);
  const run = (input) => {
    if (!isPlainObject(input)) return refuseObject(input, message);
    const start = count();
    const output = {};
    let mark = start;
    ${fields.join("\n    ")}
    return mark === start || count() === start ? accept(output) : FAIL;
  };
  run.w = tools;
  run.m = objectOf;
  return toValidator(run, {
    kind: "object",
    options,
    checks,
    shape: Object.freeze(read)
  }, TYPE_WORDS, [...Object.values(read), void 0]);
}
`;
}

/**
 * Replace the callee of each top-level `object({...})` call whose every property is in the static subset,
 * returning the rewritten module and one entry per compiled call. Nested scopes are never visited.
 */
export function compileCalls(code: string) {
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
      if (specifier.type === "ImportSpecifier" && specifier.imported.type === "Identifier") {
        imports.set(specifier.local.name, specifier.imported.name);
      }
    }
  }
  const factory = (node: Expression) =>
    node.type === "CallExpression" && !node.optional && node.callee.type === "Identifier"
      ? imports.get(node.callee.name)
      : undefined;

  // The keys of a literal shape in the order Object.keys gives them, or undefined outside the subset.
  // Integer-like keys would be reordered and `__proto__` would set the prototype, so both are refused.
  function shapeOf(node: Expression): string[] | undefined {
    if (node.type !== "CallExpression" || factory(node) !== "object" || node.arguments.length !== 1) {
      return;
    }
    const [shape] = node.arguments;
    if (shape.type !== "ObjectExpression") {
      return;
    }
    const keys: string[] = [];
    for (const property of shape.properties) {
      if (
        property.type !== "Property" ||
        property.kind !== "init" ||
        property.method ||
        property.shorthand ||
        property.computed
      ) {
        return;
      }
      const key =
        property.key.type === "Identifier"
          ? property.key.name
          : property.key.type === "Literal" && typeof property.key.value === "string"
            ? property.key.value
            : undefined;
      if (
        key === undefined ||
        key === "__proto__" ||
        /^(?:0|[1-9]\d*)$/u.test(key) ||
        keys.includes(key) ||
        !inSubset(property.value)
      ) {
        return;
      }
      keys.push(key);
    }
    return keys;
  }
  function inSubset(node: Expression): boolean {
    const name = factory(node);
    if (name === undefined || node.type !== "CallExpression") {
      return false;
    }
    const args = node.arguments;
    if (leaves.has(name)) {
      return args.length === 0;
    }
    if (wrappers.has(name)) {
      return args.length === 1 && args[0].type !== "SpreadElement" && inSubset(args[0]);
    }
    return shapeOf(node) !== undefined;
  }

  const locals = new Map<string, string>();
  const edits: { start: number; end: number; local: string }[] = [];
  function visit(node: Expression) {
    if (node.type === "CallExpression") {
      const keys = shapeOf(node);
      if (keys) {
        const id = JSON.stringify(keys);
        let local = locals.get(id);
        if (local === undefined) {
          local = "__schemaObject" + locals.size;
          while (code.includes(local)) {
            local += "_";
          }
          locals.set(id, local);
        }
        edits.push({ start: node.callee.start, end: node.callee.end, local });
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
  edits.sort((a, b) => a.start - b.start);
  let text = "";
  let offset = 0;
  for (const { start, end, local } of edits) {
    text += code.slice(offset, start) + local;
    offset = end;
  }
  const added = [...locals].map(
    ([id, local]) => `\nimport { compiled as ${local} } from ${JSON.stringify(shapes + encodeURIComponent(id))};`,
  );
  return { code: text + code.slice(offset) + added.join(""), calls: edits.map(() => "object") };
}

const declared = (code: string) => {
  const names = new Set<string>();
  for (const statement of parseAst(code).body) {
    if (statement.type === "FunctionDeclaration" && statement.id) {
      names.add(statement.id.name);
    } else if (statement.type === "VariableDeclaration") {
      for (const { id } of statement.declarations) {
        if (id.type === "Identifier") {
          names.add(id.name);
        }
      }
    }
  }
  return names;
};

/**
 * Compile static object schemas against the library's own helpers. It shares the leaf specialization's
 * facade, loads after it and transforms before it, so both plugins can run in one build in either order.
 */
export async function planSchemaCompilation(validationFile: string) {
  const code = (await readFile(validationFile, "utf8")).replaceAll("\r\n", "\n");
  if (code.includes(prefix) || code.includes("import.meta")) {
    return;
  }
  const exposed = reviewLibrary(code, reviewed);
  const names = declared(code);
  if (!exposed?.includes("object") || !used.every((name) => names.has(name))) {
    return;
  }
  const exports = `\nexport { ${used.map((name) => name + " as " + prefix + name).join(", ")} };`;
  const calls: string[] = [];
  const plugin: Plugin = {
    name: "static-validation-schemas",
    resolveId(id) {
      return id === internal ? id : id.startsWith(shapes) ? "\0" + id : null;
    },
    load: {
      order: "post",
      handler(id) {
        if (id === internal) {
          return code;
        }
        if (id.startsWith("\0" + shapes)) {
          return compileShape(JSON.parse(decodeURIComponent(id.slice(shapes.length + 1))) as string[]);
        }
        return resolve(id) === resolve(validationFile)
          ? "export {" + exposed.join() + "} from " + JSON.stringify(internal) + ";"
          : null;
      },
    },
    transform: {
      order: "pre",
      handler(source, id) {
        if (id === internal) {
          return source + exports;
        }
        if (id.startsWith("\0") || !/\.m?js$/u.test(id) || id.replaceAll("\\", "/").includes("/node_modules/")) {
          return null;
        }
        const result = compileCalls(source);
        if (result) {
          for (const call of result.calls) {
            calls.push(call);
          }
          return result.code;
        }
        return null;
      },
    },
  };
  return { plugin, calls };
}
