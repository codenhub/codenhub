/// <reference types="astro/client" />

// Served by `frisket/vite` with the `@codenhub/icons/frisket` source, or empty by
// `@codenhub/icons/vite` in inline SVG mode. The base layout imports it so an
// Astro host injects the generated mask stylesheet — Astro never runs
// `transformIndexHtml` for its own pages, which is the hook the plugin would
// otherwise use.
declare module "virtual:icons.css";
