import type {
  ErrorCodeAlias,
  ErrorFeedback,
  ErrorMapping,
  ErrorPatternDefinition,
  ErrorPatternRegistryBucket,
  ErrorPrefixDefinition,
  ErrorPrefixRegistryBucket,
  ErrorRegistryBucket,
} from "./types";

const ERROR_IDENTIFIER_TRAILING_PUNCTUATION = ".!?";
const WHITESPACE = /\s/;

const isTrailingNoise = (character: string): boolean =>
  ERROR_IDENTIFIER_TRAILING_PUNCTUATION.includes(character) || WHITESPACE.test(character);

/**
 * Normalizes an error identifier by trimming whitespace and stripping trailing punctuation (like `.`, `!`, `?`).
 *
 * The result is a fixed point: normalizing it again changes nothing, so a stored key survives the
 * second pass it gets on lookup and on merge.
 *
 * @internal
 * @param identifier - The raw error identifier string.
 * @returns The normalized error identifier string.
 */
export const normalizeErrorMessage = (identifier: string): string => {
  const trimmedIdentifier = identifier.trim();

  // Scanned from the end by hand: a `/[.!?\s]+$/` replace retries every run in the text, which
  // is quadratic on a long message an attacker can shape.
  let end = trimmedIdentifier.length;
  while (end > 0 && isTrailingNoise(trimmedIdentifier[end - 1])) {
    end -= 1;
  }

  return trimmedIdentifier.slice(0, end);
};

/** @internal */
export const normalizeExactErrorIdentifier = (identifier: string): string => {
  return identifier.trim();
};

const assertValidDomExceptionOnly: (value: unknown) => asserts value is boolean | undefined = (value) => {
  if (value !== undefined && typeof value !== "boolean") {
    throw new TypeError("Error registry feedback.domExceptionOnly must be a boolean when provided.");
  }
};

/**
 * Copies, validates, and freezes feedback while reading each external property once.
 *
 * Stored entries are frozen at registration so read paths can share them instead of rebuilding
 * a defensive copy on every lookup.
 *
 * @throws {TypeError} If feedback is missing or has invalid field types.
 * @internal
 */
export const freezeFeedback = (feedback: ErrorFeedback): Readonly<ErrorFeedback> => {
  if (typeof feedback !== "object" || feedback === null) {
    throw new TypeError("Error registry feedback must be an object.");
  }

  let message: unknown;
  let messageKey: unknown;
  let source: unknown;
  let isRetryable: unknown;
  let domExceptionOnly: unknown;

  try {
    message = feedback.message;
    messageKey = feedback.messageKey;
    source = feedback.source;
    isRetryable = feedback.isRetryable;
    domExceptionOnly = feedback.domExceptionOnly;
  } catch {
    throw new TypeError("Error registry feedback fields must be readable.");
  }

  if (typeof message !== "string" || message.trim().length === 0) {
    throw new TypeError("Error registry feedback.message must be a non-empty string.");
  }

  if (messageKey !== undefined && (typeof messageKey !== "string" || messageKey.trim().length === 0)) {
    throw new TypeError("Error registry feedback.messageKey must be a non-empty string when provided.");
  }

  if (source !== undefined && (typeof source !== "string" || source.trim().length === 0)) {
    throw new TypeError("Error registry feedback.source must be a non-empty string when provided.");
  }

  if (isRetryable !== undefined && typeof isRetryable !== "boolean") {
    throw new TypeError("Error registry feedback.isRetryable must be a boolean when provided.");
  }

  assertValidDomExceptionOnly(domExceptionOnly);

  const clone: ErrorFeedback = { message };

  if (messageKey !== undefined) {
    clone.messageKey = messageKey;
  }

  if (source !== undefined) {
    clone.source = source;
  }

  if (isRetryable !== undefined) {
    clone.isRetryable = isRetryable;
  }

  if (domExceptionOnly !== undefined) {
    clone.domExceptionOnly = domExceptionOnly;
  }

  return Object.freeze(clone);
};

/**
 * Copies, validates, and freezes a registry mapping: a code alias, or feedback with words.
 *
 * An alias holds only its trimmed `code`, so it cannot also carry words that would never be shown.
 *
 * @throws {TypeError} If the mapping is neither a valid alias nor valid feedback.
 * @internal
 */
export const freezeMapping = (mapping: ErrorMapping): Readonly<ErrorMapping> => {
  if (typeof mapping !== "object" || mapping === null) {
    throw new TypeError("Error registry feedback must be an object.");
  }

  let code: unknown;
  let feedback: Record<Exclude<keyof ErrorFeedback, "code">, unknown>;

  // Each field is read once, so a getter cannot answer the alias check one way and validation another.
  try {
    const fields = mapping as unknown as Record<string, unknown>;
    code = fields.code;
    feedback = {
      message: fields.message,
      messageKey: fields.messageKey,
      source: fields.source,
      isRetryable: fields.isRetryable,
      domExceptionOnly: fields.domExceptionOnly,
    };
  } catch {
    throw new TypeError("Error registry feedback fields must be readable.");
  }

  // Feedback with a message keeps ignoring a `code` beside it, as 0.3.0 did, so rows read from a
  // table that carry their own code still register.
  if (code === undefined || feedback.message !== undefined) {
    return freezeFeedback(feedback as unknown as ErrorFeedback);
  }

  if (typeof code !== "string" || code.trim().length === 0) {
    throw new TypeError("Error registry feedback.code must be a non-empty string when provided.");
  }

  if (feedback.messageKey !== undefined || feedback.source !== undefined || feedback.isRetryable !== undefined) {
    throw new TypeError(
      "Error registry feedback that names a code takes that code's words, so it cannot also carry messageKey, source, or isRetryable.",
    );
  }

  assertValidDomExceptionOnly(feedback.domExceptionOnly);

  const alias: ErrorCodeAlias = { code: normalizeExactErrorIdentifier(code) };

  if (feedback.domExceptionOnly !== undefined) {
    alias.domExceptionOnly = feedback.domExceptionOnly;
  }

  return Object.freeze(alias);
};

/** @internal */
export const freezeFeedbackMap = (
  feedbackMap: Record<string, ErrorFeedback>,
): Readonly<Record<string, Readonly<ErrorFeedback>>> => {
  const frozenFeedbackMap = Object.fromEntries(
    Object.entries(feedbackMap).map(([key, feedback]) => [key, freezeFeedback(feedback)]),
  ) as Readonly<Record<string, Readonly<ErrorFeedback>>>;

  return Object.freeze(frozenFeedbackMap);
};

const REGEXP_SOURCE_GETTER = Object.getOwnPropertyDescriptor(RegExp.prototype, "source")?.get;

const isRegExp = (value: unknown): value is RegExp => {
  if (typeof value !== "object" || value === null || REGEXP_SOURCE_GETTER === undefined) {
    return false;
  }

  try {
    REGEXP_SOURCE_GETTER.call(value);
    return true;
  } catch {
    return false;
  }
};

interface FeedbackMapBucketOptions {
  normalizeIdentifier: (identifier: string) => string;
  // Off for codes: a DOMException's numeric code is never read, so a flagged code would never match.
  acceptsDomExceptionOnly: boolean;
}

/**
 * Creates a feedback map bucket for exact identifier matching (codes, names, messages).
 *
 * @internal
 */
export const createFeedbackMapBucket = ({
  normalizeIdentifier,
  acceptsDomExceptionOnly,
}: FeedbackMapBucketOptions): ErrorRegistryBucket => {
  const entries = new Map<string, Readonly<ErrorMapping>>();
  let cachedValues: readonly (readonly [string, Readonly<ErrorMapping>])[] | null = null;
  const getNormalizedIdentifier = (identifier: string): string => {
    if (typeof identifier !== "string") {
      throw new TypeError("Error registry identifier must be a non-empty string.");
    }

    const normalizedIdentifier = normalizeIdentifier(identifier);
    if (normalizedIdentifier.length === 0) {
      throw new TypeError("Error registry identifier must be a non-empty string.");
    }
    return normalizedIdentifier;
  };
  const prepareEntry = ([identifier, feedback]: readonly [string, ErrorMapping]): [string, Readonly<ErrorMapping>] => {
    const normalizedIdentifier = getNormalizedIdentifier(identifier);
    const mapping = freezeMapping(feedback);

    if (!acceptsDomExceptionOnly && mapping.domExceptionOnly !== undefined) {
      throw new TypeError(
        "Error registry codes cannot carry domExceptionOnly, because a DOMException's numeric code is never read.",
      );
    }

    return [normalizedIdentifier, mapping];
  };
  const add = (identifier: string, feedback: ErrorMapping): void => {
    entries.set(...prepareEntry([identifier, feedback]));
    cachedValues = null;
  };

  return {
    add,
    addList(errorEntries: readonly (readonly [identifier: string, feedback: ErrorMapping])[]): void {
      const preparedEntries = Array.from(errorEntries, prepareEntry);
      for (const entry of preparedEntries) {
        entries.set(...entry);
      }
      cachedValues = null;
    },
    clear(): void {
      entries.clear();
      cachedValues = null;
    },
    delete(identifier: string): boolean {
      const deleted = entries.delete(getNormalizedIdentifier(identifier));
      if (deleted) {
        cachedValues = null;
      }
      return deleted;
    },
    get(identifier: string): Readonly<ErrorMapping> | undefined {
      if (typeof identifier !== "string") {
        return undefined;
      }

      const normalizedIdentifier = normalizeIdentifier(identifier);
      if (normalizedIdentifier.length === 0) {
        return undefined;
      }

      return entries.get(normalizedIdentifier);
    },
    values(): readonly (readonly [string, Readonly<ErrorMapping>])[] {
      cachedValues ??= Object.freeze(Array.from(entries, (entry) => Object.freeze(entry)));
      return cachedValues;
    },
  };
};

/**
 * Creates a prefix bucket for longest-prefix message matching.
 *
 * @internal
 */
export const createPrefixBucket = (): ErrorPrefixRegistryBucket => {
  const entries = new Map<string, Readonly<ErrorPrefixDefinition>>();
  let sortedCache: readonly Readonly<ErrorPrefixDefinition>[] | null = null;

  const getNormalizedPrefix = (prefix: string): string => {
    const normalizedPrefix = typeof prefix === "string" ? normalizeErrorMessage(prefix) : "";
    if (normalizedPrefix.length === 0) {
      throw new TypeError("Error registry prefix must be a non-empty string.");
    }
    return normalizedPrefix;
  };
  const prepareEntry = ([prefix, feedback]: readonly [string, ErrorMapping]): [
    string,
    Readonly<ErrorPrefixDefinition>,
  ] => {
    const normalizedPrefix = getNormalizedPrefix(prefix);
    return [normalizedPrefix, Object.freeze({ ...freezeMapping(feedback), prefix: normalizedPrefix })];
  };
  const add = (prefix: string, feedback: ErrorMapping): void => {
    entries.set(...prepareEntry([prefix, feedback]));
    sortedCache = null;
  };

  return {
    add,
    addList(errorEntries: readonly (readonly [prefix: string, feedback: ErrorMapping])[]): void {
      const preparedEntries = Array.from(errorEntries, prepareEntry);
      for (const entry of preparedEntries) {
        entries.set(...entry);
      }
      sortedCache = null;
    },
    clear(): void {
      entries.clear();
      sortedCache = null;
    },
    delete(prefix: string): boolean {
      const deleted = entries.delete(getNormalizedPrefix(prefix));
      if (deleted) {
        sortedCache = null;
      }
      return deleted;
    },
    values(): readonly Readonly<ErrorPrefixDefinition>[] {
      sortedCache ??= Object.freeze(
        Array.from(entries.values()).sort((first, second) => second.prefix.length - first.prefix.length),
      );
      return sortedCache;
    },
  };
};

/**
 * Creates a pattern bucket for heuristic regex-based error matching.
 * Strips `g`/`y` flags from stored patterns to prevent stateful `lastIndex` drift.
 *
 * @internal
 */
export const createPatternBucket = (): ErrorPatternRegistryBucket => {
  const entries: Readonly<ErrorPatternDefinition>[] = [];
  let cachedValues: readonly Readonly<ErrorPatternDefinition>[] | null = null;

  const getStatelessFlags = (pattern: RegExp): string => {
    if (!isRegExp(pattern)) {
      throw new TypeError("Error registry pattern must be a RegExp.");
    }
    return pattern.flags.replace(/[gy]/g, "");
  };
  const prepareDefinition = ([pattern, feedback]: readonly [
    RegExp,
    ErrorMapping,
  ]): Readonly<ErrorPatternDefinition> => {
    const flags = getStatelessFlags(pattern);
    return Object.freeze({
      ...freezeMapping(feedback),
      // Freezing the stored RegExp is safe because stripping `g` and `y` leaves `test` stateless,
      // so read paths can share one instance instead of rebuilding it per lookup.
      pattern: Object.freeze(new RegExp(pattern.source, flags)),
    });
  };
  // A pattern added again moves to the end, since the last pattern added that matches wins.
  const storeDefinition = (definition: Readonly<ErrorPatternDefinition>): void => {
    const existingIndex = entries.findIndex(
      (entry) => entry.pattern.source === definition.pattern.source && entry.pattern.flags === definition.pattern.flags,
    );

    if (existingIndex !== -1) {
      entries.splice(existingIndex, 1);
    }
    entries.push(definition);
    cachedValues = null;
  };
  const add = (pattern: RegExp, feedback: ErrorMapping): void => {
    storeDefinition(prepareDefinition([pattern, feedback]));
  };

  return {
    add,
    addList(errorEntries: readonly (readonly [pattern: RegExp, feedback: ErrorMapping])[]): void {
      const definitions = Array.from(errorEntries, prepareDefinition);
      for (const definition of definitions) {
        storeDefinition(definition);
      }
    },
    clear(): void {
      entries.length = 0;
      cachedValues = null;
    },
    delete(pattern: RegExp): boolean {
      const flags = getStatelessFlags(pattern);
      let isDeleted = false;
      for (let index = entries.length - 1; index >= 0; index -= 1) {
        if (entries[index].pattern.source === pattern.source && entries[index].pattern.flags === flags) {
          entries.splice(index, 1);
          isDeleted = true;
        }
      }
      if (isDeleted) {
        cachedValues = null;
      }
      return isDeleted;
    },
    values(): readonly Readonly<ErrorPatternDefinition>[] {
      cachedValues ??= Object.freeze([...entries]);
      return cachedValues;
    },
  };
};
