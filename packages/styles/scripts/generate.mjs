/* The package's `generate` script: the tokens it takes from
   `@codenhub/style-system` first, then the palette, which compiles the
   package with them. Each reads `--dry-run` itself. */
await import("./generate-tokens.mjs");
await import("./generate-palette.mjs");
