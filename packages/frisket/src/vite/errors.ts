import { pluginError as labelled } from "../plugins/errors.ts";

export const LABEL = "frisket/vite";

export function pluginError(message: string, cause?: unknown): Error {
  return labelled(LABEL, message, cause);
}
