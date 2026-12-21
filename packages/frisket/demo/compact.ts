/* `frisket/browser` does not minify: its docs say a minifier would add
   megabytes to the page. This only drops comments and the whitespace no token
   needs, outside strings and escapes, so it never changes what a rule means;
   it is smaller than a real minifier's output, which also rewrites values. */

// Whitespace beside these never separates two tokens. `:`, `>`, `+`, and `(`
// are left alone: `a :hover`, `calc(1px + 2px)`, and `and (` need theirs.
const TIGHT = new Set(["{", "}", ";", ","]);
const HEX = /[0-9a-f]/i;
const WHITESPACE = /[ \t\n\r\f]/;

export function compactCss(css: string): string {
  let out = "";
  // The last character written as plain CSS, or "" after a string, an escape, or a kept comment,
  // whose characters are never punctuation.
  let last = "";
  let pendingSpace = false;
  let index = 0;

  const write = (text: string, plain: string): void => {
    out += text;
    last = plain;
  };

  while (index < css.length) {
    const char = css[index]!;

    if (char === "/" && css[index + 1] === "*") {
      const close = css.indexOf("*/", index + 2);
      const end = close === -1 ? css.length : close + 2;
      const comment = css.slice(index, end);
      const next = css[end];

      index = end;
      if (comment.startsWith("/*!")) {
        flushSpace();
        write(comment, "");
      } else if (
        !pendingSpace &&
        out !== "" &&
        !TIGHT.has(last) &&
        next !== undefined &&
        !TIGHT.has(next) &&
        !WHITESPACE.test(next)
      ) {
        // Whitespace or `{};,` beside a comment already ends the token before it. Anywhere else,
        // dropping it can join two tokens: `div/**/span`, `1/**/.5px`, `and/**/(`, `//**/*`.
        write("/**/", "");
      }
      continue;
    }

    if (WHITESPACE.test(char)) {
      pendingSpace = true;
      index += 1;
      continue;
    }

    flushSpace();

    if (char === '"' || char === "'") {
      const end = stringEnd(css, index);
      write(css.slice(index, end), "");
      index = end;
      continue;
    }

    if (char === "\\") {
      const end = escapeEnd(css, index);
      const escape = css.slice(index, end);
      // Only a hex escape's own ending whitespace is normalized; `\` before a line break stays as written.
      write(HEX.test(escape[1] ?? "") ? escape.replace(/[ \t\n\r\f]+$/, " ") : escape, "");
      index = end;
      continue;
    }

    if (char === "}" && last === ";") {
      out = out.slice(0, -1);
    }
    write(char, char);
    index += 1;
  }

  return out;

  function flushSpace(): void {
    if (!pendingSpace) {
      return;
    }
    pendingSpace = false;
    if (out !== "" && !TIGHT.has(last) && !TIGHT.has(css[index]!)) {
      write(" ", " ");
    }
  }
}

// A string ends at its closing quote, or, unclosed, before the line break that ends it in CSS.
function stringEnd(css: string, start: number): number {
  const quote = css[start];
  let index = start + 1;

  while (index < css.length) {
    const char = css[index];

    if (char === "\\") {
      index += 2;
    } else if (char === quote) {
      return index + 1;
    } else if (char === "\n" || char === "\r" || char === "\f") {
      return index;
    } else {
      index += 1;
    }
  }
  return css.length;
}

// An escape is `\` and one character, or up to six hex digits and the one whitespace that ends
// them, which is part of the escape: `.\31 0` is the class `10`.
function escapeEnd(css: string, start: number): number {
  let index = start + 1;

  if (!HEX.test(css[index] ?? "")) {
    return Math.min(index + 1, css.length);
  }
  while (index < css.length && index < start + 7 && HEX.test(css[index]!)) {
    index += 1;
  }
  if (css[index] === "\r" && css[index + 1] === "\n") {
    return index + 2;
  }
  return WHITESPACE.test(css[index] ?? "") ? index + 1 : index;
}
