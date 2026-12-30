import type { AnyValidator, AsyncRest, AsyncSchema, Infer, InferInput, MessageOptions, Rest } from "../core/types";
import { picking, type ListedKey, type Omitted, type Reshaped } from "./reshape";

/**
 * Creates an object validator without the named properties of another.
 *
 * @remarks
 * The validator must be one `object`, `strictObject`, `looseObject` or `objectWithRest` made, since
 * its shape is read from what it describes itself with. The new object treats the keys its shape does not
 * list as that one does, so a strict object stays strict, and keeps its `message` unless one is given
 * here. A validator of unknown keys is kept too, and validates a property left out when the input has it.
 * One with checks is refused: a check
 * reads the whole object and may read a property that is left out, so give the checks the smaller object
 * needs here instead.
 *
 * @example
 * ```ts
 * const user = object({ id: uuid(), name: string(), password: string({ min: 12 }) });
 * const profile = omit(user, ["password"]);
 * type Profile = Infer<typeof profile>; // { id: string; name: string }
 * ```
 *
 * @typeParam TValidator - The object validator to omit from.
 * @typeParam TKey - The properties left out.
 * @param validator - A validator made by `object`, `strictObject`, `looseObject` or `objectWithRest`, without checks.
 * @param keys - The properties to leave out, each of which the object has.
 * @param rest - Options, each replacing the one of its name in the object, then checks on the new object.
 * @returns A validator made by the same factory, of the other properties.
 * @throws {TypeError} When the validator was not made by `object`, `strictObject`, `looseObject` or `objectWithRest`, has checks, or lacks one of the keys.
 */
export function omit<TValidator extends AnyValidator<object>, const TKey extends ListedKey<Infer<TValidator>>>(
  validator: TValidator,
  keys: readonly TKey[],
  ...rest: Rest<Omitted<Infer<TValidator>, TKey>, MessageOptions>
): Reshaped<TValidator, Omitted<Infer<TValidator>, TKey>, Omitted<InferInput<TValidator>, TKey>>;
export function omit<TValidator extends AnyValidator<object>, const TKey extends ListedKey<Infer<TValidator>>>(
  validator: TValidator,
  keys: readonly TKey[],
  ...rest: AsyncRest<Omitted<Infer<TValidator>, TKey>, MessageOptions>
): AsyncSchema<Omitted<Infer<TValidator>, TKey>, Omitted<InferInput<TValidator>, TKey>>;
/* @__NO_SIDE_EFFECTS__ */
export function omit(validator: AnyValidator, keys: readonly unknown[], ...rest: unknown[]): AnyValidator {
  return picking("omit", validator, keys, false, rest);
}
