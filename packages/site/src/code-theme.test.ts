import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { CODE_COLORS, codeStyleClasses } from "./code-theme.ts";

type Node = Parameters<ReturnType<typeof codeStyleClasses>["root"]>[0];

const span = (style: string, className?: string): Node => ({
  type: "element",
  tagName: "span",
  properties: className === undefined ? { style } : { style, class: className },
  children: [{ type: "text" }],
});

function transform(...children: Node[]): Node {
  const pre: Node = {
    type: "element",
    tagName: "pre",
    properties: {
      class: "astro-code github-dark-default",
      style: "background-color:#0d1117;color:#e6edf3; overflow-x: auto;",
    },
    children: [{ type: "element", tagName: "code", properties: {}, children }],
  };
  const root: Node = { type: "root", children: [pre] };
  codeStyleClasses().root(root);
  return root;
}

const pre = (root: Node) => root.children?.[0];
const tokens = (root: Node) => pre(root)?.children?.[0]?.children ?? [];

describe("codeStyleClasses", () => {
  it("leaves no style attribute, and the block keeps its classes", () => {
    const root = transform(span("color:#FF7B72"), span("color:#8B949E;font-style:italic"));

    expect(pre(root)?.properties).toEqual({ class: "astro-code github-dark-default" });
    expect(tokens(root).map((node) => node.properties)).toEqual([
      { class: "code-color-ff7b72" },
      { class: "code-color-8b949e code-italic" },
    ]);
  });

  it("adds to a class a span already has, such as Astro's unselectable diff marker", () => {
    const root = transform(span("user-select: none;", "marker"));

    expect(tokens(root)[0]?.properties).toEqual({ class: "marker code-unselectable" });
  });

  it("fails on a declaration it has no class for, rather than drop it", () => {
    expect(() => transform(span("color:#123456"))).toThrow('"color: #123456"');
    expect(() => transform(span("background-color:#0d1117"))).toThrow("code-theme.css");
  });

  it("has a rule in the stylesheet for every color", () => {
    const css = readFileSync(new URL("code-theme.css", import.meta.url), "utf8");

    for (const color of CODE_COLORS) {
      expect(css).toMatch(new RegExp(String.raw`\.code-color-${color.slice(1)}\s*\{\s*color:\s*${color};\s*\}`));
    }
  });
});
