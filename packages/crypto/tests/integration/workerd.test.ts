import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import ts from "typescript";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { scenarios } from "../scenarios";
import { dist, importEntry, packageRoot } from "./support";

/*
 * Runs the scenarios in workerd, Cloudflare's Workers runtime, against `dist/workerd.js`, the entry its
 * export condition picks. workerd refuses to compile WebAssembly from bytes at run time, so this entry
 * imports `argon2.wasm` as a module, which Miniflare loads here as Wrangler would: as a compiled module.
 */

const WORKER = `
import * as crypto from "./dist/workerd.js";
import { runScenario } from "./tests/scenarios.js";

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/compile") {
      // What the default entry would do here, which is why the workerd entry exists.
      try {
        await WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));
        return new Response("compiled");
      } catch (error) {
        return new Response(error.name);
      }
    }
    return new Response(await runScenario(crypto, url.searchParams.get("scenario") ?? ""));
  },
};
`;

let worker: Miniflare | undefined;

beforeAll(async () => {
  await importEntry("index"); // fails early with a clear message when the build is missing
  const scenarioSource = readFileSync(new URL("tests/scenarios.ts", packageRoot), "utf8");
  const files = readdirSync(dist, { recursive: true, encoding: "utf8" }).map((file) => file.replaceAll("\\", "/"));
  worker = new Miniflare(
    convertV4MiniflareOptions({
      compatibilityDate: "2026-07-01",
      modulesRoot: fileURLToPath(packageRoot),
      modules: [
        { type: "ESModule", path: "worker.js", contents: WORKER },
        {
          type: "ESModule",
          path: "tests/scenarios.js",
          contents: ts.transpileModule(scenarioSource, {
            compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2024 },
          }).outputText,
        },
        ...files
          .filter((file) => file.endsWith(".js"))
          .map((file) => ({
            type: "ESModule" as const,
            path: `dist/${file}`,
            contents: readFileSync(new URL(file, dist), "utf8"),
          })),
        ...files
          .filter((file) => file.endsWith(".wasm"))
          .map((file) => ({
            type: "CompiledWasm" as const,
            path: `dist/${file}`,
            contents: readFileSync(new URL(file, dist)),
          })),
      ],
    }),
  );
  await worker.ready;
}, 60_000);

afterAll(async () => {
  await worker?.dispose();
});

describe("workerd", () => {
  it("refuses to compile WebAssembly from bytes, as Workers does", async () => {
    const response = await (worker as Miniflare).dispatchFetch("http://worker.test/compile");
    expect(await response.text()).toBe("CompileError");
  });

  it.each(Object.keys(scenarios))("%s", async (name) => {
    const response = await (worker as Miniflare).dispatchFetch(
      `http://worker.test/?scenario=${encodeURIComponent(name)}`,
    );
    expect(await response.text()).toBe("ok");
  });
});
