/**
 * Code highlighting without `style` attributes, so a page's content security
 * policy can keep `style-src 'self'`. Shiki paints each token through a `style`
 * attribute; {@link codeStyleClasses} turns every one into classes that
 * `code-theme.css` defines.
 */

/** The Shiki theme every public site highlights code in. */
export const CODE_THEME = "github-dark-default";

/**
 * Every color {@link CODE_THEME} paints a token in, lowercase. Each has a
 * `.code-color-<hex>` rule in `code-theme.css`.
 */
export const CODE_COLORS = [
  "#79c0ff",
  "#7ee787",
  "#8b949e",
  "#a5d6ff",
  "#d2a8ff",
  "#e6edf3",
  "#f0f6fc",
  "#ff7b72",
  "#ffa198",
  "#ffa657",
  "#161b22",
] as const;

/** The declarations a `<pre>` carries that `code-theme.css` sets on `.astro-code` instead. */
const PRE_DECLARATIONS = new Set(["background-color", "color", "overflow-x"]);

/** Each other declaration Shiki or Astro writes, and the class that replaces it. */
const DECLARATION_CLASSES: Readonly<Record<string, string>> = {
  "font-style:italic": "code-italic",
  "font-weight:bold": "code-bold",
  "text-decoration:underline": "code-underline",
  "text-decoration:line-through": "code-strike",
  "user-select:none": "code-unselectable",
};

interface HastNode {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

/** The part of a Shiki transformer {@link codeStyleClasses} implements. */
export interface CodeStyleTransformer {
  name: string;
  root: (node: HastNode) => void;
}

function classesFor(style: string, tagName: string | undefined): string[] {
  const classes: string[] = [];
  for (const declaration of style.split(";")) {
    const [rawProperty = "", ...rest] = declaration.split(":");
    const property = rawProperty.trim().toLowerCase();
    const value = rest.join(":").trim().toLowerCase();
    if (property === "") {
      continue;
    }
    if (tagName === "pre" && PRE_DECLARATIONS.has(property)) {
      continue;
    }
    if (property === "color" && (CODE_COLORS as readonly string[]).includes(value)) {
      classes.push(`code-color-${value.slice(1)}`);
      continue;
    }
    const known = DECLARATION_CLASSES[`${property}:${value}`];
    if (known === undefined) {
      throw new Error(
        `Highlighted code has a style the sites have no class for: "${property}: ${value}". ` +
          "Add it to packages/site/src/code-theme.ts and code-theme.css.",
      );
    }
    classes.push(known);
  }
  return classes;
}

function replaceStyles(node: HastNode): void {
  const style = node.properties?.style;
  if (node.properties !== undefined && typeof style === "string") {
    delete node.properties.style;
    const added = classesFor(style, node.tagName);
    if (added.length > 0) {
      const existing = node.properties.class;
      const current = Array.isArray(existing) ? existing.join(" ") : typeof existing === "string" ? existing : "";
      node.properties.class = [current, ...added].filter(Boolean).join(" ");
    }
  }
  node.children?.forEach(replaceStyles);
}

/**
 * A Shiki transformer that replaces every `style` attribute in highlighted code
 * with classes from `code-theme.css`. It runs on the finished tree, after
 * Astro's own transformer has added its styles. A declaration it has no class
 * for fails the build rather than reaching a page the policy would break.
 *
 * @returns The transformer, for `shikiConfig.transformers`.
 */
export function codeStyleClasses(): CodeStyleTransformer {
  return { name: "codenhub-code-style-classes", root: replaceStyles };
}
