// Every store method returns a promise, so these fixtures measure the synchronous option checks
// `createStore` runs when a module creates its stores.
function scenario(id, options, check) {
  return {
    id,
    entry: ".",
    names: ["createStore", "memoryDriver"],
    budget: { frequency: "frequent" },
    prepare({ createStore, memoryDriver }) {
      const driver = memoryDriver();
      return {
        run() {
          try {
            return createStore(options(driver));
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

export const fixtures = [
  scenario(
    "create",
    (driver) => ({ driver, prefix: "draft:" }),
    (store) => {
      if (!Object.isFrozen(store) || typeof store.get !== "function" || typeof store.update !== "function") {
        throw new Error("Expected a frozen store.");
      }
    },
  ),
  scenario(
    "create-invalid-driver",
    () => ({ driver: {}, prefix: "draft:" }),
    (error) => {
      if (!(error instanceof TypeError)) {
        throw new Error("Expected a TypeError for a driver without methods.");
      }
    },
  ),
];
