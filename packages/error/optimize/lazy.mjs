export { supabaseErrorNames } from "@codenhub/error/registries/supabase";

export function loadRegistry() {
  return import("./registry.mjs");
}
