import { isBidiHost } from "./bidi";
import { isPunycodeHost } from "./punycode";

/** Dot-separated labels of letters, digits and hyphens, at most 253 characters, single labels included. */
export const HOSTNAME_PATTERN =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i;

/**
 * An IPv4 address as four decimal parts from 0 to 255, without the leading zeros some parsers read as
 * octal.
 */
export const IPV4_PATTERN =
  /^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])$/;

/** A domain name with at least one dot and a last label of 2 to 63 letters or a punycode label. */
const DOMAIN_NAME_PATTERN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/i;

/**
 * Special-use names that look like domain names but never name a public host: `localhost`, `local`,
 * `internal` and `home.arpa` resolve on the local network or machine, the rest of `.arpa` holds the
 * infrastructure of the DNS itself, such as the reverse names in `in-addr.arpa`, and the rest are reserved
 * for testing, documentation or other networks (RFC 3172, 6761, 6762, 7686, 8375 and 9476, and ICANN's
 * `.internal`). `home`, `corp` and `mail` are the names ICANN resolved in 2018 never to delegate, since
 * private networks already use them, and `localdomain` is the name many systems give the local machine,
 * as in `localhost.localdomain`. `svc` and `cluster` end the names Kubernetes gives services inside a
 * cluster, such as `kubernetes.default.svc`, a known target for requests forged to reach inside it.
 */
const SPECIAL_USE_NAME_PATTERN =
  /(?:^|\.)(?:localhost|localdomain|local|internal|home|corp|mail|svc|cluster|test|example|invalid|alt|onion|arpa)$/i;

/**
 * The eleven IDN test top-level domains IANA listed, in their ASCII form, which name no public host
 * either: `إختبار`, `آزمایشی`, `测试`, `測試`, `испытание`, `परीक्षा`, `δοκιμή`, `테스트`, `טעסט`, `テスト` and
 * `பரிட்சை`. Apart from {@link SPECIAL_USE_NAME_PATTERN}, so a reader of ASCII domains alone, which refuses
 * every punycode label, does not carry them.
 */
const TEST_NAME_PATTERN =
  /(?:^|\.)xn--(?:kgbechtv|hgbk6aj7f53bba|0zwm56d|g6w251d|80akhbyknj4f|11b5bs3a9aj6g|jxalpdlp|9t4b11yi5a|deba0ad|zckzah|hlcj6aya9esc7a)$/i;

/** A label in punycode, the ASCII form of an internationalized one. */
const PUNYCODE_LABEL_PATTERN = /(?:^|\.)xn--/i;

/**
 * Tests the internationalized labels of an ASCII host as every browser does: each `xn--` label decodes
 * to the label it spells, and the host keeps the bidi rule. Not every parser checks either, so it is
 * checked here, for a host the parser has already read too. A host with no `xn--` label has nothing to
 * check, which is most of them, so they pay one test. `url` applies it whatever its host validator, so
 * a host validator replaces the rule of which hosts are public, never the rule that every runtime reads
 * the host the same.
 */
export const isIdnHost = (host: string): boolean =>
  !host.includes("--") || !PUNYCODE_LABEL_PATTERN.test(host) || (isPunycodeHost(host) && isBidiHost(host));

/**
 * Tests whether a host is a public domain name, which is what "public" means for email and URL hosts,
 * its internationalized labels included. An absolute name, ending in a dot, is not one: `example.com.`
 * names the same host as `example.com`, and a second spelling of one host would let it past a check that
 * compares the value as a string, such as a list of blocked hosts.
 */
export const isPublicHost = (host: string): boolean =>
  isPlainPublicHost(host) && !TEST_NAME_PATTERN.test(host) && isIdnHost(host);

/**
 * {@link isPublicHost} for a host {@link toPlainHost} read, which has no internationalized label to
 * check, so it carries neither the punycode decoder nor the bidi rule.
 */
export const isPlainPublicHost = (host: string): boolean =>
  DOMAIN_NAME_PATTERN.test(host) && !SPECIAL_USE_NAME_PATTERN.test(host);

/**
 * Letters, combining marks and digits from any script, joined by hyphens and dots: what a domain is
 * written with. Marks are there for scripts that write them even in normalized text, such as the vowel
 * signs of Devanagari. The zero-width non-joiner and joiner, `Join_Control`, are there because Persian,
 * the Indic scripts and others write them inside a word, after a virama for one, and IDNA allows them
 * there (RFC 5892, CONTEXTJ); the parser refuses one anywhere else, as in `a\u200Cb.com`, so whether it
 * may stand is the parser's to say. The ideographic, fullwidth and halfwidth full stops are there because IDNA reads them
 * as dots, and `url` accepts them through the parser. None of these can end a host, so text of them is
 * read by the parser as a host and nothing else: never a port, a path, credentials or an escape.
 */
const DOMAIN_TEXT_PATTERN = /^[\p{L}\p{M}\p{N}\p{Join_Control}.。．｡-]+$/u;
/** The longest a domain name can be, in its ASCII form. */
export const HOST_MAX_LENGTH = 253;
/**
 * The longest a host is written before the parser reads it: three characters for each one a host can
 * have, which is every one of them as an escape, `%61` for `a`. Text can spell a host with more
 * characters than the host has, letters with their accents apart or marks the parser drops, so the
 * limit of the host itself would refuse valid ones. Past this the text is refused unread, since the
 * parser decodes a punycode label in time that grows with the square of its length: `xn--` and 400,000
 * letters took five seconds in Node.js 24.19.
 */
export const HOST_TEXT_MAX_LENGTH = 759;

/**
 * What the URL parser reads from text, or undefined when it reads no URL. The parser is asked once where
 * it has `URL.parse`, and elsewhere whether the text parses and then for what it read. On Node.js 24.19
 * asking once takes 230 ns for text that parses against 410 ns, and 205 ns against 125 ns for text that
 * does not, which is the rarer case here, since most text that is no URL is refused before the parser.
 * Reading inside a `try` asks once everywhere, and was rejected: the exception takes 10 µs.
 */
export function readUrl(text: string): URL | undefined {
  if (URL.parse !== undefined) {
    return URL.parse(text) ?? undefined;
  }
  return URL.canParse(text) ? new URL(text) : undefined;
}

/**
 * ASCII letters, digits, hyphens and dots, which the URL parser reads as a host by lowercasing it and
 * nothing else, unless a label is in punycode, which it decodes and checks, or the last label is a number,
 * which makes the host an IPv4 address: it maps no ASCII letter but by case, and checks neither hyphens,
 * nor the length of a label, nor empty labels. Measured on Node.js 24.14.1, `email()` validated 2.15 times
 * as many addresses a second without the parser for such a domain.
 */
const ASCII_HOST_PATTERN = /^[a-z0-9.-]+$/i;

/**
 * A last label the parser reads as a number, as {@link NUMERIC_LAST_LABEL_PATTERN} says, followed by one
 * dot or none: the parser drops one empty last label before it looks.
 */
const NUMERIC_HOST_PATTERN = /(?:^|\.)(?:\d+|0x[0-9a-f]*)\.?$/i;

/**
 * A host written in ASCII that the URL parser would only lowercase, lowercased, or undefined for any
 * other text: one with a letter beyond ASCII, a punycode label, or a last label the parser reads as a
 * number. It is all of a host that `email` reads, which so carries no parser, no punycode decoder and
 * no bidi rule.
 */
export function toPlainHost(host: string): string | undefined {
  return host.length <= HOST_MAX_LENGTH &&
    ASCII_HOST_PATTERN.test(host) &&
    (!host.includes("--") || !PUNYCODE_LABEL_PATTERN.test(host)) &&
    !NUMERIC_HOST_PATTERN.test(host)
    ? host.toLowerCase()
    : undefined;
}

/**
 * A host as the URL parser reads it: lowercase ASCII, with an internationalized label in punycode, so
 * `München.de` is `xn--mnchen-3ya.de`, or undefined when the text is not a host at all. The parser's
 * reading is returned rather than the text, so every spelling it maps to one host, such as fullwidth
 * letters or an invisible variation selector, becomes that host, and no later check on the value can
 * see a different one. Text longer than a host is ever written is no host, and is not given to the parser.
 *
 * A host the parser would only lowercase is lowercased by {@link toPlainHost} instead, which is most of
 * them and took half of an email's time: see {@link ASCII_HOST_PATTERN}. `parser-agreement.test.ts`
 * compares the two over generated hosts of every class it tells apart.
 */
export function toAsciiHost(host: string): string | undefined {
  const plain = toPlainHost(host);
  if (plain !== undefined) {
    return plain;
  }
  if (host.length > HOST_TEXT_MAX_LENGTH || !DOMAIN_TEXT_PATTERN.test(host)) {
    return undefined;
  }
  const hostname = readUrl(`http://${host}`)?.hostname;
  return hostname !== undefined && hostname.length <= HOST_MAX_LENGTH ? hostname : undefined;
}

/**
 * A last label the URL parser reads as a number, which makes the whole host an IPv4 address: decimal
 * digits, or `0x` and hex digits, none included, as in `0x7f000001` for `127.0.0.1`.
 */
const NUMERIC_LAST_LABEL_PATTERN = /(?:^|\.)(?:\d+|0x[0-9a-f]*)$/i;

/**
 * A hostname whose last label is not one the URL parser reads as a number, since a name ending that
 * way is an IPv4 address, and whose internationalized labels are valid in every browser. An absolute
 * name, ending in a dot, is not one, as {@link isPublicHost} says.
 */
export const isHostname = (name: string): boolean => isPlainHostname(name) && isIdnHost(name);

/** {@link isHostname} for a host {@link toPlainHost} read, which has no internationalized label to check. */
export const isPlainHostname = (name: string): boolean =>
  HOSTNAME_PATTERN.test(name) && !NUMERIC_LAST_LABEL_PATTERN.test(name);
