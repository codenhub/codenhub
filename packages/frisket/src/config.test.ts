import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { loadConfig, loadConfigs } from "./config.ts";

const SOURCE = '{ name: "x", delivery: { module: "virtual:x", after: "x" }, isClass: () => true, css: () => "" }';

let folder: string;

beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "frisket-config-"));
});

afterEach(async () => {
  await rm(folder, { force: true, recursive: true });
});

/* Each config is imported once per process, so each test names its own file. */
async function configFile(name: string, text: string): Promise<string> {
  await writeFile(path.join(folder, name), `export default ${text};\n`);

  return name;
}

describe("loadConfig", () => {
  it("reads one config", async () => {
    const name = await configFile("one.mjs", `{ presets: [${SOURCE}], output: "app.css" }`);

    expect((await loadConfig(name, folder, "or pass frisket({ stylesheets: [...] })")).output).toBe("app.css");
  });

  it("refuses a list, which only the command builds", async () => {
    const name = await configFile("refused.mjs", `[{ presets: [${SOURCE}], output: "a.css" }]`);

    await expect(loadConfig(name, folder, "or pass frisket({ stylesheets: [...] })")).rejects.toThrow(
      "--config refused.mjs exports a list of configs, which only the frisket command builds, each as its own output; a plugin takes one config, so export one object, or pass frisket({ stylesheets: [...] }).",
    );
  });
});

describe("loadConfigs", () => {
  it("reads one config as one entry named by the file", async () => {
    const name = await configFile("single.mjs", `{ presets: [${SOURCE}] }`);
    const { entries, isList, label } = await loadConfigs(name, folder, "");

    expect([entries.map((entry) => entry.label), isList, label]).toEqual([
      ["--config single.mjs"],
      false,
      "--config single.mjs",
    ]);
  });

  it("reads each config of a list, named by its place", async () => {
    const name = await configFile(
      "list.mjs",
      `[{ presets: [${SOURCE}], output: "a.css" }, { presets: [${SOURCE}], output: "b.css", report: "b.json" }]`,
    );
    const { entries, isList } = await loadConfigs(name, folder, "");

    expect(isList).toBe(true);
    expect(entries.map(({ label, config }) => [label, config.output])).toEqual([
      ["--config list.mjs, config 1", "a.css"],
      ["--config list.mjs, config 2", "b.css"],
    ]);
  });

  it.each([
    ["an empty list", "[]", "--config an-empty-list.mjs exports an empty list; export default ["],
    [
      "a config with no output",
      `[{ presets: [${SOURCE}], output: "a.css" }, { presets: [${SOURCE}] }]`,
      "--config a-config-with-no-output.mjs, config 2 has no output; each config of a list writes its own stylesheet",
    ],
    [
      "two configs with one output",
      `[{ presets: [${SOURCE}], output: "dist/a.css" }, { presets: [${SOURCE}], output: "./dist/a.css" }]`,
      "--config two-configs-with-one-output.mjs, config 1 and config 2 both write dist/a.css, as their output; give each its own output, or list their stylesheets in one config to write them as one.",
    ],
    [
      "a report that is another config's output",
      `[{ presets: [${SOURCE}], output: "a.css" }, { presets: [${SOURCE}], output: "b.css", report: "a.css" }]`,
      "config 1 and config 2 both write a.css, as output and report; give each file its own name.",
    ],
    [
      "a config that is no object",
      `[{ presets: [${SOURCE}], output: "a.css" }, "b.css"]`,
      '--config a-config-that-is-no-object.mjs, config 2 is no object; export default [{ stylesheets: [...], output: "..." }, ...].',
    ],
    [
      "a mistake in one config",
      `[{ presets: [${SOURCE}], output: "a.css" }, { presets: [${SOURCE}], output: "b.css", keep: "table" }]`,
      "--config a-mistake-in-one-config.mjs, config 2: keep is not a list",
    ],
  ])("refuses %s", async (title, text, message) => {
    const name = await configFile(`${title.replaceAll(" ", "-").replaceAll("'", "")}.mjs`, text);

    await expect(loadConfigs(name, folder, "")).rejects.toThrow(message);
  });
});
