import { describe, expect, it } from "vitest";

import { parseArguments } from "../cli/parse-arguments.ts";
import { createReporter } from "../reporting/reporter.ts";
import { EXIT_FAILURE, EXIT_SUCCESS, type CommandContext } from "./definition.ts";
import { createOptimizeCommand } from "./optimize-command.ts";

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
    expect(await runOptimize(["--compile-schemas", "--browser", "--app=entry.mjs"])).toEqual({
      exitCode: EXIT_SUCCESS,
      errors: "",
    });
  });

  it.each([["--compile-schemas=true"], ["--browser=false"], ["--compile-schema"], ["--", "extra"]])(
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
});
