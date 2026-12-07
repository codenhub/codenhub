/** An option name a message may quote, since it is an identifier the caller wrote, not a value. */
const OPTION_NAME = /^[A-Za-z_$][\w$]{0,63}$/;

/**
 * Reads an options argument: it must be an object, and every own enumerable key must be a documented
 * option, so a misspelled `prefx` fails when the function is called instead of being ignored.
 *
 * @param known - Every documented option.
 * @throws TypeError when `options` is not an object or holds an unknown option.
 */
export function readOptions(
  options: unknown,
  known: readonly string[],
  functionName: string,
): Readonly<Record<string, unknown>> {
  if (typeof options !== "object" || options === null) {
    throw new TypeError(`${functionName}: options must be an object.`);
  }
  for (const name of Object.keys(options)) {
    if (!known.includes(name)) {
      throw new TypeError(`${functionName}: options.${OPTION_NAME.test(name) ? name : "[member]"} is not an option.`);
    }
  }
  return options as Readonly<Record<string, unknown>>;
}
