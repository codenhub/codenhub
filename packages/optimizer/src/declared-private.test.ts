import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, expect, it } from "vitest";

import { readDeclaredPrivate } from "./declared-private.ts";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "declared-private-"));
});
afterEach(() => rm(root, { recursive: true, force: true }));

async function read(files: Record<string, string>) {
  for (const [file, text] of Object.entries(files)) {
    // oxlint-disable-next-line no-await-in-loop -- a handful of small files.
    await mkdir(dirname(join(root, file)), { recursive: true });
    // oxlint-disable-next-line no-await-in-loop -- as above.
    await writeFile(join(root, file), text);
  }
  const declared = await readDeclaredPrivate(root);
  return Object.fromEntries([...declared].map(([name, members]) => [name, [...members].sort()]));
}

it("reads each class's private instance members, in every folder and form", async () => {
  const box = `
    export class Box<T> extends Base {
      private static made = 0;
      private items: T[] = [];
      protected open = true;
      #hidden = 1;
      size = 0;
      private constructor(private readonly label: string, private kind = "big", public color: string) { super(); }
      private get first(): T | undefined { return this.items[0]; }
      private sort(): void {}
      private ["computed"] = 1;
      add(item: T): void {}
    }`;

  expect(
    await read({
      "box.ts": box,
      "parts/lid.tsx": "const Lid = class { private hinge = <i />; }; export { Lid };",
      "plain.ts": "export class Plain { size = 1; }",
    }),
  ).toEqual({ Box: ["first", "items", "kind", "label", "sort"], Lid: ["hinge"] });
});

it("leaves out a name two classes share, since nothing says which one a build kept", async () => {
  expect(
    await read({
      "a.ts": "class Box { private items = 1; } class Lid { private hinge = 1; }",
      "b.ts": "class Box { items = 1; }",
    }),
  ).toEqual({ Lid: ["hinge"] });
});

it("ignores tests, declarations and files that are not TypeScript", async () => {
  const text = "class Box { private items = 1; }";
  expect(await read({ "a.test.ts": text, "b.spec.tsx": text, "c.d.ts": text, "d.svelte": text })).toEqual({});
});

it("fails when the directory it is given does not exist", async () => {
  await expect(readDeclaredPrivate(join(root, "gone"))).rejects.toThrow("ENOENT");
});
