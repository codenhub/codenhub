export const applications = { "lazy-supabase": "optimize/lazy.mjs" };

function lookup(entry, name, key) {
  return {
    entry,
    id: name,
    names: [name],
    budget: { frequency: "frequent" },
    prepare(module) {
      const map = module[name];
      return {
        run: () => map[key],
        inspect(value) {
          if (!value || !Object.isFrozen(map) || !Object.values(map).every(Object.isFrozen)) {
            throw new Error("Expected a matching entry and an immutable feedback map.");
          }
          return Object.entries(map);
        },
        check(value) {
          if (value !== map[key]) {
            throw new Error("Unexpected feedback entry.");
          }
        },
      };
    },
  };
}

export const fixtures = [
  lookup("./registries/supabase", "supabaseErrorNames", "AuthSessionMissingError"),
  lookup("./registries/supabase", "supabaseErrorCodes", "session_expired"),
  lookup("./registries/http", "httpErrorCodes", "404"),
];
