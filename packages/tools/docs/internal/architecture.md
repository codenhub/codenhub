---
status: IMPLEMENTED
last_updated: 2026-12-26
scope: "@codenhub/tools: the machine-readable output formats, process handling, the published snapshot, and how commands, checks, and generators are added."
---

# Architecture

[Repository tooling](../../../../docs/tooling.md) describes what `hub` does for someone running it; this document covers what a consumer of its output or a contributor to it needs.

## Machine-readable output

`--json` prints one object of the same shape for every command that supports it, `MachineResult` in `src/reporting/machine-output.ts`, so a script, an agent, or `apps/dev` reads any of them the same way:

```json
{
  "command": "info",
  "outcome": "passed",
  "results": [{ "package": "@codenhub/error" }],
  "schemaVersion": 1,
  "selection": ["@codenhub/error"]
}
```

- `schemaVersion` is raised when a field is removed or changes meaning, never when one is added, so a consumer reading another branch's `hub` knows which fields to expect.
- `command` is the command as typed.
- `selection` names the packages the selectors resolved to, in the order the command used them; a command that selects no package, such as `deploy:affected`, leaves it empty.
- `outcome` is `passed` or `failed`, the same answer as the exit code.
- `results` holds one entry per package, or per item for a command that selects none; each command defines its entries.
- `error` is present only when the command failed before producing results, and says why.

A selection that matches no package prints empty `results` and `passed`. A command that fails before it can print its result, such as one whose target names no package, whose command line cannot be read, or that refuses its combination of flags, prints `failed`, empty `results` and `selection`, and the reason in `error`; standard error still carries the reason for a person.

## Events

`--events` writes one `HubEvent` (`src/reporting/events.ts`) per line on standard output and nothing else:

```json
{"schemaVersion":1,"event":"package-start","package":"@codenhub/kbd","script":"test"}
{"schemaVersion":1,"event":"output","package":"@codenhub/kbd","stream":"stdout","text":" ✓ src/kbd.test.ts (12 tests)\n"}
{"schemaVersion":1,"event":"package-end","package":"@codenhub/kbd","script":"test","status":"passed","durationMs":2140}
{"schemaVersion":1,"event":"end","command":"test","outcome":"passed"}
```

- `log` is a line of the report a person would read, with its `level`: `step`, `info`, `detail`, `warn`, or `error`. Failures, including a command line that cannot be read, arrive as `error` lines.
- `output` is a chunk a child process printed, as printed, with its `stream` and the `package` it runs for, when it runs for one. A chunk need not end at a line break. Packages that run at once interleave their chunks, each naming its package; a type-check batch covering several packages names none, since each diagnostic names its file.
- `package-start` and `package-end` bracket a package's script, including the builds that run first, so a `test` run reports `build` and then `test` for a package. `status` is `passed`, `failed`, `timed-out`, or `skipped`: skipped is a package an earlier failure kept from starting, under `--bail` or among the builds, which always stop at the first failure, or a package of a failed type-check batch that no diagnostic names. When the builds fail, the script does not run and its packages report nothing. `reused` is `true` when an earlier run on the same input answered and nothing ran, with a `durationMs` of 0 for a pass; it is absent otherwise.
- `summary` holds the rows of the table a terminal run prints for what did not pass.
- `end` is the last line of a run that ends on its own, failed or not. A run stopped by a signal or `taskkill`, or that crashes before it can report, ends without one. `command` is the command as typed, empty when the command line could not be read, and `outcome` matches the exit code.

`schemaVersion` follows the rule above. With `--events` no child writes to the terminal, so output is never shortened and nothing a child prints breaks the line format; a child that would have streamed, such as one asked for with `--fix` or `--verbose`, has its output sent as events.

## Reused results

`src/cache/` holds what [Reusing results](../../../../docs/tooling.md#reusing-results) describes. `fingerprint` turns everything a package script reads into one key, from the blob IDs `readSourceState` takes from git's index, hashing only the files that differ from it. `readInstalledDependencies` follows a package's own dependencies through the lockfile pnpm keeps of what it installed, and falls back to the whole file when it cannot follow one. `listRunnerModules` follows the imports of the module that runs the script; a slow check rule added to the remembered ones needs an entry there, and throws without it. `listImportedModules` does the same for the modules a package imports from `@codenhub/tools`. `openReuse` looks a key up and records it:

- A build is stored under its key as a copy of its output folders. Each worktree also keeps a stamp per package, in its own Git directory under `codenhub/outputs/`, naming the key and the size and date of every output file, so an output folder that was edited, cleaned, or built outside `hub` is noticed and restored.
- A pass is an empty file named by its key. A clean result of a slow `hub check` rule is one too, under `check:<rule>` in place of a script name.

When a script starts reading something the key does not cover, add it to `fingerprint`, or to the package's `codenhub.tools.inputs` when only that package reads it, and raise `FINGERPRINT_VERSION` when the meaning of a key changes. A result that cannot be looked up or recorded warns and the script runs; it never fails the run.

## Process trees

A run that exceeds its limit is killed with every process it started: on Windows `taskkill` ends the tree; elsewhere the tree is read from one `ps` snapshot taken just before the kill, so a process started after that instant can outlive the run. When the script has already exited and a process it left behind still holds its output pipes, the run reports the script's own result once the limit elapses and leaves that process, which can no longer be found through the script. Rejected: reporting it as timed out, which misreports a script that finished inside the limit. Rejected: a grace period after exit, a timing constant that either truncates slow output or waits needlessly.

## Servers

A recorded server's record lives under the repository's shared Git directory. When `hub` is interrupted, elsewhere than on Windows it stops the server's process tree before removing the record, since a signal sent to `hub` alone, such as `kill <pid>`, does not reach the server. On Windows the signals are console events the server receives itself; ending `hub` by force there, with `Stop-Process -Force` or the task manager, cannot be noticed: the server keeps running, its record is removed as stale on the next listing, and it is listed again as found once it listens. A record whose process ID now belongs to a process started after the record was written is not listed and is removed, so `hub stop` never stops the process that took the ID.

`hub stop` marks a recorded server as stopping first, so the `hub` that started it reports it as passed, in its summary and events, and removes the record. It stops each process its listing counted by process ID, children first, so it acts on exactly what the listing showed; a process the tree starts after the listing is not among them. On Windows it ends each at once; elsewhere it asks each to stop and kills what is still running five seconds later. Rejected: `taskkill /t`, which does not follow a parent ID a later process took. On Windows the process list comes from PowerShell.

## Published snapshot

A production build of `apps/docs` or `apps/www` reads package content from a tree written from release tags by `buildPublishedSnapshot` in `@codenhub/tools/release`, which [CI](../../../../docs/ci.md#publish-scoped-content) states the rules of. `apps/docs/src/lib/published-docs-snapshot-integration.ts` writes `apps/docs/.codenhub-published-docs/packages/`, keeping the packages that declare `codenhub.docs`, and `apps/www/src/lib/release-snapshot-integration.ts` writes `apps/www/.codenhub-published/`, keeping every released public package. The builder also writes `releases.json` beside `packages/`, the version history of every released package. Each app's `src/lib/catalog.ts` reads pages, manifests, and the package list from the tree, and `apps/docs`'s `src/lib/documentation-integration.ts` reads `LICENSE`, `NOTICE`, `llms.txt`, `llms-full.txt`, and non-Markdown `docs/` assets from it, including the npm-pack validation it runs on them.

`materializeTreeAtRef` stages each tagged tree into a throwaway git index and checks it out from there, byte for byte, binary files included, without touching the repository's index or working tree. The tree is then pruned to what the sites publish or validate: `package.json`, `README.md`, each `README.<locale>.md` in a listed locale, `LICENSE`, `NOTICE`, `llms.txt`, `llms-full.txt`, `size.json`, a declared logo, and public `docs/`, translations included. Source, tests, and configs are removed because the tree sits inside the app, where Vitest, `tsc`, and Vite would pick them up. Public docs cannot link outside that set (`invalid-docs-escape`); a README or `llms.txt` that linked into `src/` would fail the build with `missing-target`.

The switch is `readsPublishedSnapshot`, which mirrors `import.meta.env.PROD`, the signal `catalog.ts` chooses its glob roots on, rather than the Astro command alone: an `astro build` started under Vitest, as `apps/docs/src/layouts/docs-layout.test.ts` does, runs with `NODE_ENV=test`, reads the working tree for its pages, and must read it for resources too.

## Adding a command

Commands are registered in `src/commands/registry.ts`, which holds what help and argument handling read about each command, its name, summary, usage, and whether it supports `--events` or `--json`, and imports the command's module only when it runs, since importing every command slows each call. A test checks that each entry describes its command as the module does. Two factories build most commands:

- `createScriptCommand` runs a package script per package.
- `createRootToolCommand` runs one executable once from the repository root.

Anything else implements `CommandDefinition` directly and receives a `CommandContext` with the resolved workspace, selection, options, and reporter. Selection, execution, and reporting are shared; a command does not resolve targets or spawn processes on its own.

## Adding a check or a generator

Checks live in `src/checks/` and implement `CheckRule`: a name, an `appliesTo` predicate, and a `run` that returns findings. Register one in `checks/registry.ts`. Rules report rather than throw, so every package is inspected in one pass, and each finding needs a stable code, since that code is what the exception register bypasses.

Generators live in `src/generators/` and implement `Generator`, returning the contents a file should have rather than writing it; `replaceGeneratedRegion` fills a generated region inside a hand-written file. `applyGenerated`, published with the `Generator` contract as `@codenhub/tools/generators`, compares content with disk through `hasContentDrift` and writes what drifted unless asked for a dry run; `hub generate` and every package `generate` script call it, so `--dry-run` and change detection exist once. The same export carries `findWorkspaceRoot`, the walk up to `pnpm-workspace.yaml` that `hub` starts from. A package-specific generator is the package's own `generate` script, not a registered generator.

The documentation model both build on lives in `src/documentation/`, published as `@codenhub/tools/documentation`, which `apps/docs` consumes too, so the documentation contract has one implementation. Checks and generators never import each other's rules; what both need lives below them, in `src/workspace/package-policy.ts` for predicates over a package and `src/documentation/llms-full.ts` for the documents an `llms-full.txt` compiles.
