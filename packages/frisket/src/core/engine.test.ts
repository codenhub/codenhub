import { describe, expect, it } from "vitest";

import { NOTHING } from "../claims.ts";
import { Engine } from "./engine.ts";
import { posix } from "./paths.ts";
import { type Source, Stylesheet } from "./stylesheet.ts";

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
    const sheet = new Stylesheet("app.css", {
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
