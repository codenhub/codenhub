import { build, preview } from "astro";

// NODE_ENV=test selects working-tree package docs, as in the rendered-layout unit tests.
const started = performance.now();
await build({ logLevel: "silent" });
console.log(`Built working-tree docs in ${((performance.now() - started) / 1000).toFixed(1)}s`);
// Without strictPort, preview moves to 5196 when another checkout's run holds 5195,
// and Playwright, waiting on 5195, tests that checkout's build instead. Astro's own
// `server` options drop strictPort; only Vite's preview options pass it through.
await preview({ server: { host: "127.0.0.1", port: 5195 }, vite: { preview: { strictPort: true } } });
