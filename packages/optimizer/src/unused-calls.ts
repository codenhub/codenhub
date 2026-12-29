import { parseAst } from "rolldown/parseAst";

import { bundleCalls } from "./bundle.ts";

type Node = { type: string; [key: string]: unknown };

function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && typeof (value as Node).type === "string";
}

function isFunction(node: Node): boolean {
  return ["ArrowFunctionExpression", "FunctionDeclaration", "FunctionExpression"].includes(node.type);
}

function returnsValue(node: Node): boolean {
  if (node.type === "ReturnStatement") {
    return node.argument !== null;
  }
  return Object.values(node).some((value) =>
    (Array.isArray(value) ? value : [value]).some((item) => isNode(item) && !isFunction(item) && returnsValue(item)),
  );
}

// A promise or an iterator left unused means the call was made for what it does, so neither is worth a mark.
function buildsResult(node: Node): boolean {
  return isFunction(node) && !node.async && !node.generator && (Boolean(node.expression) || returnsValue(node));
}

/**
 * Names the exported functions whose call a bundler keeps when nothing uses the result, such as a schema an app
 * defines and never reads. Whether a call only builds its result is for the reader to decide: nothing here proves it.
 */
export async function findUnusedCalls(
  file: string,
  peers: readonly string[],
  names: readonly string[],
): Promise<string[]> {
  if (!names.length) {
    return [];
  }
  const { code, marker } = await bundleCalls(file, peers, names);
  const functions = new Set<string>();
  const called = new Map<string, string>();
  for (const statement of parseAst(code).body as unknown as Node[]) {
    if (statement.type === "FunctionDeclaration" && buildsResult(statement)) {
      functions.add((statement.id as Node).name as string);
    } else if (statement.type === "VariableDeclaration") {
      for (const { id, init } of statement.declarations as unknown as { id: Node; init: Node | null }[]) {
        if (init && buildsResult(init)) {
          functions.add(id.name as string);
        }
      }
    } else if (statement.type === "ExpressionStatement") {
      const { type, callee, arguments: args } = statement.expression as Node & { callee: Node; arguments: Node[] };
      const mark = type === "CallExpression" ? args[0]?.value : undefined;
      if (typeof mark === "string" && mark.startsWith(marker)) {
        called.set(names[Number(mark.slice(marker.length))], callee.name as string);
      }
    }
  }
  return [...called].filter(([, local]) => functions.has(local)).map(([name]) => name);
}
