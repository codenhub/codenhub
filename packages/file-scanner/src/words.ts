/* Pure text, with no Node.js import, so a build that runs in the browser can split words too. */
const matchers = new Map<string, RegExp>();

/**
 * Yields the words in text, one at a time: the runs of characters a word may hold. Lazy, so a
 * large file is never held as an array of every word in it, beside the text itself.
 *
 * @param wordCharacters - The body of a regular expression character class, such as `\w:-`.
 * @yields Each word, in the order it appears.
 */
export function* splitWords(text: string, wordCharacters: string): Generator<string, void, undefined> {
  let matcher = matchers.get(wordCharacters);

  if (matcher === undefined) {
    // A leading `^` is one of the characters, not a negation.
    matcher = new RegExp(`[${wordCharacters.startsWith("^") ? "\\" : ""}${wordCharacters}]+`, "g");
    matchers.set(wordCharacters, matcher);
  }

  // `matchAll` iterates a copy of the expression, so the shared one keeps no position.
  for (const [word] of text.matchAll(matcher)) {
    yield word;
  }
}
