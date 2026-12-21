import { trim, type PlaygroundState, type TrimResult } from "./trim.ts";

export interface TrimRequest {
  readonly id: number;
  readonly state: PlaygroundState;
}

export type TrimResponse =
  | { readonly id: number; readonly ok: true; readonly result: TrimResult }
  | { readonly id: number; readonly ok: false; readonly message: string };

/* `frisket/browser` bounds neither the size of what it reads nor the time it
   takes, so the page runs it here and terminates this worker when a build runs
   too long, rather than freeze the tab. */
let latest = 0;

addEventListener("message", async (event: MessageEvent<TrimRequest>) => {
  const { id, state } = event.data;

  latest = id;
  // A build holds this thread to its end, so requests sent meanwhile wait in line. Waiting one
  // turn lets them arrive, and every one but the newest, which alone the page still reads, is skipped.
  await new Promise((resolve) => setTimeout(resolve));
  if (id !== latest) {
    return;
  }
  try {
    respond({ id, ok: true, result: await trim(state) });
  } catch (error) {
    respond({ id, ok: false, message: error instanceof Error ? error.message : String(error) });
  }
});

function respond(response: TrimResponse): void {
  postMessage(response);
}
