---
status: APPROVED
last_updated: 2026-12-01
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

### 2026-12-01, Workers Paid

Wrangler 4.157.0, compatibility date 2026-07-01, the package as built from `main` at `fe6541cb`. CPU time is each request's `cpuTime` from `wrangler tail`, over two passes of 20 requests per configuration: one in the order step 3 gives, one interleaving the configurations. One event of the 280 was missing from the tail. Every request returned 200; none hit a CPU limit.

| Configuration                    | Requests | Median | 95th percentile |    Max |
| -------------------------------- | -------: | -----: | --------------: | -----: |
| Default (`m=19456,t=2,p=1`), `/` |       40 |  75 ms |          116 ms | 155 ms |
| `memory=19456&passes=2`          |       40 |  54 ms |           96 ms | 113 ms |
| `memory=47104&passes=1`          |       40 |  70 ms |          155 ms | 211 ms |
| `memory=12288&passes=3`          |       40 |  48 ms |           87 ms |  95 ms |
| `memory=9216&passes=4`           |       40 |  49 ms |           91 ms | 128 ms |
| `memory=7168&passes=5`           |       39 |  47 ms |           76 ms |  87 ms |
| `/noop` baseline                 |       41 |   0 ms |            1 ms |   3 ms |

- One hash at any OWASP configuration costs about 45–75 ms of CPU time at the median and up to about 150 ms at the 95th percentile, close to the desktop figures (about 94 ms for the WebAssembly core at the default cost on 2026-11-30).
- The first two rows are the same cost and differ only in whether the query names it. Their minimums match (48 ms), and the gap between their medians is variance between isolates, not a difference in work.
- The 46 MiB configuration has the widest tail. Growing the core's memory on a fresh isolate is the likely cause; it was not isolated.
- The Free plan was not measured. Its 10 ms limit is below the fastest single request seen at any configuration (41 ms), so every hash is expected to fail with error 1102.
- A request right after `wrangler deploy` once returned Cloudflare's error 1042 with no exception in the logs; it did not recur in the 280 measured requests.
