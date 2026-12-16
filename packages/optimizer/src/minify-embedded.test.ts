import { describe, expect, it } from "vitest";

import { minifyEmbedded } from "./minify-embedded.ts";

describe("minifyEmbedded", () => {
  it("minifies multi-line embedded CSS template literals while preserving strings and calc spacing", () => {
    const source = [
      "export const CSS = `",
      "  /* panel theme */",
      "  :host {",
      "    --bg: #ffffff;",
      "    width: calc(100% - 2rem);",
      '    content: "keep  spaces:  { here }";',
      "  }",
      "  .panel > .header {",
      "    display: flex;",
      "    gap: 0.5rem;",
      "  }",
      "`;",
    ].join("\n");

    const result = minifyEmbedded(source);
    expect(result).toBeDefined();
    expect(result!.names).toEqual(["CSS"]);
    expect(result!.records).toBe(1);
    expect(result!.code).not.toContain("/* panel theme */");
    expect(result!.code).toContain("calc(100% - 2rem)");
    expect(result!.code).toContain('"keep  spaces:  { here }"');
    expect(result!.code).toContain(".panel>.header{display:flex;gap:0.5rem}");
  });

  it("minifies multi-line embedded inline JS scripts and validates syntax", () => {
    const source = [
      "export const RUNTIME = `",
      "  (() => {",
      "    // redirect helper",
      '    const key = "keep  spaces";',
      "    const target = globalThis.location && globalThis.location.pathname;",
      "    if (target && key) {",
      "      return target;",
      "    }",
      "  })();",
      "`;",
    ].join("\n");

    const result = minifyEmbedded(source);
    expect(result).toBeDefined();
    expect(result!.names).toEqual(["RUNTIME"]);
    expect(result!.code).not.toContain("// redirect helper");
    expect(result!.code).toContain('"keep  spaces"');
    expect(result!.code.length).toBeLessThan(source.length - 32);
  });

  it("skips short strings, tagged templates, and ordinary prose", () => {
    const source = [
      "export const SHORT = `.a { color: red; }`;",
      "export const TAGGED = css`\n  .a { color: red; }\n  .b { display: block; }\n  .c { margin: 0; }\n`;",
      "export const PROSE = `\n  This is a long multi-line help message for users.\n  It explains how the command works in plain English.\n  Nothing here is CSS or JavaScript code at all.\n`;",
    ].join("\n");

    expect(minifyEmbedded(source)).toBeUndefined();
  });

  it("preserves CSS descendant pseudo-selectors, custom property spaces, and JS ASI newlines", () => {
    const cssSource = [
      "export const STYLES = `",
      "  /* long stylesheet comment to exceed the minimum savings threshold cleanly */",
      "  .panel :hover { color: red; }",
      "  .panel :not(.active) { opacity: 0.5; }",
      "  .panel ::before { --flag:  ; content: ''; }",
      "`;",
    ].join("\n");
    const cssResult = minifyEmbedded(cssSource);
    expect(cssResult).toBeDefined();
    expect(cssResult!.code).toContain(".panel :hover{color:red}");
    expect(cssResult!.code).toContain(".panel :not(.active){opacity:0.5}");
    expect(cssResult!.code).toContain(".panel ::before{--flag: ;content:''}");

    const jsSource = [
      "export const SCRIPT = `",
      "  (() => {",
      "    // padding comment exceeding thirty two bytes when stripped from this inline script",
      "    const value = 1;",
      "    return",
      "    value;",
      "  })();",
      "`;",
    ].join("\n");
    const jsResult = minifyEmbedded(jsSource);
    expect(jsResult).toBeDefined();
    expect(jsResult!.code).toMatch(/return\nvalue/u);
  });
});
