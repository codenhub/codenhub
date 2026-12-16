import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { OutputChunk } from "rolldown";
import { expect, it } from "vitest";

import { attributeBytes } from "./size-attribution.ts";

const chunk = (source: string) =>
  ({ code: "abc", map: { mappings: "AAAA", sources: [source] } }) as unknown as OutputChunk;

it.each([
  ["a directly nested dependency", "/app/node_modules/a/node_modules/lib/index.js", "node_modules/lib"],
  ["a dependency nested deeper", "/app/node_modules/a/dist/node_modules/lib/index.js", "node_modules/lib"],
  ["a nested scoped dependency", "/app/node_modules/a/node_modules/@scope/lib/index.js", "node_modules/@scope/lib"],
  ["a dependency nested in a scoped one", "/app/node_modules/@scope/a/node_modules/lib/index.js", "node_modules/lib"],
  ["a pnpm dependency", "/app/node_modules/.pnpm/lib@1.0.0/node_modules/lib/index.js", "node_modules/lib"],
  [
    "a scoped pnpm dependency",
    "/app/node_modules/.pnpm/@scope+lib@1.0.0/node_modules/@scope/lib/index.js",
    "node_modules/@scope/lib",
  ],
  ["a Windows path", String.raw`C:\app\node_modules\a\node_modules\lib\index.js`, "node_modules/lib"],
])("charges %s to the innermost package", async (_, source, owner) => {
  await expect(attributeBytes(chunk(source), "/app")).resolves.toEqual({ [owner]: { bytes: 3 } });
});

it("updates declaration attribution when a source file changes on disk", async () => {
  const dir = await mkdtemp(join(tmpdir(), "attr-"));
  try {
    const file = join(dir, "index.js");
    const mapped = {
      code: "abc",
      map: { mappings: "AAAa", sources: [file] },
    } as unknown as OutputChunk;
    await writeFile(file, "export const alpha = 1;\n");
    expect(await attributeBytes(mapped, dir)).toEqual({
      "index.js": { bytes: 3, declarations: { alpha: 3 } },
    });
    // Second call with identical content hits the cache and keeps the exact breakdown.
    expect(await attributeBytes(mapped, dir)).toEqual({
      "index.js": { bytes: 3, declarations: { alpha: 3 } },
    });
    // Editing the file on disk invalidates the cached index by content hash.
    await writeFile(file, "export const beta = 1;\n");
    expect(await attributeBytes(mapped, dir)).toEqual({
      "index.js": { bytes: 3, declarations: { beta: 3 } },
    });
    // Non-ASCII code still counts exact UTF-8 bytes, not UTF-16 code units.
    const utf8 = {
      code: "aé",
      map: { mappings: "AAAa,CAAA", sources: [file] },
    } as unknown as OutputChunk;
    expect(await attributeBytes(utf8, dir)).toEqual({
      "index.js": { bytes: 3, declarations: { beta: 3 } },
    });
    // Out-of-range source-map columns on ASCII lines clamp to the line length.
    const clamped = {
      code: "abc",
      map: { mappings: "AAAA,KAAA", sources: [file] },
    } as unknown as OutputChunk;
    expect(await attributeBytes(clamped, dir)).toEqual({
      "index.js": { bytes: 3, declarations: { "(top level)": 3 } },
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
