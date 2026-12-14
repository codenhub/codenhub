import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { parseAst } from "rolldown/parseAst";

import type { Expression } from "./factor.ts";

const maps = ["supabaseErrorCodes", "supabaseErrorNames"];
const messageName = "DEVELOPER_FAULT_MESSAGE";

// Only bypass the reviewed validation of these three static string fields.
const validators = new Map([
  ["assertValidDomExceptionOnly", "6dd986067df936bc05afee0ba704201d0c168f2357ce12b1ac4c719d9cd7b06a"],
  ["freezeFeedback", "3f36be0a0cd2aabd409fa0b6a2ee98082921e19eb1672abc04c2fce872c632a2"],
  ["freezeFeedbackMap", "46c04c3d5e9ac953dd5d797f719672f9ad8f6661fe4440adcf7f7e35b9532edb"],
]);

type Statement = ReturnType<typeof parseAst>["body"][number];

function exportsName(statement: Statement, name: string) {
  return (
    statement.type === "ExportNamedDeclaration" &&
    !statement.source &&
    statement.specifiers.some(
      ({ local, exported }) =>
        local.type === "Identifier" && local.name === name && exported.type === "Identifier" && exported.name === name,
    )
  );
}

function reviewedValidator(source: string) {
  const code = source.replaceAll("\r\n", "\n");
  const body = parseAst(code).body;
  const pending = new Map(validators);
  for (const statement of body) {
    if (statement.type !== "VariableDeclaration" || statement.kind !== "const") {
      continue;
    }
    const { id } = statement.declarations[0];
    if (
      id.type === "Identifier" &&
      pending.has(id.name) &&
      createHash("sha256").update(code.slice(statement.start, statement.end)).digest("hex") === pending.get(id.name)
    ) {
      pending.delete(id.name);
    }
  }
  return !pending.size && body.some((statement) => exportsName(statement, "freezeFeedbackMap"));
}

function text(node: Expression) {
  if (node.type === "Literal" && typeof node.value === "string" && node.value.trim()) {
    return node.value;
  }
  return undefined;
}

function importedMessage(source: string) {
  const body = parseAst(source).body;
  const declaration = body[0];
  if (
    body.length !== 2 ||
    !exportsName(body[1], messageName) ||
    declaration.type !== "VariableDeclaration" ||
    declaration.kind !== "const" ||
    declaration.declarations.length !== 1
  ) {
    return;
  }
  const { id, init } = declaration.declarations[0];
  if (id.type === "Identifier" && id.name === messageName && init) {
    return text(init);
  }
}

function fields(node: Expression) {
  if (node.type !== "ObjectExpression") {
    return;
  }
  const entries = new Map<string, Expression>();
  for (const item of node.properties) {
    if (item.type !== "Property" || item.kind !== "init" || item.method || item.computed || item.shorthand) {
      return;
    }
    const key =
      item.key.type === "Identifier" ? item.key.name : item.key.type === "Literal" ? item.key.value : undefined;
    if (typeof key !== "string" || !key.trim() || key === "__proto__" || entries.has(key)) {
      return;
    }
    entries.set(key, item.value);
  }
  return entries;
}

interface Feedback {
  message: string;
  suffix: string;
  source: string;
}

function feedback(node: Expression, imported: string, shared: Map<string, Feedback>): Feedback | undefined {
  const props = fields(node);
  if (!props || props.size !== 3) {
    return;
  }
  const value = props.get("message");
  const key = props.get("messageKey");
  const owner = props.get("source");
  if (!value || !key || !owner) {
    return;
  }
  let message = text(value);
  if (value.type === "Identifier" && value.name === messageName) {
    message = imported;
  }
  if (
    value.type === "MemberExpression" &&
    !value.computed &&
    !value.optional &&
    value.object.type === "Identifier" &&
    value.property.type === "Identifier" &&
    value.property.name === "message"
  ) {
    message = shared.get(value.object.name)?.message;
  }
  const messageKey = text(key);
  const source = text(owner);
  const prefix = "error." + source + ".";
  if (!message || !source || !messageKey?.startsWith(prefix)) {
    return;
  }
  return { message, source, suffix: messageKey.slice(prefix.length) };
}

function emit(name: string, records: Map<string, Feedback>) {
  const sources = [...new Set([...records.values()].map((record) => record.source))];
  const entries = [...records].map(
    ([key, { message, suffix, source }]) =>
      JSON.stringify(key) +
      ":record(" +
      [JSON.stringify(message), JSON.stringify(suffix), sources.indexOf(source)].join() +
      ")",
  );
  // freezeFeedbackMap copies even shared input records. Allocate once per key.
  return `const sources=${JSON.stringify(sources)};
 function record(message,key,i){
   const source=sources[i];
   return Object.freeze({message,messageKey:"error."+source+"."+key,source});
 }
 export const ${name}=Object.freeze({${entries.join()}});`;
}

function readMap(init: Expression, shared: Map<string, Feedback>, message: string) {
  if (
    init.type !== "CallExpression" ||
    init.optional ||
    init.callee.type !== "Identifier" ||
    init.callee.name !== "freezeFeedbackMap" ||
    init.arguments.length !== 1
  ) {
    return;
  }
  const data = init.arguments[0];
  if (data.type !== "ObjectExpression") {
    return;
  }
  const entries = fields(data);
  if (!entries?.size) {
    return;
  }
  const records = new Map<string, Feedback>();
  for (const [key, value] of entries) {
    const record = value.type === "Identifier" ? shared.get(value.name) : feedback(value, message, shared);
    if (!record) {
      return;
    }
    records.set(key, record);
  }
  return records;
}

export async function prevalidate(file: string, code: string, split: Map<string, string>) {
  const body = parseAst(code).body;
  const imports = new Map<string, string>();
  for (const statement of body) {
    if (statement.type !== "ImportDeclaration") {
      continue;
    }
    for (const spec of statement.specifiers) {
      if (
        spec.type === "ImportSpecifier" &&
        spec.imported.type === "Identifier" &&
        spec.imported.name === spec.local.name
      ) {
        imports.set(spec.local.name, statement.source.value);
      }
    }
  }
  if (imports.get("freezeFeedbackMap") !== "../bucket.js" || imports.get(messageName) !== "./messages.js") {
    return;
  }
  const [bucket, messages] = await Promise.all([
    readFile(join(dirname(file), "../bucket.js"), "utf8"),
    readFile(join(dirname(file), "messages.js"), "utf8"),
  ]);
  const message = importedMessage(messages);
  if (!message || !reviewedValidator(bucket)) {
    return;
  }
  const shared = new Map<string, Feedback>();
  const modules = new Map(split);
  const found = new Set<string>();
  let records = 0;
  for (const statement of body) {
    if (statement.type === "ImportDeclaration") {
      continue;
    }
    // No intervening calls or mutations before both maps have been constructed.
    if (statement.type !== "VariableDeclaration" || statement.kind !== "const" || statement.declarations.length !== 1) {
      return;
    }
    const { id, init } = statement.declarations[0];
    if (id.type !== "Identifier" || !init) {
      return;
    }
    if (!maps.includes(id.name)) {
      const value = feedback(init, message, shared);
      if (!value) {
        return;
      }
      shared.set(id.name, value);
      continue;
    }
    const target = file + ".split-" + id.name + ".js";
    const values = readMap(init, shared, message);
    if (!values || !modules.has(target)) {
      return;
    }
    modules.set(target, emit(id.name, values));
    records += values.size;
    found.add(id.name);
    if (found.size === maps.length) {
      return { modules, records };
    }
  }
}
