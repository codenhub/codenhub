import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import ts from "typescript";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { scenarios } from "../scenarios";

/*
 * Runs the runtime scenarios in workerd, Cloudflare's Workers runtime, against the built package. Its
 * Web Crypto is its own, not Node.js's, so the unit tests passing says nothing about it. Miniflare
 * starts a local workerd and loads the modules given here: every file of `dist/`, the scenarios and the
 * specification's test vectors compiled from TypeScript, and a worker that runs the scenario a request
 * names.
 */

const packageRoot = new URL("../../", import.meta.url);
const dist = new URL("dist/", packageRoot);

const WORKER = `
import * as webauthn from "./dist/index.js";
import * as testing from "./dist/testing.js";
import { runScenario } from "./tests/scenarios.js";
import { SPEC_VECTORS } from "./tests/spec-vectors.js";

export default {
  async fetch(request) {
    const name = new URL(request.url).searchParams.get("scenario") ?? "";
    return new Response(await runScenario({ webauthn, testing, vectors: SPEC_VECTORS }, name));
  },
};
`;

function compiled(path: string): string {
  return ts.transpileModule(readFileSync(new URL(path, packageRoot), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2024 },
  }).outputText;
}

let worker: Miniflare | undefined;

beforeAll(async () => {
  if (!existsSync(new URL("index.js", dist))) {
    throw new Error("run `pnpm build webauthn` first: this test reads dist/");
  }
  worker = new Miniflare(
    convertV4MiniflareOptions({
      compatibilityDate: "2026-07-01",
      modulesRoot: fileURLToPath(packageRoot),
      modules: [
        { type: "ESModule", path: "worker.js", contents: WORKER },
        { type: "ESModule", path: "tests/scenarios.js", contents: compiled("tests/scenarios.ts") },
        {
          type: "ESModule",
          path: "tests/spec-vectors.js",
          contents: compiled("tests/integration/fixtures/spec-vectors.ts"),
        },
        // The build writes one file per module, in subdirectories; paths are joined with "/" on Windows too.
        ...readdirSync(dist, { recursive: true, encoding: "utf8" })
          .map((file) => file.replaceAll("\\", "/"))
          .filter((file) => file.endsWith(".js"))
          .map((file) => ({
            type: "ESModule" as const,
            path: `dist/${file}`,
            contents: readFileSync(new URL(file, dist), "utf8"),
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
  it.each(Object.keys(scenarios))("%s", async (name) => {
    const response = await (worker as Miniflare).dispatchFetch(
      `http://worker.test/?scenario=${encodeURIComponent(name)}`,
    );
    expect(await response.text()).toBe("ok");
  });
});
