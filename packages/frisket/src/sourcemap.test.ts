import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { build } from "./build.ts";
import { run } from "./command.ts";
import { css as cssFile } from "./source.ts";

/* Source maps for the command's output and `build()`. The map is read back
   here with a decoder of its own, so a test fails when the writer and the
   reader agree on a wrong encoding. */

interface SourceMap {
  readonly version: number;
  readonly file?: string;
  readonly sources: readonly string[];
  readonly sourcesContent?: readonly string[];
  readonly mappings: string;
  readonly x_frisket?: unknown;
}

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

// Each generated line's segments, each as its fields with the deltas summed.
function decode(mappings: string): number[][][] {
  const state = [0, 0, 0, 0];

  return mappings.split(";").map((line) => {
    state[0] = 0;

    return line
      .split(",")
      .filter((segment) => segment !== "")
      .map((segment) => {
        const fields: number[] = [];
        let value = 0;
        let shift = 0;

        for (const char of segment) {
          const digit = BASE64.indexOf(char);

          value += (digit & 31) << shift;
          shift += 5;
          if ((digit & 32) === 0) {
            fields.push(value & 1 ? -(value >>> 1) : value >>> 1);
            value = 0;
            shift = 0;
          }
        }

        return fields.map((field, index) => (state[index]! += field));
      });
  });
}

/* Where the first `needle` in `css` comes from, as a browser's developer tools
   read the map: the file and its one-based line, or nothing for CSS no file wrote. */
function originOf(css: string, map: SourceMap, needle: string): { source: string; line: number } | undefined {
  const offset = css.indexOf(needle);

  expect(offset, `${needle} in the output`).toBeGreaterThanOrEqual(0);

  const before = css.slice(0, offset).split("\n");
  const line = before.length - 1;
  const column = before.at(-1)!.length;
  const segment = decode(map.mappings)[line]?.findLast(([at]) => at! <= column);

  return segment === undefined || segment.length < 4
    ? undefined
    : { source: map.sources[segment[1]!]!, line: segment[2]! + 1 };
}

const PRESET = { name: "kit", delivery: { replaces: ["kit"] }, rules: [{ name: "btn", css: "color:navy" }] };

let root: string;
let project: string;
let stdout: string[];
let stderr: string[];

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "frisket-map-"));
  project = path.join(root, "project");
  await mkdir(path.join(project, "src"), { recursive: true });
  await writeFile(path.join(project, "page.html"), '<b class="btn card note">');
  await writeFile(
    path.join(project, "src", "app.css"),
    ".card{color:red}\n\n.gone{color:blue}\n\n.note{color:green}\n",
  );
  stdout = [];
  stderr = [];
});

afterEach(async () => {
  await rm(root, { force: true, recursive: true });
});

function command(...argv: string[]): Promise<number> {
  return run(argv, {
    cwd: project,
    nodeVersion: process.versions.node,
    stdout: (line) => stdout.push(line),
    stderr: (line) => stderr.push(line),
  });
}

const app = () => cssFile(path.join(project, "src", "app.css"));
const files = [{ path: "page.html", text: '<b class="btn card note">' }];

describe("build() with sourceMap", () => {
  it("returns no map without sourceMap, and writes no comment", async () => {
    const result = await build({ stylesheets: [app()] }, { cwd: project, files, minify: false });

    expect(result.map).toBeUndefined();
    expect(result.css).not.toContain("sourceMappingURL");
  });

  it("maps each rule to its line in the stylesheet, past the rules the trim removed", async () => {
    const { css, map } = await build(
      { stylesheets: [app()], sourceMap: true },
      { cwd: project, files, minify: false, output: "dist/app.css" },
    );

    expect(map).toMatchObject({ version: 3, file: "app.css", sources: ["../src/app.css"] });
    expect(map!.sourcesContent).toEqual([await readFile(path.join(project, "src", "app.css"), "utf8")]);
    expect(originOf(css, map!, ".card")).toEqual({ source: "../src/app.css", line: 1 });
    expect(originOf(css, map!, ".note")).toEqual({ source: "../src/app.css", line: 5 });
    expect(originOf(css, map!, "color: green")).toEqual({ source: "../src/app.css", line: 5 });
    expect(css.endsWith("\n/*# sourceMappingURL=app.css.map */")).toBe(true);
  });

  it("names each source from the working directory, with no comment, when there is no output", async () => {
    const { css, map } = await build({ stylesheets: [app()], sourceMap: true }, { cwd: project, files, minify: false });

    expect(map!.sources).toEqual(["src/app.css"]);
    expect(map!.file).toBeUndefined();
    expect(css).not.toContain("sourceMappingURL");
  });

  it("maps through Lightning CSS's minify, naming only the stylesheets", async () => {
    const { css, map } = await build(
      { stylesheets: [app()], sourceMap: true },
      { cwd: project, files, output: "app.css" },
    );

    expect(css).toContain(".card{color:red}.note{color:green}");
    expect(map!.sources).toEqual(["src/app.css"]);
    expect(originOf(css, map!, ".card")).toEqual({ source: "src/app.css", line: 1 });
    expect(originOf(css, map!, ".note")).toEqual({ source: "src/app.css", line: 5 });
  });

  it("leaves a preset's rules unmapped, since no file wrote them", async () => {
    const { css, map } = await build(
      { presets: [PRESET], stylesheets: [app()], sourceMap: true },
      { cwd: project, files, minify: false },
    );

    expect(css).toContain(".btn");
    expect(originOf(css, map!, ".btn")).toBeUndefined();
    expect(originOf(css, map!, ".note")).toEqual({ source: "src/app.css", line: 5 });
  });

  it("leaves a preset's rules unmapped through Lightning CSS's minify too", async () => {
    const { css, map } = await build(
      { presets: [PRESET], stylesheets: [app()], sourceMap: true },
      { cwd: project, files, output: "app.css" },
    );

    expect(map!.sources).toEqual(["src/app.css"]);
    expect(originOf(css, map!, ".btn")).toBeUndefined();
    expect(originOf(css, map!, ".note")).toEqual({ source: "src/app.css", line: 5 });
  });

  it("maps a rule a bundle writes to the file it came from", async () => {
    await writeFile(path.join(project, "src", "app.css"), '@import "./base.css";\n.card{color:red}\n');
    await writeFile(path.join(project, "src", "base.css"), "/* reset */\n\n.note{background:url(./dot.png)}\n");

    const { css, map } = await build(
      { stylesheets: [app()], sourceMap: true, bundle: true },
      { cwd: project, files, minify: false, output: "dist/app.css" },
    );

    // In the order the output first draws on each.
    expect(map!.sources).toEqual(["../src/base.css", "../src/app.css"]);
    expect(originOf(css, map!, ".note")).toEqual({ source: "../src/base.css", line: 3 });
    expect(originOf(css, map!, ".card")).toEqual({ source: "../src/app.css", line: 2 });
  });

  it("reads no classes from the map beside the output when content matches it", async () => {
    await mkdir(path.join(project, "dist"));
    await writeFile(
      path.join(project, "dist", "app.css.map"),
      JSON.stringify({ sourcesContent: ['<b class="gone">'] }),
    );

    const { css } = await build(
      { stylesheets: [app()], sourceMap: true },
      { cwd: project, content: ["**/*.{html,map}"], output: "dist/app.css", minify: false },
    );

    expect(css).not.toContain(".gone");
  });

  it("maps a rule @compose wrote to the rule that asked for it", async () => {
    await writeFile(path.join(project, "src", "app.css"), ".card{color:red}\n\n.save{@compose btn}\n");
    await writeFile(path.join(project, "page.html"), '<b class="card save">');

    const { css, map } = await build(
      { presets: [PRESET], stylesheets: [app()], sourceMap: true },
      { cwd: project, files: [{ path: "page.html", text: '<b class="card save">' }], minify: false },
    );

    expect(originOf(css, map!, ".save")).toEqual({ source: "src/app.css", line: 3 });
    expect(originOf(css, map!, "color: navy")).toEqual({ source: "src/app.css", line: 3 });
  });

  it("refuses a sourceMap that is not true or false", async () => {
    await expect(build({ stylesheets: [app()], sourceMap: "yes" as never }, { cwd: project, files })).rejects.toThrow(
      "build(): sourceMap is not true or false; write sourceMap: true to write a source map beside the output.",
    );
  });
});

describe("frisket build --source-map", () => {
  it("writes the map beside the output, which names it, with the stylesheets named from the map", async () => {
    expect(await command("build", "src/app.css", "--content", "page.html", "-o", "dist/app.css", "--source-map")).toBe(
      0,
    );

    const css = await readFile(path.join(project, "dist", "app.css"), "utf8");
    const map = JSON.parse(await readFile(path.join(project, "dist", "app.css.map"), "utf8")) as SourceMap;

    expect(css.endsWith("\n/*# sourceMappingURL=app.css.map */")).toBe(true);
    expect(map).toMatchObject({ version: 3, file: "app.css", sources: ["../src/app.css"] });
    expect(originOf(css, map, ".note")).toEqual({ source: "../src/app.css", line: 5 });
    expect(stdout[0]).toMatch(/dist\/app\.css \d+ bytes$/);
  });

  it("writes the map for sourceMap: true in the config", async () => {
    await writeFile(
      path.join(project, "frisket.config.mjs"),
      'export default { stylesheets: ["src/app.css"], content: ["page.html"], output: "app.css", sourceMap: true };\n',
    );

    expect(await command("build", "--no-minify")).toBe(0);

    const map = JSON.parse(await readFile(path.join(project, "app.css.map"), "utf8")) as SourceMap;

    expect(map.sources).toEqual(["src/app.css"]);
  });

  it("writes no map without it", async () => {
    expect(await command("build", "src/app.css", "--content", "page.html", "-o", "app.css")).toBe(0);
    await expect(readFile(path.join(project, "app.css.map"), "utf8")).rejects.toThrow(/ENOENT/);
  });

  it("replaces a map it wrote, and refuses one it did not", async () => {
    const argv = ["build", "src/app.css", "--content", "page.html", "-o", "app.css", "--source-map"];

    expect(await command(...argv)).toBe(0);
    expect(await command(...argv)).toBe(0);

    await writeFile(path.join(project, "app.css.map"), '{"version":3,"sources":["other.scss"],"mappings":""}');

    expect(await command(...argv)).toBe(2);
    expect(stderr).toEqual([
      "frisket: app.css.map holds something this command did not write; move it or name another --output.",
    ]);
    expect(await readFile(path.join(project, "app.css.map"), "utf8")).toContain("other.scss");
  });

  it.each(["why .card", "check --pages page.html"])("is refused by %s, which writes nothing", async (rest) => {
    const [name, ...args] = rest.split(" ");

    expect(await command(name!, ...args, "src/app.css", "--source-map")).toBe(2);
    expect(stderr).toEqual([`frisket: --source-map is for frisket build; ${name} writes nothing.`]);
  });
});
