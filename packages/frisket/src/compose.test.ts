import { describe, expect, it } from "vitest";

import { expandCompose } from "./compose.ts";
import type { Source } from "./source.ts";

// A source that composes `btn` and `primary`, each with a rule in its own layer, as a package's would.
const RULES: Record<string, string> = {
  btn: '@layer utilities{&{padding:1rem}&:disabled,&.disabled{opacity:.5}:where(&:not(.btn,.primary)){color:gray}&[data-x="&"]{content:"&"}}',
  primary: "@layer utilities{@layer families{&{--intent:blue}}}",
};

function kit(rules: Record<string, string> = RULES): Source {
  return {
    name: "fixture-kit",
    delivery: { replaces: ["fixture-kit"] },
    isClass: (word) => word in rules,
    css: () => "",
    compose: (name) => rules[name],
  };
}

const expand = (css: string, sources: readonly Source[] = [kit()]) =>
  expandCompose(css, { file: "src/app.css", sources });

describe("expandCompose", () => {
  it("leaves a stylesheet without @compose as it is", async () => {
    const css = '/* @compose in a comment */\n.a { content: "@compose"; }\n';

    await expect(expand(css)).resolves.toBe(css);
  });

  it("writes each composed class's rules, in order, with the rule's class for &", async () => {
    await expect(expand(".btn-save {\n  @compose btn primary;\n}\n")).resolves.toBe(
      '@layer utilities{.btn-save{padding:1rem}.btn-save:disabled,.btn-save.disabled{opacity:.5}:where(.btn-save:not(.btn,.primary)){color:gray}.btn-save[data-x="&"]{content:"&"}}' +
        "@layer utilities{@layer families{.btn-save{--intent:blue}}}\n",
    );
  });

  it("keeps the declarations beside @compose in the project's rule, after the composed ones", async () => {
    await expect(expand("a{}\n.btn-save { color: red; @compose primary; margin: 0 }")).resolves.toBe(
      "a{}\n@layer utilities{@layer families{.btn-save{--intent:blue}}}.btn-save { color: red; margin: 0 }",
    );
  });

  it("reads an escaped class as the selector it is", async () => {
    await expect(expand(String.raw`.btn\:save{@compose primary}`)).resolves.toBe(
      String.raw`@layer utilities{@layer families{.btn\:save{--intent:blue}}}`,
    );
  });

  it("asks the sources in order and takes the first answer", async () => {
    const first: Source = { ...kit({ primary: "&{--first:1}" }), name: "first" };

    await expect(expand(".x{@compose primary}", [first, kit()])).resolves.toBe(".x{--first:1}");
    await expect(expand(".x{@compose btn}", [kit({}), kit({ btn: "&{a:b}" })])).resolves.toBe(".x{a:b}");
  });

  it("composes a composed class of the same stylesheet, in any order, with its own declarations", async () => {
    await expect(expand(".danger{@compose btn-save;color:red}\n.btn-save{@compose primary;margin:0}")).resolves.toBe(
      "@layer utilities{@layer families{.danger{--intent:blue}}}.danger{margin:0}.danger{color:red}\n" +
        "@layer utilities{@layer families{.btn-save{--intent:blue}}}.btn-save{margin:0}",
    );
  });

  it.each([
    [".x{@compose}", "src/app.css:1: @compose names no class"],
    [".x{@compose nope}", 'src/app.css:1: no source composes "nope"'],
    [".x{@compose md:btn}", 'src/app.css:1: @compose takes no variant, as in "md:btn"'],
    [
      "a{}\n\n.a .x{@compose btn}",
      'src/app.css:3: @compose is only allowed in a rule whose selector is one class, not ".a .x"',
    ],
    [
      ".a,.x{@compose btn}",
      'src/app.css:1: @compose is only allowed in a rule whose selector is one class, not ".a,.x"',
    ],
    ["@media print{\n.x{@compose btn}}", "src/app.css:2: @compose is only allowed in a rule at the top level"],
    [".x{&:hover{@compose btn}}", "src/app.css:1: @compose is only allowed in a rule at the top level"],
    ["@compose btn;", "src/app.css:1: @compose is only allowed in a rule at the top level"],
    [".a{@compose b}\n.b{@compose a}", "src/app.css:2: @compose forms a cycle: a, b, a"],
    [".a{@compose a}", "src/app.css:1: @compose forms a cycle: a, a"],
  ])("fails on %j", async (css, message) => {
    await expect(expand(css)).rejects.toThrow(message);
  });

  it("fails on a composed class defined twice", async () => {
    await expect(expand(".a{@compose btn}\n.a{@compose primary}")).rejects.toThrow(
      "src/app.css:2: .a is composed twice in this stylesheet",
    );
  });

  it("names the source whose compose fails or returns no CSS", async () => {
    const failing: Source = {
      ...kit(),
      compose: () => {
        throw new Error("boom");
      },
    };
    const wrong = { ...kit(), compose: () => 42 } as unknown as Source;

    await expect(expand(".x{@compose btn}", [failing])).rejects.toThrow("fixture-kit: boom");
    await expect(expand(".x{@compose btn}", [wrong])).rejects.toThrow(
      'fixture-kit: compose("btn") returned number, not CSS',
    );
  });

  it("waits for a source that composes asynchronously", async () => {
    const later: Source = { ...kit(), compose: async (name) => RULES[name] };

    await expect(expand(".x{@compose primary}", [later])).resolves.toBe(
      "@layer utilities{@layer families{.x{--intent:blue}}}",
    );
  });
});
