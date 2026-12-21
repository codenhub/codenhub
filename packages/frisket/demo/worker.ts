import { explainKept, type KeptReport } from "./kept.ts";
import { trim, type PlaygroundState, type TrimResult } from "./trim.ts";

export interface TrimRequest {
  readonly id: number;
  readonly state: PlaygroundState;
}

// The trim, and why each rule it kept stayed.
export interface ExplainedResult extends TrimResult {
  readonly kept: KeptReport;
}

export type TrimResponse =
  | { readonly id: number; readonly ok: true; readonly result: ExplainedResult }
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
    const result = await trim(state);

    respond({ id, ok: true, result: { ...result, kept: await explainKept(state, result.report) } });
  } catch (error) {
    respond({ id, ok: false, message: error instanceof Error ? error.message : String(error) });
  }
});

function respond(response: TrimResponse): void {
  postMessage(response);
}
