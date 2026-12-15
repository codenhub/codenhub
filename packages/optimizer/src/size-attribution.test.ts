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
