// Runs the scenarios on Bun or Deno against the built package, resolved by its own name, so the runtime
// picks the entry its export conditions choose. Both answer to the `node` condition but have no
// `crypto.argon2`, so this also proves the `node` entry falls back to the WebAssembly core.
//
//   bun tests/runtimes/smoke.mjs
//   deno run --allow-read --allow-env tests/runtimes/smoke.mjs

import * as crypto from "@codenhub/crypto";

import { runScenario, scenarios } from "../scenarios.ts";

const runtime = globalThis.Bun
  ? `Bun ${globalThis.Bun.version}`
  : globalThis.Deno
    ? `Deno ${globalThis.Deno.version.deno}`
    : "an unknown runtime";
const names = Object.keys(scenarios);
const outcomes = await Promise.all(names.map((name) => runScenario(crypto, name)));
let failed = 0;
for (const [i, name] of names.entries()) {
  const outcome = outcomes[i];
  if (outcome === "ok") {
    console.log(`ok   ${name}`);
  } else {
    failed += 1;
    console.log(`FAIL ${name}: ${outcome}`);
  }
}
console.log(`${names.length - failed} of ${names.length} scenarios passed on ${runtime}`);
if (failed > 0) {
  process.exitCode = 1;
}
