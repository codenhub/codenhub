import { createHash } from "node:crypto";

/** A content security policy source that allows one inline script, such as `'sha256-…'` without the quotes. */
export type ScriptHash = `sha256-${string}`;

/**
 * Hashes an inline script's text for `script-src`, so a page can allow it
 * without `'unsafe-inline'`. The browser hashes the text between the tags
 * exactly as served, so pass the same string the page renders with `set:html`.
 *
 * @param code The script's text.
 * @returns The hash source, for `Astro.csp.insertScriptHash`.
 */
export function scriptHash(code: string): ScriptHash {
  return `sha256-${createHash("sha256").update(code, "utf8").digest("base64")}`;
}

/**
 * The `security.csp` every public site's Astro config sets. Astro writes each
 * page's policy into a `<meta>`, with `script-src 'self'` plus the hash of each
 * script it bundles and of each inline script a component registers with
 * {@link scriptHash}, so a script injected into a page does not run.
 *
 * `style=` attributes are blocked: icons are inlined with
 * `colorOverride: false` and highlighted code uses the classes of
 * `@codenhub/site/code-theme`, so a page carries none. `<style>` elements are
 * limited like scripts. `public/_headers` carries the directives a `<meta>` cannot, such as
 * `frame-ancestors`.
 */
export const contentSecurityPolicy = {
  styleDirective: { resources: ["'self'"] },
};

/** The `<meta>` policy Astro writes into a built page. */
const POLICY_META = /<meta http-equiv="content-security-policy" content="([^"]*)"/i;
/** A script with no `src`, other than a data block such as JSON-LD, which a policy does not run. */
// An end tag may carry whitespace and attributes, as `</script >` does, and the
// browser still closes the element there.
const INLINE_SCRIPT = /<script\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/script\b[^>]*>/gi;
const STYLE_ELEMENT = /<style\b[^>]*>([\s\S]*?)<\/style\b[^>]*>/gi;
const DATA_BLOCK = /\btype=["']?application\/(?:ld\+)?json\b/i;
// A start tag, then an `on…=` attribute inside it. Two steps, and no `<` inside
// a tag, so a page of unclosed `<a` costs linear time rather than quadratic.
const START_TAG = /<[a-z][^<>]*>/gi;
const EVENT_HANDLER = /\son[a-z]+\s*=/i;
const STYLE_ATTRIBUTE = /\sstyle\s*=/i;

/** A directive's sources, or `undefined` when the policy does not set it. */
function directiveSources(policy: string, name: string): string[] | undefined {
  for (const directive of policy.split(";")) {
    const [directiveName, ...sources] = directive.trim().split(/\s+/);
    if (directiveName?.toLowerCase() === name) {
      return sources;
    }
  }
  return undefined;
}

/**
 * Whether the policy applies `style` attributes. `style-src-attr` falls back to
 * `style-src`, then `default-src`, and `'unsafe-inline'` counts only in a
 * directive with no hash or nonce, as browsers read it.
 */
function allowsStyleAttributes(policy: string): boolean {
  const sources =
    directiveSources(policy, "style-src-attr") ??
    directiveSources(policy, "style-src") ??
    directiveSources(policy, "default-src");
  return (
    sources === undefined ||
    (sources.includes("'unsafe-inline'") && !sources.some((source) => /^'(?:sha(?:256|384|512)|nonce)-/i.test(source)))
  );
}

const HEAD_START = /<head\b[^>]*>/i;

/**
 * Writes into a page that was not built by Astro, such as a package demo Vite
 * builds, the `<meta>` policy Astro writes into its own pages: `script-src` and
 * `style-src` limited to the site's own files and the hash of each inline
 * script and `<style>` the page carries. It does not make the page pass
 * {@link findBlockedInline}: event handler and `style` attributes stay blocked.
 *
 * @param html A built page with a `<head>` and no policy of its own.
 * @returns The page with the policy as the first element of its `<head>`.
 * @throws When the page has no `<head>` or already carries a policy.
 */
export function addContentSecurityPolicy(html: string): string {
  const head = HEAD_START.exec(html);
  if (head === null) {
    throw new Error("The page has no <head> to write a content security policy into.");
  }
  if (POLICY_META.test(html)) {
    throw new Error("The page already carries a content security policy.");
  }
  const hashes = (codes: string[]) => [...new Set(codes.map((code) => ` '${scriptHash(code)}'`))].join("");
  const scripts = [...html.matchAll(INLINE_SCRIPT)]
    .filter(([, attributes = ""]) => !/\bsrc\s*=/i.test(attributes) && !DATA_BLOCK.test(attributes))
    .map(([, , code = ""]) => code);
  const styles = [...html.matchAll(STYLE_ELEMENT)].map(([, code = ""]) => code);
  const policy = `script-src 'self'${hashes(scripts)}; style-src 'self'${hashes(styles)}`;
  const end = head.index + head[0].length;
  return `${html.slice(0, end)}<meta http-equiv="content-security-policy" content="${policy}">${html.slice(end)}`;
}

/**
 * Lists what in a built page its own content security policy would block: an
 * inline script or `<style>` whose hash the policy does not name, an event
 * handler attribute, which no hash allows, or a `style` attribute when the
 * policy does not allow them. A page with no policy is reported
 * as such. Reads the HTML with patterns, so markup inside a comment counts.
 *
 * @param html The built page.
 * @returns One line per blocked item, empty when the browser would run everything.
 */
export function findBlockedInline(html: string): string[] {
  const policy = POLICY_META.exec(html)?.[1];
  if (policy === undefined) {
    return ["no content security policy"];
  }
  const allows = (code: string) => policy.includes(`'${scriptHash(code)}'`);
  const preview = (code: string) => code.trim().replaceAll(/\s+/g, " ").slice(0, 60);

  const blocked: string[] = [];
  for (const [, attributes = "", code = ""] of html.matchAll(INLINE_SCRIPT)) {
    if (!/\bsrc\s*=/i.test(attributes) && !DATA_BLOCK.test(attributes) && !allows(code)) {
      blocked.push(`script: ${preview(code)}`);
    }
  }
  for (const [, code = ""] of html.matchAll(STYLE_ELEMENT)) {
    if (!allows(code)) {
      blocked.push(`style: ${preview(code)}`);
    }
  }
  const tags = [...html.matchAll(START_TAG)].map(([tag]) => tag);
  if (tags.some((tag) => EVENT_HANDLER.test(tag))) {
    blocked.push("an event handler attribute");
  }
  if (!allowsStyleAttributes(policy)) {
    const styled = tags.find((tag) => STYLE_ATTRIBUTE.test(tag));
    if (styled !== undefined) {
      blocked.push(`a style attribute: ${preview(styled)}`);
    }
  }
  return blocked;
}
