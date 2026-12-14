import type { ErrorFeedback } from "../types";

/** Static preset data only. The preset tests validate every entry against freezeFeedbackMap. */
export function feedback(
  source: "supabase.auth" | "supabase.database" | "supabase.functions",
  key: string,
  message: string,
): Readonly<ErrorFeedback> {
  return Object.freeze({ message, messageKey: `error.${source}.${key}`, source });
}

// Aliases share their wording, but each map entry owns a distinct frozen record.
export const sessionEnded = () =>
  feedback("supabase.auth", "sessionEnded", "Your session has ended. Sign in again to continue.");
