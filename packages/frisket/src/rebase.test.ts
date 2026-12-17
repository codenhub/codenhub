import fs from "node:fs";
import os from "node:os";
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

  it("leaves an @import of a package alone, and rewrites one of a file beside the stylesheet", () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "frisket-rebase-"));
    const sheet = path.join(folder, "src", "app.css");

    fs.mkdirSync(path.dirname(sheet));
    fs.writeFileSync(path.join(folder, "src", "theme.css"), "");

    try {
      expect(
        rebase(
          `@import "tailwindcss";@import "bootstrap/dist/css/bootstrap-grid.css";@import "theme.css";` +
            `@import url("bootstrap/dist/css/bootstrap-grid.css");@import url(bootstrap/dist/css/bootstrap-grid.css);@import url(theme.css);` +
            `@import "theme";`,
          sheet,
          path.join(folder, "cache", "app.css"),
        ),
      ).toBe(
        `@import "tailwindcss";@import "bootstrap/dist/css/bootstrap-grid.css";@import "../src/theme.css";` +
          `@import url("bootstrap/dist/css/bootstrap-grid.css");@import url(bootstrap/dist/css/bootstrap-grid.css);@import url(../src/theme.css);` +
          `@import "../src/theme";`,
      );
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });

  it("drops the source map comment, whose map no longer matches the copy", () => {
    expect(rebase(`.a{color:red}\n/*# sourceMappingURL=bootstrap.css.map */`, from, to)).toBe(`.a{color:red}\n`);
  });

  it("reads a url() past a long run of whitespace in linear time", () => {
    for (const space of [" ", "\t", "\n"]) {
      const spaces = space.repeat(200_000);
      const start = performance.now();
      const rebased = rebase(`.a{background:url(${spaces}badge.svg${spaces})}.b{background:url(${spaces}x}`, from, to);

      expect(performance.now() - start).toBeLessThan(1000);
      expect(rebased).toBe(`.a{background:url(../../src/vendor/badge.svg)}.b{background:url(${spaces}x}`);
    }
  }, 10_000);

  it("reads composes repeated without a semicolon in linear time", () => {
    const unread = `.a{${"composes:b from ".repeat(40_000)}}`;
    const composes = "composes:b ".repeat(40_000);
    const start = performance.now();

    expect(rebase(unread, from, to)).toBe(unread);
    expect(rebase(`.a{${composes}from "./other.module.css"}`, from, to)).toBe(
      `.a{${composes}from "../../src/vendor/other.module.css"}`,
    );
    expect(performance.now() - start).toBeLessThan(1000);
  }, 10_000);

  it("leaves a url( inside a string alone", () => {
    const css = `.a:before{content:"url(./a.png)"}`;

    expect(rebase(css, from, to)).toBe(css);
  });
});
