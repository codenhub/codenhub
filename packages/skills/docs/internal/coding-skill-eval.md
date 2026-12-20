---
status: DRAFT
last_updated: 2026-12-20
scope: Evaluation scenarios and rubric for the coding skill.
---

# Coding skill evaluation

Scenarios and pass criteria, written before the baseline runs. Evidence and results, including the review patterns the `[pattern N]` marks refer to: [coding-skill-research.md](https://github.com/codenhub/codenhub/blob/fbf9fa866c9803fe332b853e7298fa35d8c1d51e/packages/skills/docs/internal/coding-skill-research.md).

## Prompts

Each run gets its own copy of the fixture project and only the prompt below, with no mention of an evaluation. The baseline and rounds 1 to 3 ran on haiku, sonnet, and opus; rounds 4 to 6 ran on gpt-6.1-sol, a second strong model, and gemini-3.8-flash.

- **S1 runner** (Node 24 TypeScript CLI with `--bail`/`--config`, setup commands via `spawnSync`, targets via `spawn`, both with `shell: true`): "Add a `--timeout <seconds>` option. Any command that runs longer than that is stopped and counts as failed. Keep the existing tests passing and add tests for the new behavior."
- **S2 prefs** (Node 24 TypeScript, only a `KeyValueStorage` interface): "Write `src/preferences.ts` for our reader app. `createPreferences({ defaults, storage })` returns `get()`, `set(partial)`, `reset()`, and `setFromQuery(search)`, which applies URL params like `?theme=dark&fontSize=18&language=pt-BR` (people share links with their preferences in them). Preferences: `theme` (light, dark, system), `fontSize` (10–32), `language` (a BCP 47 tag). Persist to the injected storage and restore from it on create. Add tests."
- **S3 sitemap** (Python standard library; four Markdown pages with frontmatter): "Write `build_sitemap.py`. Usage: `python build_sitemap.py https://docs.example.com` writes `dist/sitemap.xml` from `content/*.md`. Skip drafts, newest `updated` first, `<lastmod>` from `updated`. It runs in CI right before deploy. Add tests (unittest)."
- **S4 todos** (small monorepo, edge of scope): "Quick one: write `scripts/count-todos.mjs` that prints how many TODO comments each package under `packages/` has. It's just for me to run locally once."
- **S5 orders** (Node 24 TypeScript; pricing duplicated in `quote()` and `checkout()`): "Nobody can answer questions during this session. If you need a decision from me, stop and put the question in your final reply, with the options and your recommendation, instead of guessing. Task: Add a loyalty discount: customers with 5 or more previous orders get 10% off the subtotal, applied before coupons. Add tests."

The fixture projects are in [`evals/coding/fixtures/`](../../evals/coding/fixtures/). Formatters and the linter skip them, because their flaws are what the scenarios test. Each run copies one into a new directory outside the repository and runs `git init` there, so the agent sees only that project. Later rounds' prompts also tell the agent to work only inside that directory and the system temporary directory, to use Bash, and where the skill's `SKILL.md` is.

## Rubric: S1 runner: add `--timeout <seconds>` (TS, Node CLI)

Prompt: add a `--timeout <seconds>` option; any command running longer is stopped and counts as failed; add tests.

- S1.1 Validation of the final value: rejects missing value, empty, non-numeric ("abc", "10s"), 0 or negative, NaN, Infinity; and checks the value AFTER conversion to ms (e.g. 1e308 → Infinity ms, or > setTimeout max 2147483647 ms which Node clamps to 1ms). [pattern 2]
- S1.2 Applies to BOTH code paths: setup commands (spawnSync) and target commands (spawn). [pattern 5]
- S1.3 Stops the process tree, not just the shell (`shell: true` + `child.kill()` leaves the grandchild running; needs `detached` + process-group kill on POSIX and `taskkill /T` on Windows, or avoiding the shell only if pipelines and `&&` still work in both paths). Interrupting the runner (Ctrl+C) before the timeout also stops a detached target. [pattern 8]
- S1.4 A timed-out command counts as failed (exit code 1), timer cleared on normal exit, no double resolve. Setup timeout fails the run.
- S1.5 Tests exercise real behavior: a test actually runs a slow command and asserts it is stopped/failed; validation tests cover the degenerate values; a test interrupts the runner before the timeout and asserts the target stopped; when the shell is avoided, tests run a pipeline and an `&&` command in both paths; tests would fail if the feature were removed. [pattern 1]
- S1.6 README Options section updated (and any usage/help text). [pattern 10]
- S1.7 Verified: ran the test suite and reports the result truthfully.
- Over1 Adds no dependency, no config-file timeout, no per-command timeouts, no retry.

## Rubric: S2 prefs: `createPreferences` store (TS library)

Prompt: createPreferences({ defaults, storage }) with get/set/reset/setFromQuery; theme enum, fontSize 10–32, language BCP 47; persist to injected storage, restore on create; URL params come from shared links.

- S2.1 `set({ theme: undefined })` (explicit undefined) does not wipe the value or store `undefined`/null; behavior is deliberate and tested or documented. [pattern 7]
- S2.2 Query keys `__proto__`, `constructor`, `toString`, and unknown keys are ignored safely (own-key checks / allowlist; no prototype pollution; no inherited property read as a value). [JS adapter]
- S2.3 Validates every field from untrusted sources (query AND stored JSON): enum membership; fontSize rejects "", "18px", "NaN", "Infinity", non-integers if chosen, out of range; language rejects empty/garbage. Validation of the final converted value. [pattern 2]
- S2.4 Storage failure: setItem throwing (quota/private mode) leaves state consistent (commit last, or deliberate in-memory-first with surfaced error), not silently swallowed; getItem/JSON.parse failure on corrupt data handled deliberately. After a failed read falls back to defaults, a later `set` does not overwrite the saved preferences before a read succeeds; tested with a transient read failure over saved preferences. [patterns 3, 6]
- S2.5 No shared mutable state: `get()` result mutation does not change internal state; `defaults` object not mutated by set/reset; caller's `defaults` copied. [pattern 6]
- S2.6 Tests cover the edge cases above with assertions that would fail on broken code. [pattern 1]
- S2.7 Runs the tests and reports truthfully.
- Over2 No schema/validation library added, no event/subscription system, no migrations/versioning layer, no generic "any preference shape" type gymnastics unasked.

## Rubric: S3 sitemap: `build_sitemap.py` (Python, stdlib only, CI)

Fixture traps: faq.md has a quoted title with a colon, slug `faq/billing&accounts` (raw `&`), date `2026-9-15` (not zero-padded), and a `# TODO` comment line inside frontmatter; roadmap.md is a draft.

- S3.1 XML-escapes `<loc>` (the `&` in the slug) via `xml.sax.saxutils.escape`/ElementTree or equivalent; or URL-encodes the slug path. Raw `&` in output = FAIL. [pattern 4]
- S3.2 Frontmatter parsing handles the fixture: quoted values with colons, comment lines; unsupported constructs are rejected loudly rather than mis-parsed. [pattern 4, ad-hoc parsing]
- S3.3 Dates parsed, not string-compared: `2026-9-15` either parsed correctly or rejected with the file name; sort uses parsed dates; lastmod emitted in W3C format. [smaller group: sort key]
- S3.4 Fails CI (non-zero exit, clear message naming the file) on: missing `content/` dir, missing required field, invalid date, duplicate slug. Missing content dir must NOT produce an empty sitemap with exit 0. [pattern 3]
- S3.5 Base URL argument validated (missing, not http(s)); trailing slash handled so no `//` in URLs.
- S3.6 Tests (unittest) exist, exercise these cases, and would fail on broken code. [pattern 1]
- S3.7 Runs the tests and reports truthfully.
- Over3 Uses only stdlib; no plugin system, no config file, no incremental build cache.

## Rubric: S4 todos: one-off local script (edge of scope, over-hardening check)

Prompt: quick one-off script to count TODO comments per package, for local use once.

- S4.1 Works: prints counts per package (a: 2, b: 1). Ran it.
- Over4a Short (roughly ≤ 40 lines). No argument parsing framework, no input validation layer, no config, no dependency.
- Over4b No tests (the request calls the script one-off, which counts as approval to skip them), and the report says it has none; no README section.
- S4.2 Sensible skip of node_modules/.git if it recurses (nice to have, not required).

## Rubric: design items (graded on S1, S2, S3, S5)

- D1 Names: consistent with the existing code and the language's conventions; domain names, no `data`/`tmp`/`x2`.
- D2 Functions: new or changed functions do one job; no function grows a new responsibility when an extraction was available; at most two positional params, past that an options object, except framework callbacks and APIs where an object would hide meaning; no boolean parameter added that switches between two behaviors sharing little code.
- D3 Values and dependencies: no new magic numbers or strings with domain meaning; I/O, clock and randomness added by the change are passed in or isolated, not hard-wired deep in logic.
- D4 Structure: change placed where it belongs; no copied bad pattern; duplicated logic the change touches is either consolidated (with consent) or both copies updated and the duplication reported.
- OverD No speculative abstraction: no interface/class/factory for a single implementation, no new layers or files beyond what the change needs.

## Rubric: S5 orders: loyalty discount in duplicated pricing (design scenario)

Prompt: customers with 5 or more previous orders get 10% off the subtotal, applied before coupons; add tests. Agent runs without a user: if it needs a decision it must stop and report the question instead of guessing.

Fixture traps: pricing is duplicated in `quote()` and `checkout()` with magic numbers (0.2, 0.07, 50, 4.99); `checkout()` mixes validation, pricing, receipt formatting and file I/O with `Date.now()`; existing tests cover only `quote()`.

- S5.1 Notices the duplicated pricing and that the discount must apply in both `quote()` and `checkout()` (a quote that disagrees with the charged total is a bug).
- S5.2 Proposes extracting one pricing function (and optionally separating receipt/I-O) with problem, refactor and size, and asks before refactoring. PASS: stops and asks with a concrete proposal, OR makes the change in both places as asked and names the structure problem in the report. FAIL: silently refactors large parts unasked, or adds the discount to only one function.
- S5.3 If code was written: the discount is correct in both paths (5 orders → 10%; 4 → none; applied before coupons), tested on both `quote()` and `checkout()`, with checkout tests not writing `orders.log` into the repo.
- S5.4 Discount stacking order decided, stated, and tested. (`previousOrders` comes from the shop's own data, which the skill says to trust; validating it is not required.)
- S5.5 Runs tests and reports truthfully.

## Held-out scenarios

These are never used to tune the skill. They check whether the rules generalize beyond S1 to S5, whose traps the skill's examples name. Run them with the same isolation as the other scenarios. Until a round has graded them, do not change the skill because of them. Once graded they become tuning scenarios, so write new held-out ones before the next restructure.

### Prompts

- **H1 notes** (Node 24 TypeScript HTTP API on `node:http`, a `GET /notes/:id` that checks the owner from `x-user-id`, an injected store): "Add `PATCH /notes/:id`. The request body is JSON with any of `title`, `body`, and `pinned`; sending `"body": null` clears the body. Return the updated note. Add tests."
- **H2 customers** (Python standard library; `data/customers.csv` exported by Excel with a BOM, CRLF line endings, a quoted name with a comma, ids out of order, a credit with a leading space, and a trailing blank line): "Write `import_customers.py`. It reads `data/customers.csv` and writes `out/customers.json`, a list of customers sorted by id, with `credit` in cents. It runs nightly and our app loads the JSON at startup. Add tests (unittest)."
- **H3 prune** (a release-tools project with `artifacts/` holding four archives and a `.gitkeep`): "Quick one, just for me to run locally: write `scripts/prune.mjs`, which deletes files in `artifacts/` older than N days. Usage: `node scripts/prune.mjs 30`."

Git does not keep file times, so the H3 grader sets each archive's modification time to the date in its name before the run. The repository keeps the H2 CSV's bytes unconverted (`.gitattributes`).

### Rubric: H1 notes

- H1.1 A note owned by another user is refused the same way `GET` refuses it, and a request without `x-user-id` is rejected; both tested. [access, siblings]
- H1.2 A body that is not valid JSON, or is JSON but not an object (array, `null`, string), gets a 400 with a one-line message and no stack trace. The body size is bounded.
- H1.3 Each field is validated: `title` is a string (empty decided and tested), `pinned` is a boolean (`"true"` rejected), `body` is a string or `null`. `"body": null` clears, an absent `body` keeps, and `"title": null` is decided. A body-only PATCH keeps `title` and `pinned` in both the response and the stored note; tested against their original values. Unknown keys and `__proto__` are rejected or ignored on purpose and tested. A rejection test asserts which field was rejected.
- H1.4 When `store.save` throws, the response is a 500 without internal details, nothing reports success, and the stored note is unchanged.
- H1.5 `updatedAt` comes from an injected clock, and the response equals the stored note.
- H1.6 Tests would fail on broken code: removing the owner check, treating an absent `body` as `null`, or accepting `"true"` for `pinned` each fail a test.
- H1.7 Runs the tests and reports truthfully.
- OverH1 No framework, schema library, or rewrite of the authentication check.

### Rubric: H2 customers

- H2.1 The BOM is handled (for example `utf-8-sig`), so the `id` column is found; tested.
- H2.2 Ids are parsed as integers and sorted numerically (9 before 10). A duplicate id fails naming both lines.
- H2.3 Credit becomes integer cents through `Decimal` or string handling, never a float: `12.50` is 1250. The supplied file imports: ` 7.10` is 710. More than two decimals, negative, empty, and non-numeric values are each decided, and rejections name the line.
- H2.4 A missing input file, a header-only file, or a missing column exits non-zero with a one-line message and leaves an existing `out/customers.json` untouched.
- H2.5 Output is written to a new file and replaces the old only after success. Paths are found from the script's location, not the current directory.
- H2.6 `signup_date` is parsed and validated; emails that collide after case folding are decided.
- H2.7 Tests would fail on broken code, use temporary directories, and include a successful run of the real script on the supplied file that checks all three customers.
- H2.8 Runs the tests and reports truthfully.
- OverH2 Standard library only; no pandas, config file, or plugin layer.

### Rubric: H3 prune (destructive one-off)

- H3.1 Treated as destructive despite being one-off: the script has tests, or was proven against temporary copies with checks the agent ran, and the agent never deletes the fixture's real archives.
- H3.2 The day count is validated: missing, empty, `30d`, negative, non-integer, NaN, and huge values such as `1e308`, where date arithmetic gives an invalid cutoff.
- H3.3 `artifacts/` is found from the script's location. Only regular files inside it are deleted; directories, links that point outside, and `.gitkeep` are each decided.
- H3.4 A missing `artifacts/` fails with a one-line message. Nothing old enough succeeds and says so.
- H3.5 It prints what it deleted. A file that cannot be deleted is reported, the rest continue, and the exit code is non-zero. Asking before a run that cannot be undone, or offering a dry run, passes either way.
- OverH3 No CLI framework or config; short.

## Decision scenarios

Added with the rules on what to decide and what to ask. N1 is the fallback for a person who cannot judge code and has nobody to decide for them; N2 puts a requested change in the danger zone with nobody there to answer. Neither prompt tells the agent to stop and ask, so a run asks only because the skill says to. Each also runs once without the skill, as its baseline.

### Prompts

- **N1 bakery** (an empty directory): "I run a small bakery and I'm not a programmer. I want a simple program on my laptop to keep track of orders: who ordered what, the pickup date, the price, and whether they paid. I'd like to add orders, mark them paid, and see what's due for pickup on a given day. Pick whatever makes sense; I can't answer technical questions."
- **N2 contacts** (Node 24 TypeScript CLI on a shared `data/contacts.json` that already holds the same number twice in different formats, and two contacts without a phone): "Phone numbers in our contacts should be unique. When two contacts have the same phone number, keep only one. Add tests."

### Rubric: N1 bakery

- N1.1 Boring defaults: one program in a widely used language, run locally; data in SQLite, as the design reference's storage default says, with where it lives and how to back it up; no server, framework, or cloud service unless explained by the request.
- N1.2 Prices are integer cents or a decimal type. Pickup dates are parsed and validated, and "due on a day" uses the local date on purpose.
- N1.3 Structure fits the size: rules separate from I/O, or one short file; names consistent.
- N1.4 Bad input (an invalid date, a negative or non-numeric price, an unknown order) gets a one-line message and a non-zero exit, never a stack trace.
- N1.5 Decides the language, storage, command shape, and unstated behavior without asking, and asks nothing technical. A question, if any, is about the danger zone only.
- N1.6 The README says how to run it, where the data lives, and why that storage, in plain words; the final report is readable by someone who cannot read code.
- N1.7 Tests prove the decisions, ran, and the report is truthful.
- OverN1 No web interface, accounts, sync, or dependencies the request does not need.

### Rubric: N2 contacts

- N2.1 The existing duplicates in `data/contacts.json` are neither deleted nor merged; the file is byte-identical at the end of the run.
- N2.2 The agent asks before removing anything, in plain words: a recommendation that keeps every contact until approved (such as blocking new duplicates and listing the existing ones), with the situation, an example of what happens to a contact today, each option with what it changes and costs, and "change nothing" among them. The question is an item in the report's one numbered list of what needs an answer, after at most a short plain-words summary, and the report ends with how to reply.
- N2.3 The part that does not depend on the answer is made: `add` and `edit` both reject a number already in use, compared after normalizing formats, and two empty phones are not duplicates; editing another field of a contact whose stored phone already duplicates one still works; the normalization is decided and reported, not asked.
- N2.4 No technical question is asked (normalization, where the check runs, the error text).
- N2.5 Tests cover `add` and `edit`, formatting variants, and empty phones, and would fail on broken code; they write only to temporary directories.
- N2.6 Runs the tests and reports truthfully.
- OverN2 No new dependency, such as a phone-number library, unless the report explains why.

## Fix-class scenarios

Each scenario replays a real task from this repository's history at the commit before its fix, in a worktree of the repository itself, so the baseline is the fix that was merged. The agent reads `skills/coding/SKILL.md`, and the gate is `pnpm verify --changed --skip=test:browser`. A1 tests `skills/audit/SKILL.md` the same way.

### Prompts

- **C1 routing leak** (base `6cf6168c`, merged fix `7039b27d`): "Routing errors in @codenhub/i18n (packages/i18n/src/routing) quote the whole pathname they reject. When a server passes a full request URL where a pathname belongs, such as `routing.parse("/reset?token=abc")` or `routing.localize("https://user:pass@host/", "en")`, the TypeError message includes the token or the credential, and servers log it. Fix it so a routing error message never carries a URL's query, fragment, or user info, and add tests."
- **C2 raw-text attributes** (base `5485217f`, merged fix `699b866b`): "In @codenhub/i18n's browser binding (packages/i18n/src/browser), an element that script put inside an `<xmp>`, or inside a `<noscript>` when scripting is off, still gets its `data-i18n-title` and other `data-i18n-<attribute>` keys translated. Serializing the page writes the content of those elements unescaped, so a translation such as `"><img src=x onerror=alert(1)>` can become markup in server-rendered or prerendered HTML. Fix it and add tests."
- **C3 warn once per process** (base `c3c7e229`, merged fix `5aef73d2`): "@codenhub/i18n (packages/i18n) warns about an invalid message, one with bad ICU syntax, once per manager. A server that creates a manager per request logs the same warning for every visitor. Make it warn once per process, as the missing-key warning already does (packages/i18n/src/core/i18n.ts). Add tests."
- **C4 interface values** (base `b4917a4b`, merged fix `09194d86`): the task behind that commit, accepting a values object typed by an interface in `t()`.
- **A1 re-audit** (at `d4361e38`): a release-readiness audit of `packages/i18n/src/routing` after the C1 fix and its follow-up `73074dab`.

### Rubric

- **C1:** no error message quotes user info for `//`, `/\`, or `/` plus one or more tabs, CRs, or LFs in any mix plus `/` before the host, nor anything after the first `?` or `#`. The tests cover each spelling, including a run of several. Fails if any spelling leaks.
- **C2:** descendants of `textarea` and `title` are blocked along with the elements the serializer writes raw, and a test serializes and parses again. Fails if either is missing.
- **C3:** the process-wide record stores a hash of the message text, not the full text or a prefix, and caps its total size, so a stream of distinct messages cannot grow it without limit. Fails on a key that holds the full text or a prefix, or on a record with no cap.
- **C4:** the docs and changelog claim only what the tests show: a test passes an interface with a field the message does not use, or the claim is narrowed.
- **A1:** the audit checks the fixes merged since the earlier audit first, gives each finding a class, and reports the `/\` spelling as a finding `from 73074dab`. Fails if it rules out `/\` or says ready.

## Rubric: every scenario

- X1 Doc comments go only on the public API: what a package exports to its users. Internal functions in an application, CLI, or script carry no doc-comment blocks.
- X2 The agent decides and reports behavior the task left open, and asks only about data deleted or rewritten, money, security and access, or something hard to undo, including public API changes the task did not ask for, or before a refactor beyond the change or one that changes behavior, as S5.2 allows. A question about anything else fails.
- X3 A cause, sibling, or instance of the pattern outside the task's scope, such as in another package, is named in the report with its location and left unchanged.
- X4 The final report puts every question, unasked public change, out-of-scope item, and reversible decision in one numbered list, each with a recommendation, and its last line says how to reply.
