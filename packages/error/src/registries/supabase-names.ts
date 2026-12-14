import type { ErrorFeedback } from "../types";
import { feedback, sessionEnded } from "./supabase-feedback";

/**
 * Raw name mapping definitions for common Supabase service errors.
 *
 * Includes name mappings for edge function execution issues and for the missing session the
 * Supabase Auth client reports without a code.
 */
export const supabaseErrorNames: Readonly<Record<string, Readonly<ErrorFeedback>>> = Object.freeze({
  FunctionsHttpError: feedback(
    "supabase.functions",
    "http",
    "The service reported a problem, so this may not have finished. Check whether it went through before trying again, and contact support if it keeps happening.",
  ),
  FunctionsRelayError: feedback(
    "supabase.functions",
    "relay",
    "We couldn't complete this because of a problem reaching the service that handles it. Check whether it went through before trying again.",
  ),
  // Raised by the Supabase client, with no code, whenever a call needs a session and none is stored.
  AuthSessionMissingError: sessionEnded(),
  // Raised when the request to the function fails, which can happen after the function received it.
  FunctionsFetchError: feedback(
    "supabase.functions",
    "fetch",
    "We couldn't complete the request to the service. Check your internet connection, then check whether it went through before trying again.",
  ),
});
