import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import ts from "typescript";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { scenarios } from "../scenarios";

const packageRoot = new URL("../../", import.meta.url);
const dist = new URL("dist/", packageRoot);

// Each request runs one scenario against one driver. KV is emptied first; each Durable Object scenario
// gets an object of its own, named after it, so it starts empty. `open` gives a new driver object over
// the same binding, as the scenarios ask.
const WORKER = `
import * as store from "./dist/index.js";
import { runScenario } from "./tests/scenarios.js";

export class ScenarioObject {
  constructor(ctx) {
    this.ctx = ctx;
  }
  async fetch(request) {
    const name = new URL(request.url).searchParams.get("scenario") ?? "";
    const open = () => store.durableObjectDriver({ storage: this.ctx.storage });
    return new Response(await runScenario(store, { open, longestKey: 512 }, name));
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const name = url.searchParams.get("scenario") ?? "";
    switch (url.searchParams.get("driver")) {
      case "memory": {
        const backend = store.memoryDriver();
        return new Response(await runScenario(store, { open: () => ({ ...backend }), longestKey: 512 }, name));
      }
      case "kv": {
        const open = () => store.cloudflareKvDriver({ namespace: env.KV });
        await open().clear("");
        return new Response(await runScenario(store, { open, longestKey: 512 }, name));
      }
      case "durableObject":
        return env.OBJECTS.get(env.OBJECTS.idFromName(name)).fetch(request);
      default:
        return new Response("no such driver", { status: 404 });
    }
  },
};
`;

let worker: Miniflare | undefined;

beforeAll(async () => {
  if (!existsSync(new URL("index.js", dist))) {
    throw new Error("run `pnpm build store` first: this test reads dist/");
  }
  const scenarioSource = readFileSync(new URL("tests/scenarios.ts", packageRoot), "utf8");
  worker = new Miniflare(
    convertV4MiniflareOptions({
      compatibilityDate: "2026-07-01",
      modulesRoot: fileURLToPath(packageRoot),
      kvNamespaces: ["KV"],
      durableObjects: { OBJECTS: { className: "ScenarioObject", useSQLite: true } },
      modules: [
        { type: "ESModule", path: "worker.js", contents: WORKER },
        {
          type: "ESModule",
          path: "tests/scenarios.js",
          contents: ts.transpileModule(scenarioSource, {
            compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2024 },
          }).outputText,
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

describe.each(["memory", "kv", "durableObject"])("the %s driver on workerd", (driver) => {
  it.each(Object.keys(scenarios))("%s", async (name) => {
    const response = await (worker as Miniflare).dispatchFetch(
      `http://worker.test/?driver=${driver}&scenario=${encodeURIComponent(name)}`,
    );
    expect(await response.text()).toBe("ok");
  });
});
