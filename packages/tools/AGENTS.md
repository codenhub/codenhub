# packages/tools

## Traps

- **TypeScript that only compiles crashes `hub`.** `hub` runs `src/cli.ts` with Node.js type stripping, not a build, so syntax that is not erasable, such as a constructor parameter property (`constructor(private readonly x: T)`) or an `enum`, fails at load with `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX`. `tsc -b` and Vitest both accept it, because `erasableSyntaxOnly` is off. Held on Node.js 24.22.1 on 2026-11-01. Prefer plain fields assigned in the constructor and `as const` objects; check a change by running a `hub` command that loads it.

- **A 403 from the brand host fails every build that runs `hub assets`.** `hub assets` reads `https://coden.agency/brand/` (`BRAND_URL` in `src/assets/brand-source.ts`), behind Cloudflare, and fails on a 403, while a 5xx counts as an outage; `apps/demo` then fails in Verify and the merge queue drops every pull request. On 2026-12-01 Cloudflare's Bot Fight Mode blocked GitHub's runners, and no WAF rule can exempt a path from it; turning it off fixed it. Prefer finding the blocking service in Cloudflare's Security → Events over treating a 403 as an outage, which would also hide a wrong brand path.
