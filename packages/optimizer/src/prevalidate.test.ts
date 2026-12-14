import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { rolldown } from "rolldown";
import { expect, it } from "vitest";

import { analyzeApplication } from "./application.ts";
import { bundleConsumer } from "./bundle.ts";
import { planVariants } from "./splits.ts";

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "feedback-"));
  await writeFile(join(root, "package.json"), JSON.stringify({ type: "module", sideEffects: false }));
  const input = fileURLToPath(new URL("../../error/src/registries/supabase.ts", import.meta.url));
  const build = await rolldown({ input });
  try {
    await build.write({
      dir: join(root, "dist"),
      format: "esm",
      preserveModules: true,
      preserveModulesRoot: fileURLToPath(new URL("../../error/src", import.meta.url)),
      entryFileNames: "[name].js",
    });
  } finally {
    await build.close();
  }
  const file = join(root, "dist/registries/supabase.js");
  const plan = async (name = "@codenhub/error") =>
    (await planVariants(file, root, name)).find((v) => v.kind === "split+prevalidate");
  return { root, file, plan, cleanup: () => rm(root, { recursive: true, force: true }) };
}

it("prevalidates both real maps, retaining frozen distinct records, order, combined and lazy consumers", async () => {
  const { root, file, plan, cleanup } = await fixture();
  try {
    const original = await readFile(file, "utf8");
    const candidate = await plan();
    expect(candidate?.records).toBe(51);
    const names = ["supabaseErrorNames", "supabaseErrorCodes"];
    const load = (code: string) =>
      import(/* @vite-ignore */ "data:text/javascript;base64," + Buffer.from(code).toString("base64"));
    const [before, after] = await Promise.all([
      bundleConsumer(file, []),
      bundleConsumer(file, [], undefined, [candidate!.plugin]),
    ]);
    const left = await load(before.code);
    const right = await load(after.code);
    expect(Object.keys(right)).toEqual(Object.keys(left));
    const records = [];
    for (const name of names) {
      expect(JSON.stringify(right[name])).toBe(JSON.stringify(left[name]));
      expect(Object.isFrozen(right[name])).toBe(true);
      records.push(...Object.values(right[name]));
    }
    expect(new Set(records).size).toBe(51);
    expect(records.every(Object.isFrozen)).toBe(true);
    for (const [bucket, key] of [
      ["codes", "session_expired"],
      ["names", "AuthSessionMissingError"],
    ]) {
      expect(right.supabaseErrorRegistry[bucket].get(key)).toStrictEqual(left.supabaseErrorRegistry[bucket].get(key));
    }
    expect(Object.isFrozen(right.supabaseErrorRegistry)).toBe(true);
    const combined = await bundleConsumer(file, [], names, [candidate!.plugin]);
    expect(combined.code).not.toContain("Error registry feedback.message");
    expect(JSON.stringify(await load(combined.code))).toBe(
      JSON.stringify(await load((await bundleConsumer(file, [], names)).code)),
    );
    const project = {
      name: "@codenhub/error",
      entries: { "./registries/supabase": { file, root, sideEffectFree: true } },
    };
    const app = await analyzeApplication(
      { id: "test", file: fileURLToPath(new URL("../../error/optimize/lazy.mjs", import.meta.url)) },
      project,
      project,
    );
    expect(app.candidates.find((c) => c.kind === "split+prevalidate")?.delta.initial.minified).toBeLessThan(0);
    expect(await readFile(file, "utf8")).toBe(original);
    expect(await plan("another")).toBeUndefined();
  } finally {
    await cleanup();
  }
});

it("skips unsafe, dynamic or invalid input and changes to the validating helper", async () => {
  const { root, file, plan, cleanup } = await fixture();
  try {
    const source = await readFile(file, "utf8");
    expect(await plan()).toBeDefined();
    const mutations = [
      source.replace("invalid_credentials:", "__proto__:"),
      source.replace("invalid_credentials:", "session_expired:"),
      source.replace("invalid_credentials:", '["invalid_credentials"]:'),
      source.replace("invalid_credentials:", "...other, invalid_credentials:"),
      source.replace('messageKey: "error.supabase.auth.invalidCredentials"', 'messageKey:" "'),
      source.replace('source: "supabase.auth"', "source: read()"),
      source.replace("session_expired: SESSION_ENDED", "session_expired: MISSING"),
      source.replace("message: DEVELOPER_FAULT_MESSAGE", "message: getMessage()"),
      source.replace("const supabaseErrorCodes", "SESSION_ENDED.message='changed'; const supabaseErrorCodes"),
      source.replace('from "../bucket.js"', 'from "../unknown.js"'),
    ];
    for (const mutation of mutations) {
      expect(mutation).not.toBe(source);
      // oxlint-disable-next-line no-await-in-loop -- each version uses the same isolated file.
      await writeFile(file, mutation);
      // oxlint-disable-next-line no-await-in-loop -- inspect each revision before replacing it.
      expect(await plan()).toBeUndefined();
    }
    await writeFile(file, source);
    const bucket = join(root, "dist/bucket.js");
    await writeFile(bucket, (await readFile(bucket, "utf8")).replace("return Object.freeze(clone)", "return clone"));
    expect(await plan()).toBeUndefined();
  } finally {
    await cleanup();
  }
});
