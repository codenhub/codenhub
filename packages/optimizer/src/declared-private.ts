import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { parseAst } from "rolldown/parseAst";

type Node = { type: string; [key: string]: unknown };

/** Each class's members TypeScript declares `private`, by class name. */
export type DeclaredPrivate = ReadonlyMap<string, ReadonlySet<string>>;

function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && typeof (value as Node).type === "string";
}

function memberName(member: Node): string | undefined {
  const key = (member.type === "TSParameterProperty" ? member.parameter : member.key) as Node;
  // A parameter property with a default holds its name one level down.
  const name = key.type === "AssignmentPattern" ? (key.left as Node) : key;
  return name.type === "Identifier" && !member.computed ? (name.name as string) : undefined;
}

function privateMembers(body: Node[]): Set<string> {
  const constructor = body.find((member) => member.kind === "constructor");
  const parameters = constructor ? ((constructor.value as Node).params as Node[]) : [];
  const members = [...parameters, ...body].filter(
    (member) => member.accessibility === "private" && !member.static && member !== constructor,
  );
  return new Set(members.flatMap((member) => memberName(member) ?? []));
}

function collectClasses(node: Node, found: { name: string; members: Set<string> }[], declaredName?: string): void {
  if (node.type === "ClassDeclaration" || node.type === "ClassExpression") {
    const name = ((node.id as Node | null)?.name as string | undefined) ?? declaredName;
    if (name) {
      found.push({ name, members: privateMembers((node.body as Node).body as Node[]) });
    }
  }
  const variable = node.type === "VariableDeclarator" ? ((node.id as Node).name as string | undefined) : undefined;
  for (const value of Object.values(node)) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (isNode(item)) {
        collectClasses(item, found, variable);
      }
    }
  }
}

/**
 * Reads the members TypeScript declares `private` from every source in a directory, since the build erases the
 * keyword and may ship no map back to it. A name two classes share is left out: nothing says which one a build kept.
 */
export async function readDeclaredPrivate(directory: string): Promise<DeclaredPrivate> {
  const files = (await readdir(directory, { recursive: true })).filter(
    (file) => /\.[cm]?tsx?$/u.test(file) && !/\.(?:d|spec|test)\.[cm]?tsx?$/u.test(file),
  );
  const texts = await Promise.all(
    files.map(async (file) => ({ file, text: await readFile(join(directory, file), "utf8") })),
  );
  const found: { name: string; members: Set<string> }[] = [];
  // Parsing is the slow part, so skip it when no class can have a private member.
  if (texts.some(({ text }) => /\bprivate\b/u.test(text))) {
    for (const { file, text } of texts) {
      if (/\bclass\b/u.test(text)) {
        collectClasses(parseAst(text, { lang: file.endsWith("x") ? "tsx" : "ts" }) as unknown as Node, found);
      }
    }
  }
  const names = found.map(({ name }) => name);
  return new Map(
    found
      .filter(({ name, members }) => members.size > 0 && names.indexOf(name) === names.lastIndexOf(name))
      .map(({ name, members }) => [name, members]),
  );
}
