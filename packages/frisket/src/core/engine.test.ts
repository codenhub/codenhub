import { describe, expect, it } from "vitest";

import { NOTHING } from "./claims.ts";
import { Engine } from "./engine.ts";
import { posix } from "./paths.ts";
import { type Source, CssFile } from "./stylesheet.ts";

const HOST = { paths: posix, realPath: (file: string) => posix.resolve(file), fileOf: () => undefined };

// A package's source that writes the same rules, two of them for `nav`, for each import it replaces.
const kit: Source = {
  name: "kit",
  delivery: { replaces: ["kit/a.css", "kit/b.css"] },
  isClass: (word) => word === "k-btn",
  css: () => ".k-btn{padding:0}nav a{color:red}nav b{color:blue}",
};

async function engineOf(sources: readonly Source[]): Promise<Engine> {
  const engine = new Engine({ sources, keep: NOTHING, kinds: new Set(), host: HOST });

  await engine.load();
  engine.use({ classes: new Set(["k-btn", "card"]), names: new Set(), modules: new Map(), built: new Map() });

  return engine;
}

describe("Engine", () => {
  it("reports what a source drops once, however many of its imports it writes", async () => {
    const engine = await engineOf([kit]);
    const { report } = await engine.emit(
      [
        { source: kit, entry: "kit/a.css" },
        { source: kit, entry: "kit/b.css" },
      ],
      { isNoting: true },
    );

    expect(report.selectors).toEqual([
      { source: "kit", selector: "nav a", missing: ["nav", "a"] },
      { source: "kit", selector: "nav b", missing: ["nav", "b"] },
    ]);
  });

  it("reports each rule a source drops, though two rules share a selector", async () => {
    const twice: Source = { ...kit, css: () => "nav a{color:red}nav a{margin:0}" };
    const engine = await engineOf([twice]);
    const { report } = await engine.emit([{ source: twice, entry: "kit/a.css" }], { isNoting: true });

    expect(report.selectors.map(({ selector }) => selector)).toEqual(["nav a", "nav a"]);
  });

  it("reports in the order of sources and returns the CSS in the order of the targets", async () => {
    const sheet = new CssFile("app.css", {
      resolved: "/app.css",
      readText: () => ".card{margin:0}.gone{margin:1px}",
      paths: posix,
    });
    const engine = await engineOf([sheet, kit]);
    const { outputs, report } = await engine.emit([{ source: kit, entry: "kit/a.css" }, { source: sheet }], {
      isNoting: true,
    });

    expect(report.selectors.map(({ source }) => source)).toEqual(["app.css", "kit", "kit"]);
    expect(outputs.map(({ css }) => css)).toEqual([".k-btn{padding:0}", ".card{margin:0}"]);
  });

  it("emits nothing for a target whose source fails, failing on the first in the order of sources", async () => {
    const broken = (name: string): Source => ({
      name,
      delivery: { replaces: [name] },
      isClass: () => false,
      css: () => {
        throw new Error("no CSS");
      },
    });
    const first = broken("first");
    const second = broken("second");
    const engine = await engineOf([first, second]);

    await expect(engine.emit([{ source: second }, { source: first }])).rejects.toThrow(/^first: /);
  });
});

function sheetOf(name: string, css: string): CssFile {
  return new CssFile(name, { resolved: `/${name}`, readText: () => css, paths: posix });
}

/* Counted rather than timed, so a slow machine fails neither: what grows with the stylesheets
   times the words, or times the stylesheets, takes most of a build of a few thousand. */
describe("a project of many stylesheets", () => {
  const COUNT = 40;
  const names = Array.from({ length: COUNT }, (_, index) => `c${index}`);

  it("finds the stylesheets that define a word without asking each one", async () => {
    let asked = 0;
    const sheets = names.map((name) => {
      const sheet = sheetOf(`${name}.css`, `.${name}{margin:0}`);
      const { isClass } = sheet;

      Object.defineProperty(sheet, "isClass", {
        value: (word: string) => {
          asked += 1;

          return isClass(word);
        },
      });

      return sheet;
    });
    const { claims } = await engineOf(sheets);

    expect(names.map((name) => claims.claimants(name))).toEqual(sheets.map((sheet) => [sheet]));
    expect(claims.claimants("absent")).toEqual([]);
    expect(asked).toBe(0);
  });

  it("reads the presets' variants as often for many stylesheets as for one", async () => {
    const readsFor = async (sheets: readonly CssFile[]): Promise<number> => {
      let reads = 0;
      const preset: Source = {
        ...kit,
        get variants() {
          reads += 1;

          return { md: "@media (min-width:48rem){$s{$b}}" };
        },
      };

      await new Engine({ sources: [preset, ...sheets], keep: NOTHING, kinds: new Set(), host: HOST }).load();

      return reads;
    };
    const sheets = names.map((name) => sheetOf(`${name}.css`, `.${name}{margin:0}`));

    expect(await readsFor(sheets)).toBe(await readsFor(sheets.slice(0, 1)));
  });

  it("gives a word every source that claims it, in the order of sources", async () => {
    const first = sheetOf("first.css", ".k-btn{margin:0}");
    const last = sheetOf("last.css", ".k-btn{margin:1px}");
    const { claims } = await engineOf([first, kit, last]);

    expect(claims.claimants("k-btn")).toEqual([first, kit, last]);
  });

  it("gives a composed class under stacked variants the stylesheet that composes it", async () => {
    const preset: Source = {
      ...kit,
      variants: { md: "@media (min-width:48rem){$s{$b}}", hover: "$s:hover{$b}" },
      compose: (name) => (name === "k-btn" ? "&{padding:0}" : undefined),
    };
    const app = sheetOf("app.css", ".btn-save{@compose k-btn}");
    const { claims } = await engineOf([preset, sheetOf("other.css", ".other{margin:0}"), app]);

    expect(claims.claimants("md:btn-save")).toEqual([app]);
    expect(claims.claimants("md:hover:btn-save")).toEqual([app]);
  });

  it("forgets a stylesheet's classes once it is updated", async () => {
    const app = sheetOf("app.css", ".old{margin:0}");
    const engine = await engineOf([app]);

    expect(engine.claims.claimants("old")).toEqual([app]);
    await engine.update(app, { text: ".new{margin:0}" });
    expect(engine.claims.claimants("old")).toEqual([]);
    expect(engine.claims.claimants("new")).toEqual([app]);
  });
});
