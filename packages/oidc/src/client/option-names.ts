/** An option name a TypeError may quote, since it is an identifier, not a value: a misspelt `login_hint` is common. */
const OPTION_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

/** The name a message quotes for an unknown member: the name itself when it looks like an identifier. */
export const optionLabel = (name: string): string => (OPTION_NAME.test(name) ? name : "a member");

/**
 * Throws when `value` has an own enumerable string key that `known` does not list, so a misspelt option fails at the
 * call instead of being dropped. A member whose value is `undefined` still counts. `path` starts the message, such as
 * `createClient: auth.`, and the name is quoted only when it looks like an identifier, so a key holding a character an
 * identifier cannot, such as a URL or a JWT passed as a key by mistake, is not echoed.
 */
export function rejectUnknownOptions(value: object, known: ReadonlySet<string>, path: string): void {
  const name = Object.keys(value).find((key) => !known.has(key));
  if (name !== undefined) {
    throw new TypeError(`${path}${optionLabel(name)} is not an option`);
  }
}
