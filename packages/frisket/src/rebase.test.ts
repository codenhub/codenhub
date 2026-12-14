import path from "node:path";

import { describe, expect, it } from "vitest";

import { rebase } from "./rebase.ts";

const from = path.resolve("project/src/vendor/widgets.css");
const to = path.resolve("project/cache/frisket/0-0-widgets.css");

describe("rebase", () => {
  it("rewrites a relative @import and url() to reach the same file", () => {
    expect(rebase(`@import "./reset.css";.a{background:url(badge.svg)}`, from, to)).toBe(
      `@import "../../src/vendor/reset.css";.a{background:url(../../src/vendor/badge.svg)}`,
    );
  });

  it("keeps a quoted url() quoted", () => {
    expect(rebase(`.a{background:url('../img/a.png')}`, from, to)).toBe(`.a{background:url("../../src/img/a.png")}`);
  });

  it("leaves a path from the root, a scheme, and a fragment alone", () => {
    const css = `.a{background:url(/a.png)}.b{background:url(data:image/png;base64,AA==)}.c{filter:url(#f)}@import "https://example.com/a.css";`;

    expect(rebase(css, from, to)).toBe(css);
  });

  it("rewrites the module a CSS module's composes names", () => {
    expect(rebase(`.a{composes:b c from "./other.module.css"}.d{composes:e from global}`, from, to)).toBe(
      `.a{composes:b c from "../../src/vendor/other.module.css"}.d{composes:e from global}`,
    );
  });

  it("keeps a query and a fragment as written", () => {
    expect(rebase(`.a{background:url(icon.svg?q=/../x#a/../b)}`, from, to)).toBe(
      `.a{background:url(../../src/vendor/icon.svg?q=/../x#a/../b)}`,
    );
  });

  it("leaves a url( inside a string alone", () => {
    const css = `.a:before{content:"url(./a.png)"}`;

    expect(rebase(css, from, to)).toBe(css);
  });
});
