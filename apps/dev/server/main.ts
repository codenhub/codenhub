import { createServer } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { readCommonDir } from "./git.ts";
import { createToken, HOST, PORT } from "./guard.ts";
import { APP_ID, createRequestHandler } from "./http.ts";
import { stopOnSignals } from "./launch.ts";
import { startLive, type Live } from "./live.ts";
import { run } from "./run.ts";
import { createTracker } from "./state.ts";

const here = fileURLToPath(new URL(".", import.meta.url));
const root = resolve(here, "../../..");
const dist = resolve(here, "../dist");

const tracker = createTracker({ ownPort: PORT, root, run });

// What the app started outlives it otherwise, as a run's test workers or a server's dev server.
stopOnSignals(() => tracker.stopAll());

/** Required on every request that starts or stops something; printed in the app's address only. */
const token = createToken();

// Settles once the first read ends, so a manual refresh never races it; null when watching could not start.
const { promise: live, resolve: liveStarted } = Promise.withResolvers<Live | null>();

async function refresh(): Promise<void> {
  const watching = await live;
  await (watching === null ? tracker.refresh({ force: true }) : watching.refresh());
}

const handle = createRequestHandler({ dist, refresh, token, tracker });

async function isRunningHere(): Promise<boolean> {
  try {
    const answer = await fetch(`http://${HOST}:${PORT}/api/health`);
    return ((await answer.json()) as { app?: unknown }).app === APP_ID;
  } catch {
    return false;
  }
}

const server = createServer((request, response) => void handle(request, response));

server.on("error", async (error: NodeJS.ErrnoException) => {
  if (error.code === "EADDRINUSE") {
    // One instance serves every worktree, so a second start points at the first instead of competing for the port.
    if (await isRunningHere()) {
      // Only the running instance knows its token, so this points at the terminal that printed it.
      process.stdout.write(
        `The development app is already running at http://${HOST}:${PORT}. To stop or start things from it, open the address its own terminal printed, which carries its token.\n`,
      );
      process.exit(0);
    }
    console.error(`Port ${PORT} is held by another program; stop it and start the app again.`);
    process.exit(1);
  }
  throw error;
});

server.listen(PORT, HOST, () => {
  // The token is in the query so the page can read it; the page removes it from the address bar at once.
  process.stdout.write(`Development app: http://${HOST}:${PORT}/?token=${token}\n`);
  void (async () => {
    try {
      await tracker.refresh();
    } catch (error) {
      console.error(error instanceof Error ? error.message : error);
    }
    try {
      liveStarted(startLive({ commonDir: await readCommonDir(root, run), tracker }));
    } catch (error) {
      console.error(error instanceof Error ? error.message : error);
      liveStarted(null);
    }
  })();
});
