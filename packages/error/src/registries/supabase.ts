/**
 * Supabase error preset: common Postgres and Auth codes mapped to safe feedback.
 *
 * @packageDocumentation
 */

import { createErrorRegistry, freezeRegistry } from "../registry";
import { supabaseErrorCodes } from "./supabase-codes";
import { supabaseErrorNames } from "./supabase-names";

export { supabaseErrorCodes, supabaseErrorNames };

const registry = createErrorRegistry();

registry.codes.addList(Object.entries(supabaseErrorCodes));
registry.names.addList(Object.entries(supabaseErrorNames));

/**
 * An opt-in, read-only error registry pre-populated with mappings for common Supabase service errors.
 *
 * Includes code mappings for Supabase Auth (e.g., rate limits, invalid credentials) and PostgreSQL
 * database errors (e.g., foreign key violations, unique constraint violations), as well as name
 * mappings for edge function execution issues.
 *
 * Importing this preset does not establish any network connection to Supabase services or require client dependencies.
 */
export const supabaseErrorRegistry = freezeRegistry(registry);
