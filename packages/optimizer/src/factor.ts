import { parseAst } from "rolldown/parseAst";

type Statement = ReturnType<typeof parseAst>["body"][number];
export type Expression = NonNullable<
  Extract<Statement, { type: "VariableDeclaration" }>["declarations"][number]["init"]
>;

type Primitive = string | number | boolean | null;

interface RecordSite {
  start: number;
  end: number;
  keys: string[];
  values: Primitive[];
}

function primitive(node: Expression): Primitive | undefined {
  if (node.type === "Literal") {
    const { value } = node;
    if ("regex" in node && node.regex) {
      return undefined;
    }
    if (typeof value === "string" || typeof value === "boolean") {
      return value;
    }
    if (typeof value === "number") {
      return Number.isFinite(value) && !Object.is(value, -0) ? value : undefined;
    }
    return value === null && node.raw === "null" ? null : undefined;
  }
  if (node.type === "UnaryExpression" && node.operator === "-" && node.argument.type === "Literal") {
    const value = primitive(node.argument);
    return typeof value === "number" && value !== 0 ? -value : undefined;
  }
  return undefined;
}

function prefix(values: string[]) {
  let common = values[0];
  for (const value of values) {
    let length = 0;
    while (length < common.length && common[length] === value[length]) {
      length++;
    }
    common = common.slice(0, length);
  }
  return common;
}

/** Only descend through static data. Never move expressions or evaluate a property access. */
function collect(node: Expression, groups: Map<string, RecordSite[]>) {
  if (node.type === "ArrayExpression") {
    for (const item of node.elements) {
      if (item && item.type !== "SpreadElement") {
        collect(item, groups);
      }
    }
    return;
  }
  if (node.type !== "ObjectExpression") {
    return;
  }
  const keys: string[] = [];
  const values: Primitive[] = [];
  for (const property of node.properties) {
    if (property.type !== "Property" || property.computed || property.kind !== "init" || property.method) {
      return;
    }
    const { key, value } = property;
    const name = key.type === "Identifier" ? key.name : key.type === "Literal" ? key.value : undefined;
    if (typeof name !== "string" || name === "__proto__" || keys.includes(name)) {
      return;
    }
    keys.push(name);
    const literal = primitive(value);
    if (literal !== undefined) {
      values.push(literal);
    } else {
      collect(value, groups);
    }
  }
  if (keys.length < 2 || keys.length !== values.length) {
    return;
  }
  // Feedback with different sources typically also has different message key prefixes.
  const source = keys.indexOf("source");
  const key = JSON.stringify([keys, source === -1 ? undefined : values[source]]);
  const group = groups.get(key) ?? [];
  group.push({ start: node.start, end: node.end, keys, values });
  groups.set(key, group);
}

// Pure literal data cannot throw or run side effects at load.
function isPureLiteral(node: Expression): boolean {
  if (primitive(node) !== undefined) {
    return true;
  }
  if (node.type === "ArrayExpression") {
    return node.elements.every((item) => item !== null && item.type !== "SpreadElement" && isPureLiteral(item));
  }
  if (node.type === "ObjectExpression") {
    return node.properties.every(
      (property) =>
        property.type === "Property" &&
        !property.computed &&
        property.kind === "init" &&
        !property.method &&
        isPureLiteral(property.value),
    );
  }
  return false;
}

/** One bounded alternative per module. Every call constructs a new ordinary object. */
export function factor(code: string, statements?: Statement[]) {
  // A textual collision check is sufficient only for unescaped identifiers.
  if (code.includes("\\u")) {
    return;
  }
  const groups = new Map<string, RecordSite[]>();
  const pureInits: { start: number; end: number }[] = [];
  for (const statement of statements ?? parseAst(code).body) {
    const variable = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
    if (variable?.type !== "VariableDeclaration" || variable.kind !== "const") {
      continue;
    }
    for (const { init } of variable.declarations) {
      if (init?.type === "CallExpression" && init.callee.type === "Identifier" && init.arguments.length === 1) {
        const data = init.arguments[0];
        if (data.type !== "SpreadElement") {
          collect(data, groups);
        }
      } else if (init) {
        if (isPureLiteral(init)) {
          pureInits.push({ start: init.start, end: init.end });
        }
        collect(init, groups);
      }
    }
  }
  const edits: { start: number; end: number; replacement: string }[] = [];
  let helpers = "";
  let index = 0;
  for (const group of groups.values()) {
    if (group.length < 2) {
      continue;
    }
    let name;
    do {
      name = "__record" + index++;
    } while (code.includes(name));
    const args: string[] = [];
    const fields = group[0].keys.map((key, i) => {
      const values = group.map((site) => site.values[i]);
      const allStrings = values.every((value): value is string => typeof value === "string");
      if (allStrings) {
        const common = prefix(values);
        const fixed = values.every((value) => value === common);
        if (!fixed) {
          args.push("v" + i);
        }
        return {
          key,
          common,
          fixed,
          expression: fixed ? JSON.stringify(common) : (common ? JSON.stringify(common) + "+" : "") + "v" + i,
        };
      }
      const fixed = values.every((value) => value === values[0]);
      if (!fixed) {
        args.push("v" + i);
      }
      return {
        key,
        common: undefined as string | undefined,
        fixed,
        expression: fixed ? JSON.stringify(values[0]) : "v" + i,
      };
    });
    const body = fields.map(({ key, expression }) => JSON.stringify(key) + ":" + expression);
    helpers += "\nfunction " + name + "(" + args.join() + "){return {" + body.join() + "}}";
    for (const site of group) {
      const values = fields.flatMap(({ fixed, common }, i) => {
        if (fixed) {
          return [];
        }
        const value = site.values[i];
        return [JSON.stringify(common !== undefined && typeof value === "string" ? value.slice(common.length) : value)];
      });
      edits.push({ start: site.start, end: site.end, replacement: name + "(" + values.join() + ")" });
    }
  }
  if (!edits.length) {
    return;
  }
  // Wrap a factored pure-literal initializer once in a pure IIFE so bundlers drop it when unused
  // and inline the IIFE without leaving per-call purity comments when kept.
  const wrappers: { start: number; end: number; replacement: string }[] = [];
  for (const init of pureInits) {
    if (edits.some((edit) => edit.start >= init.start && edit.end <= init.end)) {
      wrappers.push({ start: init.start, end: init.start, replacement: "/* @__PURE__ */ (() => (" });
      wrappers.push({ start: init.end, end: init.end, replacement: "))()" });
    }
  }
  const allEdits = [...edits, ...wrappers].sort((a, b) => a.start - b.start || a.end - b.end);
  let result = "";
  let offset = 0;
  for (const { start, end, replacement } of allEdits) {
    result += code.slice(offset, start) + replacement;
    offset = end;
  }
  return { code: result + code.slice(offset) + helpers, records: edits.length };
}
