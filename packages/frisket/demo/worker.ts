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
addEventListener("message", async (event: MessageEvent<TrimRequest>) => {
  const { id, state } = event.data;

  try {
    respond({ id, ok: true, result: await trim(state) });
  } catch (error) {
    respond({ id, ok: false, message: error instanceof Error ? error.message : String(error) });
  }
});

function respond(response: TrimResponse): void {
  postMessage(response);
}
