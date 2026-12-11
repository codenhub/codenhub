/**
 * A predictable error shape representing a normalized application error. Its own fields other than
 * `stack` cannot be changed or removed, though frameworks can still add properties of their own.
 *
 * Implements the standard JavaScript `Error` interface and adds classification,
 * localization support, and original error wrapping. An explicit `toJSON` keeps JSON
 * serialization limited to the normalized fields, excluding diagnostic `cause` and
 * `originalError` values on every engine.
 */
export interface AppError extends Error {
  /**
   * The classification of this error, denoting whether it was explicitly mapped
   * as a known error, matched heuristically, or completely unknown.
   */
  readonly type: AppErrorType;

  /**
   * The registry identifier that classified this error: the code a matched `ErrorCodeAlias` names,
   * else the matched code, or the matched error name when no code matched. `null` for a message,
   * prefix, or pattern match without an alias and for unknown errors. Use it to branch on a
   * specific failure; branch on `messageKey` for a built-in preset mapping matched by message,
   * prefix, or pattern, which has no code.
   */
  readonly code: string | null;

  /**
   * An optional localization key from matched registry feedback,
   * suitable for displaying translated messages to consumers.
   */
  readonly messageKey: string | null;

  /**
   * The optional source namespace, module, or package (e.g., `my-app.auth`, `supabase.database`)
   * that originally produced the error.
   */
  readonly source: AppErrorSource;

  /**
   * The original top-level value passed to the factory. Nested wrapper values are
   * inspected for classification but are not stored as this property.
   * This diagnostic value is non-enumerable on errors created by this package.
   */
  readonly originalError: unknown;

  /**
   * Whether the call that raised the matched failure can be repeated as it is, without user
   * intervention and without the risk that it runs twice. True only for failures that happen
   * before that call takes effect, such as a refused connection. The call can sit several wrappers
   * down, and the flag says nothing about the operation around it: a `publish()` that uploads a
   * file and then fails to save a record is retryable for the save, not for `publish()`. Retry on
   * it only where the code made the failing call itself. It holds for an error the local runtime
   * raised; a code copied into a response body says nothing about the request that carried it.
   */
  readonly isRetryable: boolean;

  /**
   * Structured data a caller attached with the `details` option, such as the form field that
   * failed, or `null`. It holds only JSON values, is frozen, and is included in `toJSON()`, so it
   * crosses a boundary with the error. Never read from the raw error, so nothing reaches it that
   * the code did not put there on purpose.
   */
  readonly details: Readonly<Record<string, unknown>> | null;

  /**
   * Produces the normalized fields used by `JSON.stringify`, excluding the diagnostic
   * `cause` and `originalError` values.
   *
   * @returns The safe, serializable projection of this error.
   */
  toJSON(): {
    name: string;
    message: string;
    type: AppErrorType;
    code: string | null;
    messageKey: string | null;
    source: AppErrorSource;
    isRetryable: boolean;
    details: Readonly<Record<string, unknown>> | null;
  };
}

/**
 * Options configuration for controlling how raw error values are normalized into `AppError` instances.
 */
export interface AppErrorOptions {
  /**
   * The fallback error message to use when the error cannot be matched in the registry.
   * Must be a non-empty string.
   *
   * @defaultValue `DEFAULT_APP_ERROR_MESSAGE`
   */
  fallbackMessage?: string;

  /**
   * The specific error registry to query for classifications. Must expose the read-facing
   * registry surface.
   *
   * @defaultValue The global registry retrieved by `getErrorRegistry()`.
   */
  registry?: ErrorRegistry | ReadonlyErrorRegistry;

  /**
   * The maximum depth to unwrap nested error wrappers (e.g. cause, originalError).
   * Must be an integer from 0 through 3. At 3, a `cause` chain alone is followed further, to a
   * depth of 8; a lower value stops every field at that depth.
   *
   * @defaultValue 3
   */
  maxDepth?: number;

  /**
   * Structured data to attach to the error as `details`, such as `{ field: "email" }`. Must be a
   * plain object that `JSON.stringify` can write, nested at most 8 levels deep. What is kept is what
   * `JSON.stringify` writes, as the error will be sent: a `Date` becomes its ISO text, `NaN` and
   * `Infinity` become `null`, and a key whose value is `undefined` or a function is dropped. A bigint
   * or a cycle, which it cannot write, is rejected. It is copied and frozen. An existing AppError
   * keeps the details it has and gains only the keys it lacks.
   */
  details?: Readonly<Record<string, unknown>>;
}

/**
 * The classification level of a normalized application error.
 *
 * - `"known"`: Matched explicitly in the registry (by code, name, exact message, or prefix).
 * - `"heuristic"`: Matched heuristically via regex patterns in the registry.
 * - `"unknown"`: Could not be resolved/classified by the active registry.
 *
 * The type says how the error was matched, not how serious it is: a defect such as a missing
 * table is `"known"` when its code is registered, and an offline user is `"heuristic"` when a
 * pattern matched. Branch on `code` or `messageKey` to decide what to report.
 */
export type AppErrorType = "known" | "heuristic" | "unknown";

/**
 * The namespace or subsystem label (e.g., `browser`, `supabase.auth`) representing
 * where the error originated.
 */
export type AppErrorSource = string | null;

/**
 * The structured feedback returned when a registry matches an error.
 * Defines the safe user-facing message and metadata to attach to the `AppError`.
 */
export interface ErrorFeedback {
  /**
   * A safe, user-facing error message description.
   */
  message: string;

  /**
   * Only an `ErrorCodeAlias` names a code. At runtime a `code` beside a `message` is ignored, so
   * the entry stays feedback with words of its own.
   */
  code?: never;

  /**
   * An optional localization key; any non-empty string. Built-in presets use dot-separated
   * lower-camel-case keys under the `error` namespace.
   */
  messageKey?: string;

  /**
   * An optional source label; any non-empty string. Built-in presets use dot-separated
   * lowercase kebab-case segments (e.g. `supabase.auth`).
   */
  source?: string;

  /**
   * Whether the call that raises this failure can be repeated as it is, without user intervention
   * and without the risk that it runs twice.
   *
   * @defaultValue `false`
   */
  isRetryable?: boolean;

  /**
   * Whether this entry matches only a `DOMException`, the class browsers and Node.js raise for
   * Web API failures, and not an application's or a library's own error that has the same name or
   * message. The `codes` bucket rejects it, because a `DOMException`'s numeric `code` is never read.
   *
   * @defaultValue `false`
   */
  domExceptionOnly?: boolean;
}

/**
 * A mapping that names a registered code instead of carrying words of its own.
 *
 * A match on it resolves through the registry's `codes` bucket: the error takes the named `code`
 * and that code's `message`, `messageKey`, `source`, and `isRetryable`, and keeps the `type` the
 * match itself earns (`"heuristic"` for a pattern). An alias whose code is not registered, or is
 * itself an alias, matches nothing. It lets the code that recognizes a failure name it without
 * wording it, and gives the same failure one `code` however it was matched.
 */
export interface ErrorCodeAlias {
  /** The registered code this mapping stands for; any non-empty string. */
  code: string;
  message?: never;
  messageKey?: never;
  source?: never;
  isRetryable?: never;

  /**
   * Whether this entry matches only a `DOMException`, as `ErrorFeedback.domExceptionOnly`
   * describes. It applies to the entry that names the code, not to the code it names.
   *
   * @defaultValue `false`
   */
  domExceptionOnly?: boolean;
}

/**
 * What a registry entry maps an identifier to: words of its own, or the code whose words it uses.
 */
export type ErrorMapping = ErrorFeedback | ErrorCodeAlias;

/**
 * A registry bucket for storing and retrieving deterministic string-based error mappings
 * (such as error codes, error names, or exact messages).
 */
export interface ErrorRegistryBucket {
  /**
   * Adds or replaces error feedback for a given identifier.
   * Code and name buckets trim whitespace. Message buckets also strip trailing sentence punctuation.
   *
   * @param identifier - The exact identifier to match (e.g., `"23505"`, `"AbortError"`).
   * @param feedback - The feedback metadata to attach to this identifier.
   * @throws {TypeError} If the identifier is empty or feedback is invalid.
   */
  add(identifier: string, feedback: ErrorMapping): void;

  /**
   * Adds or replaces multiple feedback entries from a list of tuple definitions.
   *
   * @param entries - List of tuples containing [identifier, feedback].
   * @throws {TypeError} If any identifier or feedback in the list is invalid. No entries are added on failure.
   */
  addList(entries: readonly (readonly [identifier: string, feedback: ErrorMapping])[]): void;

  /**
   * Clears all mapped entries from this registry bucket.
   */
  clear(): void;

  /**
   * Retrieves the frozen feedback mapping for the specified identifier.
   *
   * @param identifier - The exact error identifier to lookup.
   * @returns The matched frozen feedback mapping, or `undefined` if not found.
   */
  get(identifier: string): Readonly<ErrorMapping> | undefined;

  /**
   * Removes error feedback mapped to the specified identifier.
   * Uses the same bucket-specific normalization as `add`.
   *
   * @param identifier - The exact identifier to delete.
   * @returns True if an element in the bucket existed and has been removed, or false if the element does not exist.
   * @throws {TypeError} If the identifier is not a non-empty string.
   */
  delete(identifier: string): boolean;

  /**
   * Returns every mapping stored in the bucket, in insertion order.
   *
   * The returned list, its entries, and their feedback are frozen.
   *
   * @returns Frozen list of [identifier, feedback] entries.
   */
  values(): readonly (readonly [identifier: string, feedback: Readonly<ErrorMapping>])[];
}

/**
 * Represents a registered message prefix definition and its feedback mapping.
 */
export type ErrorPrefixDefinition = ErrorMapping & {
  /**
   * The message prefix matched after trimming trailing sentence punctuation.
   */
  prefix: string;
};

/**
 * Represents a registered regex pattern definition and its feedback mapping.
 */
export type ErrorPatternDefinition = ErrorMapping & {
  /**
   * The RegExp instance used to evaluate heuristic error matches.
   */
  pattern: RegExp;
};

/**
 * A registry bucket for storing and matching error classifications based on message prefixes.
 */
export interface ErrorPrefixRegistryBucket {
  /**
   * Adds or replaces feedback for a given message prefix.
   * Strips trailing punctuation from the prefix before registration.
   *
   * @param prefix - The message prefix to register (e.g., `"Upload failed:"`).
   * @param feedback - The feedback metadata to assign when matching this prefix.
   * @throws {TypeError} If the prefix is empty or feedback is invalid.
   */
  add(prefix: string, feedback: ErrorMapping): void;

  /**
   * Adds or replaces multiple prefix feedback definitions from a list of tuples.
   *
   * @param entries - List of tuples containing [prefix, feedback].
   * @throws {TypeError} If any entry is invalid. No entries are added on failure.
   */
  addList(entries: readonly (readonly [prefix: string, feedback: ErrorMapping])[]): void;

  /**
   * Clears all registered prefix definitions from this bucket.
   */
  clear(): void;

  /**
   * Removes prefix-based feedback definition for the specified prefix.
   * Strips trailing punctuation from the prefix before deletion.
   *
   * @param prefix - The message prefix to delete.
   * @returns True if the prefix definition existed and has been removed; otherwise, false.
   * @throws {TypeError} If the prefix is not a non-empty string.
   */
  delete(prefix: string): boolean;

  /**
   * Returns every registered prefix definition, ordered from longest to shortest prefix.
   *
   * The returned list and its definitions are frozen.
   *
   * @returns Frozen list of prefix definitions.
   */
  values(): readonly Readonly<ErrorPrefixDefinition>[];
}

/**
 * A registry bucket for storing and matching error classifications heuristically using RegExp patterns.
 */
export interface ErrorPatternRegistryBucket {
  /**
   * Adds or replaces a RegExp pattern and its feedback mapping. The last pattern added that matches
   * a message wins, passing over an alias whose code resolves to nothing, and a pattern added again
   * counts as the last one added.
   *
   * @param pattern - The regular expression to evaluate against error messages.
   * @param feedback - The feedback metadata to attach on pattern match.
   * @throws {TypeError} If the pattern is not a RegExp or feedback is invalid.
   */
  add(pattern: RegExp, feedback: ErrorMapping): void;

  /**
   * Adds or replaces multiple RegExp pattern definitions from a list of tuples.
   *
   * @param entries - List of tuples containing [pattern, feedback].
   * @throws {TypeError} If any entry is invalid. No entries are added on failure.
   */
  addList(entries: readonly (readonly [pattern: RegExp, feedback: ErrorMapping])[]): void;

  /**
   * Clears all registered patterns from this bucket.
   */
  clear(): void;

  /**
   * Removes a RegExp pattern and its feedback mapping.
   *
   * @param pattern - The regular expression to remove.
   * @returns True if the pattern existed and has been removed; otherwise, false.
   * @throws {TypeError} If `pattern` is not a RegExp.
   */
  delete(pattern: RegExp): boolean;

  /**
   * Returns every registered pattern definition in the order added, with a pattern added again at
   * the end.
   *
   * The returned list, its definitions, and their RegExp instances are frozen. Sharing the
   * RegExp instances is safe because global and sticky flags are stripped on registration,
   * leaving them stateless.
   *
   * @returns Frozen list of pattern definitions.
   */
  values(): readonly Readonly<ErrorPatternDefinition>[];
}

/**
 * A collection of mutable exact and heuristic error buckets used to classify unknown errors.
 * Bucket references are read-only and cannot be replaced.
 */
export interface ErrorRegistry {
  /**
   * Mappings for exact error codes, typically returned by database systems or APIs.
   * The bucket contents are mutable, but the bucket reference cannot be replaced.
   */
  readonly codes: ErrorRegistryBucket;

  /**
   * Mappings for exact error names, typically found on native `Error.name` or `DOMException.name` properties.
   */
  readonly names: ErrorRegistryBucket;

  /**
   * Mappings for exact error messages (matched after trimming whitespace and trailing punctuation).
   */
  readonly messages: ErrorRegistryBucket;

  /**
   * Mappings for matching errors by message prefixes (e.g., longest prefix match wins).
   */
  readonly prefixes: ErrorPrefixRegistryBucket;

  /**
   * Heuristic mappings for matching errors using RegExp patterns. Matches are classified as `"heuristic"`,
   * and the last pattern added that matches wins, passing over an alias whose code resolves to nothing.
   */
  readonly patterns: ErrorPatternRegistryBucket;

  /**
   * Clears all mappings from every bucket in this registry.
   */
  clear(): void;

  /**
   * Merges all mappings from the source registry into this registry, overwriting matching identifiers.
   * Leaves this registry unchanged when reading or validating the source fails.
   *
   * @param registry - The source registry to merge. Accepts both mutable and read-only registries.
   * @throws {TypeError} If the source does not implement the readable registry interface or
   * contains an invalid registry entry.
   */
  merge(registry: ErrorRegistry | ReadonlyErrorRegistry): void;
}

/**
 * An immutable snapshot of an error registry returned by `freezeRegistry`.
 *
 * Exposes only the read-facing surface of each bucket at both type and runtime levels.
 * Suitable as a preset source passed to `createErrorRegistry` or `merge`.
 */
export interface ReadonlyErrorRegistry {
  /** Read-only view of code mappings. */
  readonly codes: Pick<ErrorRegistryBucket, "get" | "values">;
  /** Read-only view of name mappings. */
  readonly names: Pick<ErrorRegistryBucket, "get" | "values">;
  /** Read-only view of message mappings. */
  readonly messages: Pick<ErrorRegistryBucket, "get" | "values">;
  /** Read-only view of prefix definitions. */
  readonly prefixes: Pick<ErrorPrefixRegistryBucket, "values">;
  /** Read-only view of pattern definitions. */
  readonly patterns: Pick<ErrorPatternRegistryBucket, "values">;
}
