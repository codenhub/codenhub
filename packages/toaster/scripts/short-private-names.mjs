/*
 * A bundler plugin that shortens this package's `private` member names in the built files. Minifiers
 * leave property names alone, so every long one would otherwise reach the consumer's page.
 * docs/internal/architecture.md records why the package does this and what it rejected.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const LETTERS = "abcdefghijklmnopqrstuvwxyz";

const visit = (node, onNode) => {
  if (Array.isArray(node)) {
    for (const item of node) {
      visit(item, onNode);
    }
  } else if (node && typeof node === "object") {
    if (typeof node.type === "string") {
      onNode(node);
    }
    for (const child of Object.values(node)) {
      visit(child, onNode);
    }
  }
};

const identifier = (node) => (node?.type === "Identifier" ? node : undefined);

// The `name` in `this.name`.
const thisMember = (node) =>
  node.type === "MemberExpression" && !node.computed && node.object.type === "ThisExpression"
    ? identifier(node.property)
    : undefined;

const privateDeclaration = (node) => {
  if (node.accessibility !== "private" || node.computed) {
    return undefined;
  }
  return node.type === "TSParameterProperty"
    ? identifier(node.parameter.left ?? node.parameter)
    : identifier(node.kind === "constructor" ? undefined : node.key);
};

const textOf = (node) => {
  if (node.type === "Identifier" || node.type === "PrivateIdentifier") {
    return node.name;
  }
  if (node.type === "Literal") {
    return String(node.value);
  }
  return node.type === "TemplateElement" ? node.value.cooked : undefined;
};

// A name is shortened only when the sources use it for nothing but a private member: its declaration and
// `this.<name>`. Any other identifier or string that reads the same keeps it long, since telling whether
// the two are related would take the type checker.
const planNames = (programs) => {
  const privateNames = new Set();
  const memberNames = new Set();
  const otherNames = new Set();
  for (const program of programs) {
    const members = new Set();
    visit(program, (node) => {
      const declared = privateDeclaration(node);
      const member = declared ?? thisMember(node);
      if (declared) {
        privateNames.add(declared.name);
      }
      if (member) {
        members.add(member);
        memberNames.add(member.name);
      } else if (!members.has(node)) {
        otherNames.add(textOf(node));
      }
    });
  }

  const taken = new Set([...memberNames, ...otherNames]);
  const shortNames = [...LETTERS, ...[...LETTERS].flatMap((first) => [...LETTERS].map((second) => first + second))];
  const free = shortNames.filter((name) => !taken.has(name)).values();
  const names = [...privateNames].filter((name) => !otherNames.has(name)).sort();
  return new Map(names.map((name) => [name, free.next().value]));
};

export const shortPrivateNames = (sourceDirectory) => {
  let names;
  return {
    name: "short-private-names",
    buildStart() {
      const files = readdirSync(sourceDirectory, { recursive: true }).filter(
        (file) => file.endsWith(".ts") && !file.endsWith(".test.ts"),
      );
      names = planNames(
        files.map((file) => this.parse(readFileSync(join(sourceDirectory, file), "utf8"), { lang: "ts" })),
      );
    },
    renderChunk(code, chunk, _options, { magicString }) {
      if (!/\.m?js$/.test(chunk.fileName)) {
        return null;
      }
      visit(this.parse(code), (node) => {
        const isClassMember = node.type === "MethodDefinition" || node.type === "PropertyDefinition";
        const member = isClassMember && !node.computed ? identifier(node.key) : thisMember(node);
        const short = names.get(member?.name);
        if (short) {
          magicString.overwrite(member.start, member.end, short);
        }
      });
      return { code: magicString };
    },
  };
};
