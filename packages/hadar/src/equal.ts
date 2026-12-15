// Pairs being compared further up count as equal, so values that refer to themselves end.
type Comparing = Map<object, Set<object>>;

// Deep equality of the values search functions and matching return and of entry state: plain objects, arrays,
// primitives, a `Map` by its entries and a `Set` by its members, and values written to a URL through `toJSON()`,
// such as a `Date`, compared by what it returns.
export const isEqual = (a: unknown, b: unknown): boolean => equal(a, b, undefined);

const equal = (a: unknown, b: unknown, comparing: Comparing | undefined): boolean => {
  if (Object.is(a, b)) {
    return true;
  }
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) {
    return false;
  }
  const pairs = comparing ?? new Map<object, Set<object>>();
  const partners = pairs.get(a);
  if (partners?.has(b)) {
    return true;
  }
  if (partners) {
    partners.add(b);
  } else {
    pairs.set(a, new Set([b]));
  }
  try {
    return equalObjects(a, b, pairs);
  } finally {
    pairs.get(a)?.delete(b);
  }
};

const equalObjects = (a: object, b: object, comparing: Comparing): boolean => {
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    // A loop, not `every()`, which skips holes: `[, ]` and `["x"]` differ.
    for (let index = 0; index < a.length; index += 1) {
      if (index in a !== index in b || !equal(a[index], b[index], comparing)) {
        return false;
      }
    }
    return true;
  }
  const prototype = Object.getPrototypeOf(a) as unknown;
  if (Object.getPrototypeOf(b) !== prototype) {
    return false;
  }
  if (a instanceof Map) {
    return equalMaps(a, b as Map<unknown, unknown>, comparing);
  }
  if (a instanceof Set) {
    return equalSets(a, b as Set<unknown>, comparing);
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
        Object.hasOwn(b, key) &&
        equal((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], comparing),
    )
  );
};

// A key the other Map holds itself matches at once; each other object key needs its own equal key there, with an
// equal value, as a Set member does. A copy made by `structuredClone` keeps primitive keys but not object ones.
const equalMaps = (a: Map<unknown, unknown>, b: Map<unknown, unknown>, comparing: Comparing): boolean => {
  if (a.size !== b.size) {
    return false;
  }
  const unmatched = Array.from(b.keys()).filter((key) => !a.has(key));
  for (const [key, value] of a) {
    if (b.has(key)) {
      if (!equal(value, b.get(key), comparing)) {
        return false;
      }
      continue;
    }
    const index = unmatched.findIndex((other) => equal(key, other, comparing) && equal(value, b.get(other), comparing));
    if (index < 0) {
      return false;
    }
    unmatched.splice(index, 1);
  }
  return true;
};

// A member the other Set holds itself matches at once; each other member needs its own equal member there.
const equalSets = (a: Set<unknown>, b: Set<unknown>, comparing: Comparing): boolean => {
  if (a.size !== b.size) {
    return false;
  }
  const unmatched = Array.from(b).filter((member) => !a.has(member));
  for (const member of a) {
    if (b.has(member)) {
      continue;
    }
    const index = unmatched.findIndex((other) => equal(member, other, comparing));
    if (index < 0) {
      return false;
    }
    unmatched.splice(index, 1);
  }
  return true;
};
