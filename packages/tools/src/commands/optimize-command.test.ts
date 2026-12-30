import { describe, expect, it } from "vitest";

import { parseArguments } from "../cli/parse-arguments.ts";
import { createReporter } from "../reporting/reporter.ts";
import { EXIT_FAILURE, EXIT_SUCCESS, type CommandContext } from "./definition.ts";
import { createOptimizeCommand, declaresScriptsSideEffectFree, describeUnusedCalls } from "./optimize-command.ts";

async function runOptimize(argv: readonly string[]) {
  const { options, passthrough } = parseArguments(["optimize", "--dry-run", ...argv]);
  const errors: string[] = [];
  const context: CommandContext = {
    options,
    passthrough,
    reporter: createReporter({
      useColor: false,
      write: () => {},
      writeError: (line) => errors.push(line),
    }),
    selection: { isImplicit: true, targets: [], unownedPaths: [] },
    tokens: [],
    workspace: { packages: [], root: "." },
  };
  return {
    exitCode: await createOptimizeCommand().run(context),
    errors: errors.join("\n"),
  };
}

describe("hub optimize", () => {
  it("accepts its own flags", async () => {
    expect(await runOptimize(["--browser", "--app=entry.mjs"])).toEqual({
      exitCode: EXIT_SUCCESS,
      errors: "",
    });
    expect(await runOptimize(["--size-only", "--app=entry.mjs"])).toEqual({
      exitCode: EXIT_SUCCESS,
      errors: "",
    });
  });

  it("rejects combining --size-only with --browser", async () => {
    const { exitCode, errors } = await runOptimize(["--size-only", "--browser"]);
    expect(exitCode).toBe(EXIT_FAILURE);
    expect(errors).toContain("Cannot combine --size-only with --browser.");
  });

  it.each([["--compile-schemas"], ["--browser=false"], ["--browse"], ["--", "extra"]])(
    "rejects %s before building anything",
    async (...argv) => {
      const { exitCode, errors } = await runOptimize(argv);
      expect(exitCode).toBe(EXIT_FAILURE);
      expect(errors).toContain(`Unknown argument "${argv.at(-1)}"`);
    },
  );

  it("still asks for exactly one application entry", async () => {
    const { exitCode, errors } = await runOptimize(["--app=a.mjs", "--app=b.mjs"]);
    expect(exitCode).toBe(EXIT_FAILURE);
    expect(errors).toContain("Supply one trusted ESM entry with --app=<entry>.");
  });

  it("prints the largest unused calls and counts the rest", () => {
    const calls = ["a", "b", "c", "d", "e", "f", "g"].map((name, i) => ({ name, minified: 70 - i }));
    const advice = "Mark a function that only builds its result with /* @__NO_SIDE_EFFECTS__ */.";
    expect(describeUnusedCalls(calls)).toBe(
      `Kept when a call's result is unused: a (70 B), b (69 B), c (68 B), d (67 B), e (66 B) and 2 more. ${advice}`,
    );
    expect(describeUnusedCalls(calls.slice(0, 5))).toContain("e (66 B). Mark");
  });

  it.each([
    [false, true],
    [[], true],
    [["**/*.css"], true],
    [["dist/theme.css", "*.scss"], true],
    [undefined, false],
    [true, false],
    [["dist/register.js"], false],
    [["src/*.ts"], false],
    [["dist/*"], false],
    [["**/*.{css,js}"], false],
    [["*.es6"], false],
    [["src/*.svelte"], false],
    [["*.json"], false],
  ])("reads sideEffects %j as scripts free of side effects: %s", (sideEffects, expected) => {
    expect(declaresScriptsSideEffectFree(sideEffects)).toBe(expected);
  });
});
