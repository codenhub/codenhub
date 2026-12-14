import { parseAst } from "rolldown/parseAst";

type Statement = ReturnType<typeof parseAst>["body"][number];
export type Expression = NonNullable<
  Extract<Statement, { type: "VariableDeclaration" }>["declarations"][number]["init"]
>;

interface RecordSite {
  start: number;
  end: number;
  keys: string[];
  values: string[];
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
  const values: string[] = [];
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
    if (value.type === "Literal" && typeof value.value === "string") {
      values.push(value.value);
    } else {
      collect(value, groups);
    }
  }
  if (keys.length < 2 || keys.length !== values.length) {
    return;
  }
  // Feedback with different sources typically also has different message key prefixes.
  const source = keys.indexOf("source");
  const key = JSON.stringify([keys, values[source]]);
  const group = groups.get(key) ?? [];
  group.push({ start: node.start, end: node.end, keys, values });
  groups.set(key, group);
}

/** One bounded alternative per module. Every call constructs a new ordinary object. */
export function factor(code: string) {
  // A textual collision check is sufficient only for unescaped identifiers.
  if (code.includes("\\u")) {
    return;
  }
  const groups = new Map<string, RecordSite[]>();
  for (const statement of parseAst(code).body) {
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
    });
    const body = fields.map(({ key, expression }) => JSON.stringify(key) + ":" + expression);
    helpers += "\nfunction " + name + "(" + args.join() + "){return {" + body.join() + "}}";
    for (const site of group) {
      const values = fields.flatMap(({ fixed, common }, i) =>
        fixed ? [] : [JSON.stringify(site.values[i].slice(common.length))],
      );
      edits.push({ start: site.start, end: site.end, replacement: name + "(" + values.join() + ")" });
    }
  }
  if (!edits.length) {
    return;
  }
  let result = "";
  let offset = 0;
  for (const { start, end, replacement } of edits.sort((a, b) => a.start - b.start)) {
    result += code.slice(offset, start) + replacement;
    offset = end;
  }
  return { code: result + code.slice(offset) + helpers, records: edits.length };
}
