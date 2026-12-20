import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import postcss, { type ChildNode, type Container } from "postcss";
import { compile } from "tailwindcss";
import { describe, expect, it } from "vitest";

import * as syntax from "./syntax/index.ts";
import { hasNested, type Node, parse, serialize } from "./tree.ts";

/* The parser is hand-written, so it is checked against PostCSS on stylesheets
   projects ship: both must find the same rules and at-rules, nested ones
   included, with the same selectors and preludes, and writing the tree back
   must give the same bytes. */

const require = createRequire(import.meta.url);

// What both parsers find, without declarations or comments: a rule's selector or an at-rule's prelude, and what it holds.
interface Outline {
  readonly head: string;
  readonly children?: readonly Outline[];
}

// The at-rules whose body `parse` keeps whole, so only their prelude is compared.
const KEPT_WHOLE = /^@(?:keyframes|-webkit-keyframes|font-face|property|page|counter-style|font-feature-values)\b/i;

const squeeze = (text: string) =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s+/g, " ")
    .replace(/\s*([(),:>+~])\s*/g, "$1")
    .trim();

function ours(nodes: readonly Node[]): Outline[] {
  return nodes.flatMap((node): Outline[] => {
    if (node.kind === "statement") {
      const text = node.text.trim();

      return text.startsWith("@") ? [{ head: squeeze(text.replace(/;$/, "")) }] : [];
    }
    if (node.kind === "group") {
      return [{ head: squeeze(node.prelude), children: ours(node.children) }];
    }

    const head = squeeze(node.prelude);

    if (KEPT_WHOLE.test(head)) {
      return [{ head }];
    }

    return [{ head, children: hasNested(node.body) ? ours(parse(node.body)) : [] }];
  });
}

function theirs(container: Container): Outline[] {
  return (container.nodes ?? []).flatMap((node: ChildNode): Outline[] => {
    if (node.type === "rule") {
      return [{ head: squeeze(node.selector), children: theirs(node) }];
    }
    if (node.type === "atrule") {
      const head = squeeze(`@${node.name}${node.raws.afterName ?? " "}${node.params}`);

      if (node.nodes === undefined) {
        return [{ head }];
      }

      return [{ head, children: KEPT_WHOLE.test(head) ? undefined : theirs(node) }].map((outline) =>
        outline.children === undefined ? { head } : outline,
      );
    }

    return [];
  });
}

async function tailwindOutput(): Promise<string> {
  const root = path.dirname(require.resolve("tailwindcss/package.json"));
  const compiler = await compile(`@import "tailwindcss";`, {
    base: root,
    loadStylesheet: async (id, base) => {
      const file = id === "tailwindcss" ? path.join(root, "index.css") : path.resolve(base, id);

      return { path: file, base: path.dirname(file), content: fs.readFileSync(file, "utf8") };
    },
  });

  return compiler.build([
    "flex",
    "md:grid",
    "w-1/2",
    "hover:bg-red-500",
    "focus-visible:outline-2",
    "dark:text-white",
    "[&>*]:p-2",
    "group-hover:opacity-50",
    "peer-checked:block",
    "has-[:checked]:ring-2",
    "supports-[display:grid]:grid",
    "motion-safe:animate-spin",
    "starting:opacity-0",
    "@container",
    "@md:flex",
    "before:content-['{}']",
    "bg-[url(/a.png)]",
    "rotate-45",
    "shadow-lg",
    "backdrop-blur",
  ]);
}

// The constructs a hand-written stylesheet holds that the shipped ones may not.
const EDGES = `@charset "utf-8";
@import url("a.css") layer(base) supports(display: grid);
@layer base, components;
.a{content:"};{";background:url(a}b.png)}
.b{mask:url(data:image/svg+xml,<svg>{</svg>)}
.c{--json:{"a":1};--empty: ;color:red}
.d{&:hover{color:blue}.e &{color:green}@media (width>1px){&{color:red}}}
@container card (min-width: 20rem){.f{display:grid}}
@scope (.card) to (.content){img{border:0}}
@starting-style{.g{opacity:0}}
@supports selector(:has(a)){.h:has(> img){display:flex}}
@property --x{syntax:"<length>";inherits:false;initial-value:0}
@font-face{font-family:A;unicode-range:U+0000-00FF}
.\\32 xl\\:p-4,.w-1\\/2{padding:1rem}
`;

describe("the parser against PostCSS", () => {
  it.each([
    ["Bootstrap", () => fs.readFileSync(require.resolve("bootstrap/dist/css/bootstrap.css"), "utf8")],
    ["Bulma", () => fs.readFileSync(require.resolve("bulma/css/bulma.css"), "utf8")],
    ["Tailwind CSS's output", tailwindOutput],
    ["a stylesheet of edge cases", () => EDGES],
  ])("finds the rules and at-rules PostCSS finds in %s, and writes it back byte for byte", async (_name, load) => {
    const css = await load();
    const tree = parse(css);

    const outline = ours(tree);

    expect(outline.length).toBeGreaterThan(5);
    expect(serialize(tree)).toBe(css);
    expect(syntax.serialize(syntax.parse(css))).toBe(css);
    expect(outline).toEqual(theirs(postcss.parse(css)));
  });
});
