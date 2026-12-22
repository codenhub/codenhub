import { describe, expect, it } from "vitest";

import { minify, NOT_MINIFIED } from "./minify.ts";

function missing(name: string): Error {
  return Object.assign(
    new Error(`Cannot find package '${name}' imported from /app/node_modules/frisket/dist/index.js`),
    {
      code: "ERR_MODULE_NOT_FOUND",
    },
  );
}

describe("minify", () => {
  it("minifies with the project's lightningcss", async () => {
    expect(await minify(".a{color:red}\n.b{color:red}\n")).toEqual({ css: ".a,.b{color:red}", notice: undefined });
  });

  it("returns the CSS as given, with the notice, when lightningcss is not installed", async () => {
    const css = ".a{color:red}\n";

    expect(await minify(css, undefined, () => Promise.reject(missing("lightningcss")))).toEqual({
      css,
      notice: NOT_MINIFIED,
    });
  });

  it("fails when lightningcss is installed but cannot load", async () => {
    const load = () => Promise.reject(missing("lightningcss-linux-x64-gnu"));

    await expect(minify(".a{}", undefined, load)).rejects.toThrow(
      /^cannot load lightningcss: Cannot find package 'lightningcss-linux-x64-gnu'/,
    );
  });

  // Lightning CSS writes `/app/src/a.css` back as `app/src/a.css`, which a map resolves from its own folder.
  it("keeps an absolute source's name through the map it chains", async () => {
    const map = { sources: ["/app/src/a.css"], sourcesContent: [".a{color:red}"], mappings: "AAAA" };

    expect((await minify(".a{color:red}", map)).map!.sources).toContain("/app/src/a.css");
  });

  it("fails on CSS it cannot parse, rather than dropping rules", async () => {
    await expect(minify(".a{color:red}}.b{")).rejects.toThrow(/^lightningcss cannot minify the stylesheet: /);
  });
});
