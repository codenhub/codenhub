/** Texts remembered at a time, which is more than the documents of the largest package in every language. */
const REMEMBERED_TEXTS = 4096;

/** Results by text, the oldest forgotten first. */
export interface ParsedTexts<Result> {
  /** Returns the result for a text, computed only when it is not remembered. */
  get(text: string, parse: () => Result): Result;
  /** Remembers a result that is already known. */
  set(text: string, result: Result): void;
}

/**
 * Remembers what was read from recent texts, since a run parses the same document for several rules,
 * steps, and languages, and parsing Markdown is most of what each of them costs.
 * @returns An empty memory. Its results are shared, so callers must not change them.
 */
export function rememberParsed<Result>(): ParsedTexts<Result> {
  const results = new Map<string, Result>();
  const set = (text: string, result: Result): void => {
    results.set(text, result);
    if (results.size > REMEMBERED_TEXTS) {
      results.delete(results.keys().next().value as string);
    }
  };
  return {
    get: (text, parse) => {
      const known = results.get(text);
      if (known !== undefined) {
        return known;
      }
      const result = parse();
      set(text, result);
      return result;
    },
    set,
  };
}
