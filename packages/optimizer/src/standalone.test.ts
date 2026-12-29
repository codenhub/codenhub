import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";
import { expect, it } from "vitest";

// A workspace symlink hides Node's refusal to strip TypeScript under node_modules.
// Exercise a prospective JS distribution without publishing or relying on hub.
it("runs an installed ESM build and its trial process outside the workspace", async () => {
  const root = await mkdtemp(join(tmpdir(), "optimizer-consumer-"));
  try {
    const modules = join(root, "node_modules");
    const outdir = join(modules, "@codenhub", "optimizer");
    await mkdir(outdir, { recursive: true });
    const local = (name: string) => fileURLToPath(new URL(name, import.meta.url));
    await symlink(await realpath(local("../node_modules/rolldown")), join(modules, "rolldown"), "junction");
    await build({
      entryPoints: [local("index.ts"), local("trial.ts"), local("paired-trial.ts")],
      platform: "node",
      format: "esm",
      bundle: true,
      packages: "external",
      outdir,
    });
    await writeFile(join(outdir, "package.json"), JSON.stringify({ type: "module", exports: "./index.js" }));
    await writeFile(join(root, "sample.mjs"), "export const increment = n => n + 1;");
    await writeFile(
      join(root, "workload.mjs"),
      `
      export const fixtures = [{
        id: "increment", entry: ".", names: ["increment"], budget: { frequency: "frequent" },
        prepare({increment}) {
          return { run: () => increment(1), inspect: n => n, check(n) { if(n !== 2) throw Error(); } };
        }
      }];
    `,
    );
    await writeFile(
      join(root, "consumer.mjs"),
      `
      import { optimize } from "@codenhub/optimizer";
      import { fixtures } from "./workload.mjs";
      import { resolve } from "node:path";
      const project = { entries: { ".": { root: process.cwd(), file: resolve("sample.mjs") } } };
      const result = await optimize(project, project, { file: resolve("workload.mjs"), fixtures });
      const entry = result.entries[0];
      process.stdout.write(JSON.stringify([entry.outcome, entry.timings[0].outcome, entry.working.length]));
    `,
    );
    const run = spawnSync(process.execPath, ["consumer.mjs"], { cwd: root, encoding: "utf8", timeout: 15000 });
    expect(run.status).toBe(0);
    expect(JSON.parse(run.stdout)).toEqual(["no improvement", "no improvement", 2]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 20000);
