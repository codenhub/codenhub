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
  /**
   * Stores `value` under `key`, replacing what was there. It resolves once the backend has accepted it.
   *
   * @param expiresAt - When the value expires, in milliseconds since the epoch, or `undefined` when it
   *   never does. A hint only: the expiry is also in `value`, which stays the truth, so a driver may
   *   ignore it. A driver that implements {@link StoreDriver.expiries} from its own record of expiries
   *   keeps that record with it, and drops a key's expiry when it is `undefined`.
   */
  set(key: string, value: string, expiresAt?: number): MaybePromise<void>;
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
  /**
   * Optional. Gives the expiry of every key under `prefix` that has one, so `keys()` and
   * `removeExpired()` need not read every value. Without it, the store reads them.
   *
   * @returns Each key with an expiry, mapped to it in milliseconds since the epoch; a key that never
   *   expires is left out.
   */
  expiries?(prefix: string): MaybePromise<ReadonlyMap<string, number>>;
  /**
   * Optional. Reads the text stored under each of `keys` at once, so a backend that reads several keys
   * in one request or transaction can. Without it, the store calls {@link StoreDriver.get} once per key.
   *
   * @returns The text for each key, in the order of `keys`, or `undefined` for a key with nothing stored.
   */
  getMany?(keys: readonly string[]): MaybePromise<readonly (string | undefined)[]>;
  /**
   * Optional. Reads every key that starts with `prefix` together with its text, as one listing. Without
   * it, the store lists the keys, then reads them as {@link StoreDriver.getMany} does.
   *
   * @returns Each key and its text, in any order; the store sorts them.
   */
  entries?(prefix: string): MaybePromise<readonly (readonly [key: string, value: string])[]>;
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
  /**
   * How long a value lives, in milliseconds, when `set` or `update` gives no `ttl` of its own. Past it,
   * the value reads as absent, until {@link Store.removeExpired} deletes it.
   *
   * @defaultValue None: values never expire.
   */
  readonly ttl?: number;
}

/** What {@link Store.set} and {@link Store.update} take. */
export interface StoreWriteOptions {
  /**
   * How long the value lives, in milliseconds from the call: a positive finite number. It replaces the
   * store's `ttl` for this write.
   */
  readonly ttl?: number;
}

/** What {@link Store.getMany} and {@link Store.entries} take. */
export interface StoreReadOptions {
  /**
   * When `true`, a value that is not JSON or that the schema rejects is left out and its key reported in
   * the result's `invalid`, instead of rejecting the whole read with `store.invalid_value`. A failing
   * backend still rejects.
   */
  readonly skipInvalid?: boolean;
}

/**
 * Why a value could not be read: `not_json` when the stored text is not JSON, or starts with an expiry
 * header this version does not read, and `schema` when the store's schema rejected it.
 */
export type StoreInvalidReason = "not_json" | "schema";

/** A key whose value could not be read, as `skipInvalid` reports it. It never holds the value. */
export interface StoreInvalidValue {
  /** The key, without the store's prefix. */
  readonly key: string;
  readonly reason: StoreInvalidReason;
}

/** What {@link Store.getMany} resolves to with `skipInvalid: true`. */
export interface StoreGetManyResult<TValue> {
  /** The value of each key, in the order asked, with `undefined` for a missing, expired or invalid one. */
  values: (TValue | undefined)[];
  /** Each key whose value could not be read, once, in the order asked. */
  invalid: StoreInvalidValue[];
}

/** What {@link Store.entries} resolves to with `skipInvalid: true`. */
export interface StoreEntriesResult<TValue> {
  /** Each key whose value could be read, and its value, sorted by key. */
  entries: [key: string, value: TValue][];
  /** Each key whose value could not be read, sorted by key. */
  invalid: StoreInvalidValue[];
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
 * A value whose lifetime (`ttl`) has passed reads as absent: `get` gives `undefined`, `has` gives
 * `false`, and `keys` leaves it out. Reads never delete it; {@link Store.removeExpired} does.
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
   * @returns The value, or `undefined` when nothing is stored or the value has expired.
   * @throws {@link StoreError} `store.read_failed` when the backend fails, or `store.invalid_value` when the
   *   stored text is not JSON or the schema rejects it.
   */
  get(key: string): Promise<TValue | undefined>;
  /**
   * Reads the values stored under several keys at once: in one request or transaction on drivers that
   * can, such as IndexedDB and Workers KV, and otherwise one read per key, all started together. The
   * calls on those keys made before it finish first, and those made after it wait for it.
   *
   * @param keys - The keys to read; a key may appear more than once.
   * @param options - `skipInvalid: true` resolves with the values that could be read and the keys that
   *   could not, as a {@link StoreGetManyResult}, instead of rejecting on an invalid value.
   * @returns The value of each key, in the order of `keys`, with `undefined` for a key with nothing
   *   stored or whose value has expired.
   * @throws TypeError when `keys` is not an array, one of them is not a valid key, or an option is
   *   unknown or of the wrong type.
   * @throws {@link StoreError} as {@link Store.get} does, when the read of any key fails or, without
   *   `skipInvalid`, any value is invalid; no values are returned then.
   */
  getMany(
    keys: readonly string[],
    options?: StoreReadOptions & { readonly skipInvalid?: false },
  ): Promise<(TValue | undefined)[]>;
  getMany(
    keys: readonly string[],
    options: StoreReadOptions & { readonly skipInvalid: true },
  ): Promise<StoreGetManyResult<TValue>>;
  getMany(
    keys: readonly string[],
    options?: StoreReadOptions,
  ): Promise<(TValue | undefined)[] | StoreGetManyResult<TValue>>;
  /**
   * Stores `value` under `key`. The value is copied when the call is made, so changing it afterwards
   * changes nothing stored.
   *
   * @param options - A `ttl` for this value, which replaces the store's. Its lifetime counts from the call.
   * @throws TypeError when `value` is not JSON (see {@link JsonValue}), or `options.ttl` is not a positive
   *   finite number.
   * @throws {@link StoreError} `store.write_failed`, or `store.quota_exceeded` when the backend is full.
   */
  set(key: string, value: TInput, options?: StoreWriteOptions): Promise<void>;
  /**
   * Reports whether a value that has not expired is stored under `key`, without parsing or validating it.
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
   * An expired value reaches `updater` as `undefined`. Without `options.ttl`, the new value keeps the
   * current value's expiry, so a window that started with the first write still ends when it would have;
   * pass `ttl` to restart the lifetime, as a session that slides with each request does. When there is
   * no current value, the new one takes `options.ttl` or the store's `ttl`.
   *
   * @param options - A `ttl` for the new value, counted from when it is written.
   * @returns What `updater` returned, which is what is now stored, or `undefined` when it removed the key.
   *   The schema does not run on it.
   * @throws TypeError when `options.ttl` is not a positive finite number.
   * @throws {@link StoreError} as {@link Store.get} does, in which case `updater` is not called and nothing
   *   is written, and as {@link Store.set} does. An error `updater` throws rejects the call unchanged.
   */
  update(key: string, updater: StoreUpdater<TValue, TInput>, options?: StoreWriteOptions): Promise<TInput | undefined>;
  /**
   * Lists the keys of this store whose values have not expired, without its prefix, sorted by UTF-16
   * code unit. On a driver that does not implement {@link StoreDriver.expiries}, such as the file system,
   * this reads every value.
   *
   * @throws {@link StoreError} `store.read_failed` when the backend fails.
   */
  keys(): Promise<string[]>;
  /**
   * Reads every key of this store with its value, leaving out expired values: in one request or
   * transaction on drivers that can, such as IndexedDB, and otherwise as `keys()` followed by
   * {@link Store.getMany}.
   *
   * @param options - `skipInvalid: true` resolves with the entries that could be read and the keys that
   *   could not, as a {@link StoreEntriesResult}, instead of rejecting on an invalid value.
   * @returns Each key, without the prefix, and its value, sorted by key as `keys()` sorts.
   * @throws TypeError when an option is unknown or of the wrong type.
   * @throws {@link StoreError} `store.read_failed` when the backend fails, or, without `skipInvalid`,
   *   `store.invalid_value` when any value is not JSON or the schema rejects it; no entries are returned then.
   */
  entries(options?: StoreReadOptions & { readonly skipInvalid?: false }): Promise<[key: string, value: TValue][]>;
  entries(options: StoreReadOptions & { readonly skipInvalid: true }): Promise<StoreEntriesResult<TValue>>;
  entries(options?: StoreReadOptions): Promise<[key: string, value: TValue][] | StoreEntriesResult<TValue>>;
  /**
   * Removes every key of this store: keys outside its prefix stay. A key equal to the prefix itself,
   * which only a store with a shorter prefix can write, is removed too.
   *
   * @throws {@link StoreError} `store.write_failed`, or `store.quota_exceeded` when the backend reports
   *   itself full; either may leave some keys removed.
   */
  clear(): Promise<void>;
  /**
   * Deletes every value of this store that has expired. Nothing deletes them otherwise: call it from a
   * timer, at startup, from a Durable Object's `alarm()` or from a Cron Trigger. A key written again
   * before its turn is never deleted.
   *
   * @throws {@link StoreError} `store.read_failed` when listing fails, or `store.write_failed` when any
   *   deletion fails, once every deletion has finished; calling it again finishes the work.
   */
  removeExpired(): Promise<void>;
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
