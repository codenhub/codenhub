// Hashing and verifying are asynchronous, so these fixtures measure the synchronous option checks
// `createPasswordHasher` runs at startup. No password is hashed.
function scenario(id, options, check) {
  return {
    id,
    entry: ".",
    names: ["createPasswordHasher"],
    budget: { frequency: "frequent" },
    prepare({ createPasswordHasher }) {
      return {
        run() {
          try {
            return createPasswordHasher(options);
          } catch (error) {
            return error;
          }
        },
        check,
        inspect(result) {
          check(result);
          return result instanceof Error ? [result.name, result.message] : Object.keys(result);
        },
      };
    },
  };
}

function created(hasher) {
  if (!Object.isFrozen(hasher) || typeof hasher.hash !== "function" || typeof hasher.verify !== "function") {
    throw new Error("Expected a frozen hasher.");
  }
}

function rejected(error) {
  if (!(error instanceof TypeError)) {
    throw new Error("Expected a TypeError for options below OWASP's configurations.");
  }
}

export const fixtures = [
  scenario("hasher-default", undefined, created),
  scenario(
    "hasher-configured",
    { memory: 47104, passes: 1, parallelism: 1, limits: { maxPasswordBytes: 256 } },
    created,
  ),
  scenario("hasher-rejected", { memory: 4096, passes: 1 }, rejected),
];
