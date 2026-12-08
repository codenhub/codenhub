import type { StandardSchemaV1 } from "./standard-schema";

/** A value or a promise of it; a driver may answer synchronously when its backend does. */
export type MaybePromise<T> = T | Promise<T>;

/**
 * The backend a store reads and writes: a flat map from string keys to string values.
 *
 * @remarks
 * A driver only moves text. The store owns everything else: it checks keys, encodes values as JSON,
 * parses and validates what it reads, orders calls on each key, and wraps every failure a driver throws
 * in a {@link StoreError}. A driver therefore throws whatever its backend throws and never catches to
 * hide a failure. Every method may return a value or a promise of it.
 *
 * The keys a driver receives already carry the store's prefix, and the store never passes an empty key.
 */
export interface StoreDriver {
  /**
   * Reads the text stored under `key`.
   *
   * @returns The text, or `undefined` when nothing is stored under `key`.
   */
  get(key: string): MaybePromise<string | undefined>;
  /** Stores `value` under `key`, replacing what was there. It resolves once the backend has accepted it. */
  set(key: string, value: string): MaybePromise<void>;
  /** Removes `key`. Removing a key that is not there succeeds. */
  delete(key: string): MaybePromise<void>;
  /**
   * Lists every stored key that starts with `prefix`; an empty prefix lists every key.
   *
   * @returns The keys in any order; the store sorts them.
   */
  keys(prefix: string): MaybePromise<readonly string[]>;
  /** Removes every key that starts with `prefix`; an empty prefix removes every key the driver holds. */
  clear(prefix: string): MaybePromise<void>;
}

/** What {@link createStore} takes. */
export interface StoreOptions {
  /** Where values live, such as {@link memoryDriver} or {@link indexedDbDriver}. */
  readonly driver: StoreDriver;
  /**
   * Text the store puts before every key it gives the driver, so several stores share one driver
   * without seeing each other's keys. `keys()` and `clear()` cover only this prefix. Give stores on one
   * driver prefixes where neither starts the other, such as `draft:` and `drafts:`: a store with prefix
   * `draft` would list and clear the keys of one with prefix `drafts:`.
   *
   * @defaultValue `""`, which makes the store see every key the driver holds.
   */
  readonly prefix?: string;
}

/** What {@link createStore} takes with a schema: every stored value is validated when it is read. */
export interface StoreSchemaOptions<TSchema extends StandardSchemaV1> extends StoreOptions {
  /**
   * A Standard Schema validator, such as one from `@codenhub/validation`, zod or valibot. Every value
   * read is passed through it, and the store returns the schema's output.
   */
  readonly schema: TSchema;
}

/**
 * Called by {@link Store.update} with the value stored now.
 *
 * @typeParam TValue - What the store reads.
 * @typeParam TInput - What the store writes; with a schema, the schema's input.
 * @param current - The stored value, or `undefined` when there is none.
 * @returns The value to store, or `undefined` to remove the key.
 */
export type StoreUpdater<TValue, TInput = TValue> = (current: TValue | undefined) => MaybePromise<TInput | undefined>;

/**
 * Typed, validated access to the keys under one prefix of a {@link StoreDriver}.
 *
 * @remarks
 * Every method returns a promise. Calls that name the same key through stores sharing one driver
 * object run one after another in call order, so an {@link Store.update} never loses a change made
 * through that driver object.
 *
 * Failures reject: a key that is empty, too long or not well-formed Unicode, and a value that is not
 * JSON, with a `TypeError`; a failing backend or a stored value that does not parse or validate, with a
 * {@link StoreError}.
 *
 * @typeParam TValue - What every key holds, as read. With a schema it is the schema's output.
 * @typeParam TInput - What `set` and `update` write. With a schema it is the schema's input, so a
 *   field the schema fills in with a default may be left out; without one it is `TValue`.
 */
export interface Store<TValue, TInput = TValue> {
  /**
   * Reads the value stored under `key`.
   *
   * @returns The value, or `undefined` when nothing is stored.
   * @throws {@link StoreError} `store.read_failed` when the backend fails, or `store.invalid_value` when the
   *   stored text is not JSON or the schema rejects it.
   */
  get(key: string): Promise<TValue | undefined>;
  /**
   * Stores `value` under `key`. The value is copied when the call is made, so changing it afterwards
   * changes nothing stored.
   *
   * @throws TypeError when `value` is not JSON: see {@link JsonValue}.
   * @throws {@link StoreError} `store.write_failed`, or `store.quota_exceeded` when the backend is full.
   */
  set(key: string, value: TInput): Promise<void>;
  /**
   * Reports whether anything is stored under `key`, without parsing or validating it.
   *
   * @throws {@link StoreError} `store.read_failed` when the backend fails.
   */
  has(key: string): Promise<boolean>;
  /**
   * Removes `key`. Removing a key that is not there succeeds.
   *
   * @throws {@link StoreError} `store.write_failed`, or `store.quota_exceeded` when the backend reports
   *   itself full.
   */
  delete(key: string): Promise<void>;
  /**
   * Reads the value under `key`, passes it to `updater`, and stores what it returns, with no other call
   * on that key through the same driver object in between. While `updater` runs, the key is held, so
   * `updater` must not await another call on that key, or `keys()` or `clear()` of a store covering it,
   * through the same driver object: that call waits for the update, and neither finishes.
   *
   * @returns What `updater` returned, which is what is now stored, or `undefined` when it removed the key.
   *   The schema does not run on it.
   * @throws {@link StoreError} as {@link Store.get} does, in which case `updater` is not called and nothing
   *   is written, and as {@link Store.set} does. An error `updater` throws rejects the call unchanged.
   */
  update(key: string, updater: StoreUpdater<TValue, TInput>): Promise<TInput | undefined>;
  /**
   * Lists the keys of this store, without its prefix, sorted by UTF-16 code unit.
   *
   * @throws {@link StoreError} `store.read_failed` when the backend fails.
   */
  keys(): Promise<string[]>;
  /**
   * Removes every key of this store: keys outside its prefix stay. A key equal to the prefix itself,
   * which only a store with a shorter prefix can write, is removed too.
   *
   * @throws {@link StoreError} `store.write_failed`, or `store.quota_exceeded` when the backend reports
   *   itself full; either may leave some keys removed.
   */
  clear(): Promise<void>;
}

/**
 * A value JSON represents exactly, which is what every driver stores and reads back unchanged.
 *
 * @remarks
 * Numbers must be finite. Objects must be plain: created by a literal, `JSON.parse` or
 * `Object.create(null)`. A `Date`, `Map`, class instance, `bigint`, function or `undefined` inside an
 * array is refused, since JSON would change or drop it, and so is an array with members besides its
 * items, such as a regular expression match. An object member whose value is `undefined` is
 * left out, as `JSON.stringify` does, so it still reads back as `undefined`.
 */
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue | undefined };
