/* CSS Syntax Level 3, §4: the tokenizer. It reads the text as written, with no
   preprocessing, so the tokens cover every character and a tree built from them
   writes back the same bytes: a CR, an FF, or a CRLF reads as a newline, as the
   preprocessed text would, and a comment is a token of its own. A token is its
   type and where it starts and ends; what it means, as an escaped name, is read
   from the text only where a reader needs it. */

/** The kinds of token, as CSS Syntax Level 3 names them, with comments as tokens of their own. */
export const Token = {
  eof: 0,
  ident: 1,
  function: 2,
  atKeyword: 3,
  hash: 4,
  string: 5,
  badString: 6,
  url: 7,
  badUrl: 8,
  delim: 9,
  number: 10,
  percentage: 11,
  dimension: 12,
  whitespace: 13,
  cdo: 14,
  cdc: 15,
  colon: 16,
  semicolon: 17,
  comma: 18,
  openSquare: 19,
  closeSquare: 20,
  openParen: 21,
  closeParen: 22,
  openCurly: 23,
  closeCurly: 24,
  comment: 25,
} as const;

export type TokenType = (typeof Token)[keyof typeof Token];

const TAB = 0x09;
const LF = 0x0a;
const FF = 0x0c;
const CR = 0x0d;
const SPACE = 0x20;
const QUOTE = 0x22;
const HASH = 0x23;
const PERCENT = 0x25;
const APOSTROPHE = 0x27;
const OPEN_PAREN = 0x28;
const CLOSE_PAREN = 0x29;
const ASTERISK = 0x2a;
const PLUS = 0x2b;
const COMMA = 0x2c;
const HYPHEN = 0x2d;
const PERIOD = 0x2e;
const SLASH = 0x2f;
const COLON = 0x3a;
const SEMICOLON = 0x3b;
const LESS_THAN = 0x3c;
const AT = 0x40;
const OPEN_SQUARE = 0x5b;
const BACKSLASH = 0x5c;
const CLOSE_SQUARE = 0x5d;
const OPEN_CURLY = 0x7b;
const CLOSE_CURLY = 0x7d;

function isWhitespace(code: number): boolean {
  return code === SPACE || code === TAB || code === LF || code === CR || code === FF;
}

function isNewline(code: number): boolean {
  return code === LF || code === CR || code === FF;
}

function isDigit(code: number): boolean {
  return code >= 0x30 && code <= 0x39;
}

function isHexDigit(code: number): boolean {
  return isDigit(code) || (code >= 0x41 && code <= 0x46) || (code >= 0x61 && code <= 0x66);
}

// A letter, `_`, or a code point past ASCII.
function isNameStart(code: number): boolean {
  return (code >= 0x61 && code <= 0x7a) || (code >= 0x41 && code <= 0x5a) || code === 0x5f || code >= 0x80;
}

function isName(code: number): boolean {
  return isNameStart(code) || isDigit(code) || code === HYPHEN;
}

function isNonPrintable(code: number): boolean {
  return code <= 0x08 || code === 0x0b || (code >= 0x0e && code <= 0x1f) || code === 0x7f;
}

/** Whether the `\` at `at` starts an escape: one not followed by a newline. */
function isEscape(css: string, at: number): boolean {
  return css.charCodeAt(at) === BACKSLASH && !isNewline(css.charCodeAt(at + 1));
}

/** Whether an ident sequence starts at `at`, as §4.3.9 checks. */
function startsIdent(css: string, at: number): boolean {
  const first = css.charCodeAt(at);

  if (first === HYPHEN) {
    const second = css.charCodeAt(at + 1);

    return isNameStart(second) || second === HYPHEN || isEscape(css, at + 1);
  }

  return isNameStart(first) || isEscape(css, at);
}

function startsNumber(css: string, at: number): boolean {
  const first = css.charCodeAt(at);

  if (first === PLUS || first === HYPHEN) {
    const second = css.charCodeAt(at + 1);

    return isDigit(second) || (second === PERIOD && isDigit(css.charCodeAt(at + 2)));
  }
  if (first === PERIOD) {
    return isDigit(css.charCodeAt(at + 1));
  }

  return isDigit(first);
}

/** The index past the escape whose `\` is just before `at`. */
function endOfEscape(css: string, at: number): number {
  if (at >= css.length) {
    return at;
  }
  if (!isHexDigit(css.charCodeAt(at))) {
    // One code point, both halves of a surrogate pair.
    const code = css.codePointAt(at)!;

    return at + (code > 0xffff ? 2 : 1);
  }

  let end = at + 1;

  while (end < at + 6 && isHexDigit(css.charCodeAt(end))) {
    end++;
  }

  const after = css.charCodeAt(end);

  if (after === CR && css.charCodeAt(end + 1) === LF) {
    return end + 2;
  }

  return isWhitespace(after) ? end + 1 : end;
}

/** The index past the name, escapes included, that starts at `at`. */
function endOfName(css: string, at: number): number {
  let end = at;

  for (;;) {
    const code = css.charCodeAt(end);

    if (isName(code)) {
      end++;
    } else if (code === BACKSLASH && isEscape(css, end)) {
      end = endOfEscape(css, end + 1);
    } else {
      return end;
    }
  }
}

/** The index past the comment that starts at `at`, the end of the text for one never closed. */
export function endOfComment(css: string, at: number): number {
  const end = css.indexOf("*/", at + 2);

  return end === -1 ? css.length : end + 2;
}

function endOfNumber(css: string, at: number): number {
  let end = at;
  const sign = css.charCodeAt(end);

  if (sign === PLUS || sign === HYPHEN) {
    end++;
  }
  while (isDigit(css.charCodeAt(end))) {
    end++;
  }
  if (css.charCodeAt(end) === PERIOD && isDigit(css.charCodeAt(end + 1))) {
    end += 2;
    while (isDigit(css.charCodeAt(end))) {
      end++;
    }
  }

  const e = css.charCodeAt(end);

  if (e === 0x45 || e === 0x65) {
    const next = css.charCodeAt(end + 1);
    const digit = next === PLUS || next === HYPHEN ? end + 2 : end + 1;

    if (isDigit(css.charCodeAt(digit))) {
      end = digit + 1;
      while (isDigit(css.charCodeAt(end))) {
        end++;
      }
    }
  }

  return end;
}

/**
 * Reads `css` one token at a time, from `at`: each call to {@link Tokenizer.next} reads the token
 * after the last, and says where it starts and ends.
 */
export class Tokenizer {
  readonly css: string;
  type: TokenType = Token.eof;
  start = 0;
  end: number;

  constructor(css: string, at = 0) {
    this.css = css;
    this.end = at;
  }

  /** Reads the next token, and returns its type: {@link Token.eof} past the end. */
  next(): TokenType {
    const { css } = this;
    const at = this.end;

    this.start = at;
    if (at >= css.length) {
      this.type = Token.eof;

      return Token.eof;
    }

    const code = css.charCodeAt(at);
    let end = at + 1;

    switch (code) {
      case SPACE:
      case TAB:
      case LF:
      case CR:
      case FF:
        while (isWhitespace(css.charCodeAt(end))) {
          end++;
        }
        this.type = Token.whitespace;
        break;
      case QUOTE:
      case APOSTROPHE:
        end = this.#string(at, code);
        break;
      case HASH:
        if (isName(css.charCodeAt(end)) || isEscape(css, end)) {
          this.type = Token.hash;
          end = endOfName(css, end);
        } else {
          this.type = Token.delim;
        }
        break;
      case OPEN_PAREN:
        this.type = Token.openParen;
        break;
      case CLOSE_PAREN:
        this.type = Token.closeParen;
        break;
      case PLUS:
      case PERIOD:
        if (startsNumber(css, at)) {
          end = this.#numeric(at);
        } else {
          this.type = Token.delim;
        }
        break;
      case COMMA:
        this.type = Token.comma;
        break;
      case HYPHEN:
        if (startsNumber(css, at)) {
          end = this.#numeric(at);
        } else if (css.startsWith("-->", at)) {
          this.type = Token.cdc;
          end = at + 3;
        } else if (startsIdent(css, at)) {
          end = this.#identLike(at);
        } else {
          this.type = Token.delim;
        }
        break;
      case SLASH:
        if (css.charCodeAt(end) === ASTERISK) {
          this.type = Token.comment;
          end = endOfComment(css, at);
        } else {
          this.type = Token.delim;
        }
        break;
      case COLON:
        this.type = Token.colon;
        break;
      case SEMICOLON:
        this.type = Token.semicolon;
        break;
      case LESS_THAN:
        if (css.startsWith("<!--", at)) {
          this.type = Token.cdo;
          end = at + 4;
        } else {
          this.type = Token.delim;
        }
        break;
      case AT:
        if (startsIdent(css, end)) {
          this.type = Token.atKeyword;
          end = endOfName(css, end);
        } else {
          this.type = Token.delim;
        }
        break;
      case OPEN_SQUARE:
        this.type = Token.openSquare;
        break;
      case BACKSLASH:
        if (isEscape(css, at)) {
          end = this.#identLike(at);
        } else {
          this.type = Token.delim;
        }
        break;
      case CLOSE_SQUARE:
        this.type = Token.closeSquare;
        break;
      case OPEN_CURLY:
        this.type = Token.openCurly;
        break;
      case CLOSE_CURLY:
        this.type = Token.closeCurly;
        break;
      default:
        if (isDigit(code)) {
          end = this.#numeric(at);
        } else if (isNameStart(code)) {
          end = this.#identLike(at);
        } else {
          this.type = Token.delim;
        }
    }

    this.end = end;

    return this.type;
  }

  // Sets the type of the token read, and returns where it ends.
  #is(type: TokenType, end: number): number {
    this.type = type;

    return end;
  }

  // §4.3.5: a string ends at its quote; a newline before it ends a bad string, the newline left out.
  #string(at: number, quote: number): number {
    const { css } = this;
    let end = at + 1;

    while (end < css.length) {
      const code = css.charCodeAt(end);

      if (code === quote) {
        return this.#is(Token.string, end + 1);
      }
      if (isNewline(code)) {
        return this.#is(Token.badString, end);
      }
      if (code === BACKSLASH) {
        const next = css.charCodeAt(end + 1);

        if (end + 1 >= css.length) {
          end++;
        } else if (isNewline(next)) {
          end += next === CR && css.charCodeAt(end + 2) === LF ? 3 : 2;
        } else {
          end = endOfEscape(css, end + 1);
        }
      } else {
        end++;
      }
    }

    return this.#is(Token.string, end);
  }

  // §4.3.3: a number, a percentage, or a dimension.
  #numeric(at: number): number {
    const { css } = this;
    const end = endOfNumber(css, at);

    if (startsIdent(css, end)) {
      return this.#is(Token.dimension, endOfName(css, end));
    }

    return css.charCodeAt(end) === PERCENT ? this.#is(Token.percentage, end + 1) : this.#is(Token.number, end);
  }

  // §4.3.4: an ident, a function, or an unquoted `url(…)`.
  #identLike(at: number): number {
    const { css } = this;
    let end = endOfName(css, at);

    if (css.charCodeAt(end) !== OPEN_PAREN) {
      return this.#is(Token.ident, end);
    }
    end++;
    // CSS compares the name unescaped, so `u\72l(` opens a URL too.
    if (unescapeIdent(css.slice(at, end - 1)).toLowerCase() !== "url") {
      return this.#is(Token.function, end);
    }
    while (isWhitespace(css.charCodeAt(end)) && isWhitespace(css.charCodeAt(end + 1))) {
      end++;
    }

    const next = css.charCodeAt(end);
    const quote = isWhitespace(next) ? css.charCodeAt(end + 1) : next;

    if (quote === QUOTE || quote === APOSTROPHE) {
      return this.#is(Token.function, end);
    }

    return this.#url(end);
  }

  // §4.3.6, from past `url(`: the URL to its `)`, or the remnants of a bad one.
  #url(at: number): number {
    const { css } = this;
    let end = at;

    while (isWhitespace(css.charCodeAt(end))) {
      end++;
    }
    while (end < css.length) {
      const code = css.charCodeAt(end);

      if (code === CLOSE_PAREN) {
        return this.#is(Token.url, end + 1);
      }
      if (isWhitespace(code)) {
        while (isWhitespace(css.charCodeAt(end))) {
          end++;
        }
        if (end >= css.length) {
          return this.#is(Token.url, end);
        }
        if (css.charCodeAt(end) === CLOSE_PAREN) {
          return this.#is(Token.url, end + 1);
        }

        return this.#is(Token.badUrl, this.#badUrl(end));
      }
      if (code === QUOTE || code === APOSTROPHE || code === OPEN_PAREN || isNonPrintable(code)) {
        return this.#is(Token.badUrl, this.#badUrl(end));
      }
      if (code === BACKSLASH) {
        if (!isEscape(css, end)) {
          return this.#is(Token.badUrl, this.#badUrl(end));
        }
        end = endOfEscape(css, end + 1);
      } else {
        end++;
      }
    }

    return this.#is(Token.url, end);
  }

  // §4.3.14: what is left of a bad URL, to its `)`, an escaped one skipped.
  #badUrl(at: number): number {
    const { css } = this;
    let end = at;

    while (end < css.length) {
      const code = css.charCodeAt(end);

      if (code === CLOSE_PAREN) {
        return end + 1;
      }
      end = isEscape(css, end) ? endOfEscape(css, end + 1) : end + 1;
    }

    return end;
  }
}

/* What closes a block a token opens: `)` for `(` and a function, `]` for `[`,
   `}` for `{`, and 0 for any other token. */
export function closerOf(type: TokenType): TokenType | 0 {
  switch (type) {
    case Token.openParen:
    case Token.function:
      return Token.closeParen;
    case Token.openSquare:
      return Token.closeSquare;
    case Token.openCurly:
      return Token.closeCurly;
    default:
      return 0;
  }
}

/**
 * Reads an escaped name as CSS does: `\31 0` is `10`, and a zero, a surrogate, or a code point
 * past Unicode is U+FFFD, as §4.3.7 reads it.
 */
export function unescapeIdent(raw: string): string {
  if (!raw.includes("\\")) {
    return raw;
  }

  return raw.replace(/\\([0-9a-fA-F]{1,6})\s?|\\(.)/g, (_, hex: string | undefined, char: string) => {
    if (hex === undefined) {
      return char;
    }

    const code = Number.parseInt(hex, 16);

    return code === 0 || (code >= 0xd800 && code <= 0xdfff) || code > 0x10ffff ? "\uFFFD" : String.fromCodePoint(code);
  });
}

export function nextSignificant(tokens: Tokenizer): TokenType {
  let type = tokens.next();

  while (type === Token.whitespace || type === Token.comment) {
    type = tokens.next();
  }

  return type;
}

export function stringValue(raw: string): string {
  return unescapeIdent(raw.slice(1, -1).replaceAll(/\\(?:\r\n|[\n\r\f])/g, ""));
}

// A bare URL is one token. A quoted URL is a function, a string and a closing parenthesis.
export function readUrl(tokens: Tokenizer): { path: string; quoted: boolean } | undefined {
  const { css, start, end } = tokens;
  const text = css.slice(start, end);

  if (tokens.type === Token.url && text.endsWith(")")) {
    let from = text.indexOf("(") + 1;

    while (isWhitespace(text.charCodeAt(from))) {
      from++;
    }
    // A space escaped by the name belongs to the file, even before the closing parenthesis.
    let to = from;

    while (to < text.length - 1 && !isWhitespace(text.charCodeAt(to))) {
      to = text[to] === "\\" ? endOfEscape(text, to + 1) : to + 1;
    }

    return { path: unescapeIdent(text.slice(from, to)), quoted: false };
  }
  if (tokens.type !== Token.function || unescapeIdent(text.trimEnd().slice(0, -1)).toLowerCase() !== "url") {
    return undefined;
  }

  const argument = new Tokenizer(css, end);

  if (nextSignificant(argument) !== Token.string) {
    return undefined;
  }
  const path = stringValue(css.slice(argument.start, argument.end));

  if (nextSignificant(argument) !== Token.closeParen) {
    return undefined;
  }
  tokens.end = argument.end;

  return { path, quoted: true };
}
