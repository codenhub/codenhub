// Deep equality of the values search functions and matching return: plain objects, arrays, primitives, and
// values written to a URL through `toJSON()`, such as a `Date`, compared by what it returns.
export const isEqual = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) {
    return true;
  }
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) {
    return false;
  }
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    // A loop, not `every()`, which skips holes: `[, ]` and `["x"]` differ.
    for (let index = 0; index < a.length; index += 1) {
      if (index in a !== index in b || !isEqual(a[index], b[index])) {
        return false;
      }
    }
    return true;
  }
  const prototype = Object.getPrototypeOf(a) as unknown;
  if (Object.getPrototypeOf(b) !== prototype) {
    return false;
  }
  if (prototype !== Object.prototype && prototype !== null) {
    const { toJSON } = a as { toJSON?: unknown };
    return typeof toJSON === "function" && Object.is(toJSON.call(a), (b as { toJSON: () => unknown }).toJSON());
  }
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every(
      (key) =>
        Object.hasOwn(b, key) && isEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]),
    )
  );
};
