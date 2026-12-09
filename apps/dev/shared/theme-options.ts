import type { ThemeOptions } from "@codenhub/theme";

/**
 * Theme options shared by the page, which switches the theme, and the build, which writes the
 * script that applies the saved theme before the first paint. Both must agree, or the page flashes.
 */
export const themeOptions = { storageKey: "codenhub-dev-theme" } satisfies ThemeOptions;
