import { readFileSync } from "node:fs";

import { USAGE, parseCommandLine } from "./command/args.ts";
import { buildAndTell } from "./command/build.ts";
import { checkAndTell } from "./command/check.ts";
import { configsOf, entriesOf } from "./command/configs.ts";
import { BIN, type CliIo } from "./command/io.ts";
import { watchAndBuild } from "./command/watch.ts";
import { explainQueries } from "./command/why.ts";

export async function run(argv: readonly string[], io: CliIo): Promise<number> {
  try {
    const parsed = parseCommandLine(argv);

    if (parsed === "help") {
      io.stdout(USAGE);
    } else if (parsed === "version") {
      io.stdout(readVersion());
    } else if (parsed.command === "check") {
      return await checkAndTell(parsed, io);
    } else if (parsed.query !== undefined) {
      for (const line of await explainQueries(parsed, parsed.query, io)) {
        io.stdout(line);
      }
    } else if (parsed.isWatching) {
      await watchAndBuild(parsed, io);
    } else {
      await buildAndTell(parsed, await entriesOf(await configsOf(parsed, io), parsed, io), io);
    }

    return 0;
  } catch (error) {
    io.stderr(`${BIN}: ${error instanceof Error ? error.message : String(error)}`);

    return 2;
  }
}

// Read from this module, which stays at the root of `src/` and of the build, beside `package.json`'s folder.
function readVersion(): string {
  return (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }).version;
}
