import { MAX_VALUE_DEPTH } from "./limits";

const OBJECT_PROTOTYPE = Object.prototype;

/**
 * Encodes `value` as JSON text, refusing anything JSON would change on the way back, so every driver
 * reads back exactly what was stored.
 *
 * @throws TypeError naming the path of the first value JSON cannot hold, never the value itself.
 */
export function encodeJson(value: unknown, functionName: string): string {
  // The path is kept as a stack and turned into text only for the message, so a valid value costs no strings.
  const path: (string | number)[] = [];
  const problem = findProblem(value, path);
  if (problem !== undefined) {
    throw new TypeError(`${functionName}: ${formatPath(path)} ${problem}.`);
  }
  return JSON.stringify(value);
}

/** Returns why `value` is not JSON, leaving its location on `path`, or `undefined` when it is. */
function findProblem(value: unknown, path: (string | number)[]): string | undefined {
  switch (typeof value) {
    case "string":
    case "boolean":
      return undefined;
    case "number":
      return Number.isFinite(value) ? undefined : "must be a finite number";
    case "object": {
      if (value === null) {
        return undefined;
      }
      if (path.length === MAX_VALUE_DEPTH) {
        return `is nested more than ${MAX_VALUE_DEPTH} levels deep, or is circular`;
      }
      if (Array.isArray(value)) {
        if (hasToJson(value)) {
          return "must not have a toJSON method";
        }
        for (let index = 0; index < value.length; index++) {
          path.push(index);
          const item: unknown = value[index];
          const problem = item === undefined ? "must not be undefined or a hole" : findProblem(item, path);
          if (problem !== undefined) {
            return problem;
          }
          path.pop();
        }
        // An array lists its indexes first, in order, and its other keys after them, so another enumerable
        // member, such as a regular expression match's `index`, which JSON would drop, comes last.
        const last = Object.keys(value).at(-1);
        if (last !== undefined && !isArrayIndex(last)) {
          return "must be an array with no members besides its items";
        }
        return undefined;
      }
      const prototype: unknown = Object.getPrototypeOf(value);
      if (!isPlainPrototype(prototype)) {
        return "must be a plain object, an array or a primitive";
      }
      if (hasToJson(value)) {
        return "must not have a toJSON method";
      }
      for (const key in value) {
        const member: unknown = (value as Record<string, unknown>)[key];
        if (member !== undefined) {
          path.push(key);
          const problem = findProblem(member, path);
          if (problem !== undefined) {
            return problem;
          }
          path.pop();
        }
      }
      return undefined;
    }
    default:
      return `must be JSON, not ${value === undefined ? "undefined" : `a ${typeof value}`}`;
  }
}

/**
 * Whether an object with this prototype is plain: made by a literal, `JSON.parse` or `Object.create(null)`.
 * An object from another realm, such as an iframe, has that realm's `Object.prototype`, which is a
 * prototype-less object whose `constructor` points back at it, so it counts too.
 */
function isPlainPrototype(prototype: unknown): boolean {
  if (prototype === null || prototype === OBJECT_PROTOTYPE) {
    return true;
  }
  if (
    typeof prototype !== "object" ||
    Object.getPrototypeOf(prototype) !== null ||
    !Object.hasOwn(prototype, "constructor")
  ) {
    return false;
  }
  const { constructor } = prototype as { constructor: unknown };
  return typeof constructor === "function" && constructor.prototype === prototype;
}

const INDEX = /^(?:0|[1-9]\d*)$/;
/** One more than the largest array index. */
const MAX_LENGTH = 2 ** 32 - 1;

/** Whether `key` names an array item: a canonical integer below 2³² − 1, as JSON writes items. */
function isArrayIndex(key: string): boolean {
  return INDEX.test(key) && Number(key) < MAX_LENGTH;
}

/**
 * Whether `JSON.stringify` would store what a `toJSON` method returns instead of `value` itself. A
 * member named `toJSON` that is not a function is plain data.
 */
function hasToJson(value: object): boolean {
  return typeof (value as { toJSON?: unknown }).toJSON === "function";
}

/** Member names quoted in a message: identifiers a caller wrote, never something that looks like data. */
const IDENTIFIER = /^[A-Za-z_$][\w$]{0,63}$/;

function formatPath(path: readonly (string | number)[]): string {
  let text = "value";
  for (const segment of path) {
    text += typeof segment === "number" ? `[${segment}]` : IDENTIFIER.test(segment) ? `.${segment}` : "[member]";
  }
  return text;
}
