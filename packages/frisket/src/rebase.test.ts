import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { moveUrls } from "./core/rebase.ts";
import { rebase } from "./rebase.ts";
import { growth, MAX_GROWTH } from "./test-utils.ts";

const from = path.resolve("project/src/vendor/widgets.css");
const to = path.resolve("project/cache/frisket/0-0-widgets.css");

describe("rebase", () => {
  it.each([
    ["URL(logo.svg)", "url(../../src/vendor/logo.svg)"],
    [String.raw`url(small\ photo.png)`, 'url("../../src/vendor/small photo.png")'],
    [String.raw`u\72l("lo\67 o.svg")`, 'url("../../src/vendor/logo.svg")'],
    [String.raw`url(a\)b.png)`, 'url("../../src/vendor/a)b.png")'],
    [String.raw`url("a\a b.png")`, String.raw`url("../../src/vendor/a\a b.png")`],
    [String.raw`url(a.png\ )`, 'url("../../src/vendor/a.png ")'],
    ['IMAGE-SET("banner.png" 1x)', 'IMAGE-SET("../../src/vendor/banner.png" 1x)'],
    ['@IMPORT /* note */ "./base.css";', '@IMPORT /* note */ "../../src/vendor/base.css";'],
    [
      '.a{composes/**/:small from/**/"./base.module.css"}',
      '.a{composes/**/:small from/**/"../../src/vendor/base.module.css"}',
    ],
  ])("moves the CSS reference %s", (source, expected) => {
    expect(rebase(source, from, to)).toBe(expected);
  });

  it("copies decoded paths, excluding commented imports and image types", () => {
    const moved: string[] = [];
    const css = String.raw`@IMPORT /* note */ URL(./a.css);.a{background:IMAGE-SET("a\20 b.png" type("image/png"),URL(icon\).svg?v=1))}`;

    moveUrls(css, (file) => {
      moved.push(file);

      return undefined;
    });
    expect(moved).toEqual(["a b.png", "icon).svg"]);
  });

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

  it("reads a url() past a long run of whitespace in linear time", async () => {
    for (const space of [" ", "\t", "\n"]) {
      // oxlint-disable-next-line no-await-in-loop -- one kind of whitespace at a time
      const grown = await growth((scale) => {
        const spaces = space.repeat(12_500 * scale);
        const rebased = rebase(
          `.a{background:url(${spaces}badge.svg${spaces})}.b{background:url(${spaces}x}`,
          from,
          to,
        );

        expect(rebased).toBe(`.a{background:url(../../src/vendor/badge.svg)}.b{background:url(${spaces}x}`);
      });

      expect(grown).toBeLessThan(MAX_GROWTH);
    }
  }, 30_000);

  it("reads composes repeated without a semicolon in linear time", async () => {
    const grown = await growth((scale) => {
      const unread = `.a{${"composes:b from ".repeat(2500 * scale)}}`;
      const composes = "composes:b ".repeat(2500 * scale);

      expect(rebase(unread, from, to)).toBe(unread);
      expect(rebase(`.a{${composes}from "./other.module.css"}`, from, to)).toBe(
        `.a{${composes}from "../../src/vendor/other.module.css"}`,
      );
    });

    expect(grown).toBeLessThan(MAX_GROWTH);
  }, 30_000);

  it("leaves a url( inside a string alone", () => {
    const css = `.a:before{content:"url(./a.png)"}`;

    expect(rebase(css, from, to)).toBe(css);
  });

  it("rewrites each string an image-set() lists as an image, as a url() is rewritten", () => {
    expect(
      rebase(
        `.a{background-image:image-set("./s1.png" 1x,'s2.png' 2x,url(s3.png) 3x,"s4.avif" type("image/avif"))}` +
          `.b{background-image:-webkit-image-set("s1.png?v=1#a" 1x,"/s2.png" 2x,"data:image/png;base64,AA==" 3x,"#s" 4x,"https://cdn.example/s.png" 5x)}`,
        from,
        to,
      ),
    ).toBe(
      `.a{background-image:image-set("../../src/vendor/s1.png" 1x,"../../src/vendor/s2.png" 2x,url(../../src/vendor/s3.png) 3x,"../../src/vendor/s4.avif" type("image/avif"))}` +
        `.b{background-image:-webkit-image-set("../../src/vendor/s1.png?v=1#a" 1x,"/s2.png" 2x,"data:image/png;base64,AA==" 3x,"#s" 4x,"https://cdn.example/s.png" 5x)}`,
    );
  });

  it("leaves a string outside an image-set() alone, and an image-set( a string or a comment holds", () => {
    const css = `.a:before{content:"s1.png" "image-set(" "s2.png"}/* image-set( */.b:before{content:"s3.png"}.c{background:no-image-set("s4.png")}`;

    expect(rebase(css, from, to)).toBe(css);
  });

  it("leaves what a comment names alone, and reads past a quote inside one", () => {
    expect(
      rebase(
        `/* don't: .x{background:url(./gone.png)} */.a{background:url(a.png)}.b{background:url('b.png')}`,
        from,
        to,
      ),
    ).toBe(
      `/* don't: .x{background:url(./gone.png)} */.a{background:url(../../src/vendor/a.png)}.b{background:url("../../src/vendor/b.png")}`,
    );
  });

  it("reads image-set( repeated without a closing parenthesis in linear time", async () => {
    const grown = await growth((scale) => {
      const open = "image-set(".repeat(6250 * scale);
      const closed = rebase(`.a{background:${open}"a.png"}`, from, to);
      const unclosed = rebase(`.a{background:${open}`, from, to);

      // The end alone, so a failure does not print a megabyte.
      expect(closed.slice(closed.lastIndexOf("("))).toBe(`("../../src/vendor/a.png"}`);
      expect(unclosed.length).toBe(`.a{background:${open}`.length);
    });

    expect(grown).toBeLessThan(MAX_GROWTH);
  }, 30_000);
});
