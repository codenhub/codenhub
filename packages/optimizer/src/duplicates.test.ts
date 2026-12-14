import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type { OutputChunk } from "rolldown";
import { expect, it } from "vitest";

import { bundleApplication } from "./application.ts";
import { duplicates } from "./duplicates.ts";

const root = join(tmpdir(), "duplicates-unit");
const chunk = (fileName: string, modules: Record<string, string | null>) =>
  ({
    fileName,
    modules: Object.fromEntries(Object.entries(modules).map(([id, code]) => [id, { code }])),
  }) as unknown as Pick<OutputChunk, "fileName" | "modules">;
const project = { name: "app-lib", entries: { ".": { root: join(root, "own"), file: join(root, "own", "index.js") } } };

it("groups identical code by the set of package copies that retain it", () => {
  const a = join(root, "node_modules", "a", "node_modules", "@scope", "lib", "x.js");
  const b = join(root, "node_modules", "b", "node_modules", "@scope", "lib", "x.js");
  const result = duplicates(
    [
      chunk("main.js", {
        [a]: "// node_modules/a/node_modules/@scope/lib/x.js\nfunction format$1(v) {\n\treturn v + 1;\n}\n",
        [a.replace("x.js", "y.js")]: "const y = 2;\n",
        // The application's own code is not a package.
        [join(root, "src", "copy.js")]: "const y = 2;\n",
        [join(root, "own", "index.js")]: "const z = 3;\n",
        "\0virtual": "const z = 3;\n",
      }),
      chunk("chunk-1.js", {
        [b]: "// node_modules/b/node_modules/@scope/lib/x.js\nfunction format(v) {\n\treturn v + 1;\n}\n",
        [b.replace("x.js", "y.js")]: "const y = 2;\n",
        [join(root, "node_modules", "c", "z.js")]: "const z = 3;\n",
        [join(root, "node_modules", "c", "dropped.js")]: null,
        [join(root, "node_modules", "d", "dropped.js")]: null,
        // A literal `$1` is not a rename, so these two differ.
        [join(root, "node_modules", "c", "s.js")]: 'const s = "price$1";\n',
        [join(root, "node_modules", "d", "s.js")]: 'const s = "price$2";\n',
        [join(root, "node_modules", "c", "p.js")]: "const p = obj.price$1;",
        [join(root, "node_modules", "d", "p.js")]: "const p = obj.price$2;",
      }),
    ],
    project,
  );
  expect(result).toEqual({
    extra: result.groups[0].extra + result.groups[1].extra,
    groups: [
      {
        copies: [
          { package: "@scope/lib", chunks: ["chunk-1.js"] },
          { package: "@scope/lib", chunks: ["main.js"] },
        ],
        modules: 2,
        minified: expect.any(Number),
        extra: result.groups[0].minified,
      },
      {
        copies: [
          { package: "app-lib", chunks: ["main.js"] },
          { package: "c", chunks: ["chunk-1.js"] },
        ],
        modules: 1,
        minified: "const z=3;".length,
        extra: "const z=3;".length,
      },
    ],
  });
  expect(JSON.stringify(result)).not.toMatch(/node_modules|tmp|function|const/iu);
});

it("finds copies a real application keeps in its entry and lazy chunks, but not code tree-shaken differently", async () => {
  const dir = await mkdtemp(join(tmpdir(), "duplicates-"));
  const write = async (path: string, text: string) => {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), text);
  };
  try {
    const lib = 'export function format(v){return "<"+String(v).trim()+">"} export const VERSION="1.0.0";';
    await Promise.all(
      ["a", "b", "c"].flatMap((owner) => [
        write(`node_modules/${owner}/package.json`, JSON.stringify({ name: owner, sideEffects: false })),
        write(`node_modules/${owner}/node_modules/lib/index.js`, lib),
        write(
          `node_modules/${owner}/node_modules/lib/package.json`,
          JSON.stringify({ name: "lib", version: "1.0.0", sideEffects: false }),
        ),
      ]),
    );
    await write("node_modules/a/index.js", 'import {format} from "lib"; export const a=x=>format(x)+"a";');
    await write("node_modules/b/index.js", 'import {format} from "lib"; export const b=x=>format(x)+"b";');
    // This copy also keeps VERSION, so its retained code differs.
    await write("node_modules/c/index.js", 'import {format,VERSION} from "lib"; export const c=x=>format(x)+VERSION;');
    await write("own/index.js", "export const own=1;");
    await write("main.js", 'import {a} from "a"; console.log(a(1)); export const lazy=()=>import("./page.js");');
    await write(
      "page.js",
      'import {a} from "a"; import {b} from "b"; import {c} from "c"; console.log(a(2),b(3),c(4));',
    );
    const chunks = await bundleApplication(join(dir, "main.js"), {
      name: "own",
      entries: { ".": { root: join(dir, "own"), file: join(dir, "own", "index.js") } },
    });
    const result = duplicates(chunks, { name: "own", entries: {} });
    const holder = (owner: string) =>
      chunks.find((c) =>
        Object.keys(c.modules).some((id) => id.replaceAll("\\", "/").includes(`/${owner}/node_modules/`)),
      )!.fileName;
    expect(holder("a")).not.toBe(holder("b"));
    expect(result.groups).toEqual([
      {
        copies: [holder("a"), holder("b")].sort().map((name) => ({ package: "lib", version: "1.0.0", chunks: [name] })),
        modules: 1,
        minified: expect.any(Number),
        extra: expect.any(Number),
      },
    ]);
    expect(result.extra).toBeGreaterThan(30);
    expect(JSON.stringify(result)).not.toContain(dir.replaceAll("\\", "/").split("/").pop());
    expect(duplicates(chunks, { entries: {} })).toEqual(result);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
