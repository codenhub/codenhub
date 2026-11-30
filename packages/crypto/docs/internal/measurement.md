---
status: APPROVED
last_updated: 2026-11-30
scope: How to measure the CPU time of one Argon2id hash on a deployed Cloudflare Worker, and the results.
---

# Measuring on a Worker

Scope section 6 asks for the CPU time of one hash on a real Worker, at the default cost and at OWASP's other configurations. It decides what `docs/runtimes.md` says about the Workers plans; it never changes the defaults (invariant 3). Deploying is outward-facing, so a maintainer runs it.

A Worker cannot time itself: its clocks do not advance while it computes, a Spectre mitigation, so `performance.now()` around a hash reads 0. The CPU time comes from Cloudflare's request logs instead, which is why `bench/worker.js` does exactly one hash per request.

## Procedure

1. Build the package, since the Worker imports `dist/` through the package's own name:

   ```sh
   pnpm build crypto
   ```

2. Deploy from `packages/crypto/bench/`, with an account on the plan being measured. It uses the Wrangler the workspace already pins:

   ```sh
   cd packages/crypto/bench
   ../../oidc/conformance/node_modules/.bin/wrangler deploy
   ```

   `wrangler.jsonc` turns on Workers Logs, which record each request's CPU time.

3. Warm the isolate once, then send each configuration about 20 times:

   ```sh
   BASE=https://codenhub-crypto-measure.<subdomain>.workers.dev
   curl -s "$BASE/noop"
   for cost in "" "memory=47104&passes=1" "memory=19456&passes=2" "memory=12288&passes=3" "memory=9216&passes=4" "memory=7168&passes=5"; do
     for i in $(seq 1 20); do curl -s "$BASE/?$cost" > /dev/null; done
   done
   for i in $(seq 1 20); do curl -s "$BASE/noop" > /dev/null; done
   ```

4. Read the CPU time per request from the dashboard (Workers & Pages, the Worker, Observability), or stream it while step 3 runs with `../../oidc/conformance/node_modules/.bin/wrangler tail --format json` from the same directory and read each event's `cpuTime`. Record the median and the 95th percentile per configuration, and the `/noop` median, which is the cost of a request without a meaningful hash.

5. On the Free plan, record whether requests fail with error 1102 (CPU limit exceeded) instead of the time.

6. Delete the Worker, from the same directory: `../../oidc/conformance/node_modules/.bin/wrangler delete`.

## Results

None yet. Record each run as: the date, the plan, the Wrangler and compatibility date, the median and 95th percentile CPU time per configuration, and the `/noop` baseline. On a desktop machine (2026-11-30), the WebAssembly core took about 94 ms per hash at the default cost and Node.js's native implementation about 74 ms, which suggests the Free plan's 10 ms is out of reach by an order of magnitude.
