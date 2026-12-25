---
status: IMPLEMENTED
last_updated: 2026-12-25
scope: How apps/dev implements its specification (spec.md), and what it relies on from hub.
---

# Architecture

[The specification](spec.md) says what the development app is for, what it shows, and what it does. This document records how `apps/dev` does it: where its information comes from, how it runs and stops processes, how it keeps the maintainer the only one able to use it, and what it is built with.

## One instance for the machine

One instance serves every worktree. It lists them with `git worktree list --porcelain`, which reports worktrees wherever they live, including those created outside the main checkout's folder.

It listens on `127.0.0.1:4300`, a port nothing else in the workspace uses: Astro defaults to 4321, wrangler to 8787, and the package dev environments use the 5180s and 5190s. A second instance that finds the port held by a healthy instance prints that instance's address and exits, rather than choosing another port, so there is never more than one to look at.

Rejected: one instance per worktree. Instances would compete for ports, each would see only its own worktree's servers, and the app exists to be the one place to look.

## Information comes from hub

Every fact about a package comes from running `hub` in the worktree it describes, as a child process, and reading its machine-readable output. Facts `hub` does not own, such as a worktree's branch and how far it is from `main`, come from `git`.

Each worktree runs its own `hub` because each branch can carry a different version of it, with different rules. A branch that changes how readiness or size is judged must be shown by that judgment, or the app reports something the branch's own checks would contradict.

- Rejected: importing `@codenhub/tools` into the app, which runs the app's own copy of the rules against every worktree.
- Rejected: computing facts in the app, where every rule would exist twice and the copy would drift without any check noticing.
- Rejected: parsing `hub`'s human-readable output, whose wording is free to change.

What `hub` offers for this, `--json` with its `schemaVersion`, `--events`, `hub info`, `hub servers`, `hub stop` and `hub release --skip-verify --json`, is documented in [`docs/tooling.md`](../../../../docs/tooling.md#machine-readable-output). It is one machine interface designed as a whole rather than one flag at a time, since agents, CI and scripts read it too.

Since worktrees run different versions of `hub`, the app expects one that lacks a command or a field. It checks every output it reads, from `hub info`, `hub servers`, `hub release`, and a run's events, against the shape it uses, and shows one that does not match as unavailable, with the reason: a branch whose `hub` changed a field without raising its schema version must not take the app, and every server and run it started, down with it. One malformed package makes that worktree's whole list unavailable, since a partial list would hide that the branch's `hub` is out of step. An event whose kind the app knows but whose fields it cannot read shows as a line of output.

Which packages a branch changes is the exception. The app lists the files the branch changed since it left `main`, with `git diff --name-only --no-renames -z` against the merge base, adds its uncommitted files, and assigns each to the package whose folder holds it, using the folders the main checkout's `hub` reports. A moved file counts at both its paths, since moving it out of a package's folder changes that package too. Files are assigned again only when a worktree's changed files, its packages, or the main checkout's packages are read again, since a branch can carry thousands of changed files and the state is built on every change. It is a fact about files, so it holds on every branch whatever its `hub` can do.

Rejected: asking each branch's `hub` which packages it changes. A branch older than that command could never say, and those are often the branches most worth knowing about.

## Servers

`hub` keeps the registry of servers, as [`docs/tooling.md`](../../../../docs/tooling.md#servers) describes, so a server started from a terminal is known to the app too, and an agent can list and stop servers without the app open. An entry lives under the repository's shared Git directory (`git rev-parse --git-common-dir`), at `codenhub/servers/<pid>.json`, so every worktree sees it and nothing is written into a working tree; one file per server means two writers never edit the same file.

The list merges the registry with a scan of local listening ports (`netstat -ano` on Windows, `lsof -iTCP -sTCP:LISTEN -P -n` on macOS, `ss -ltnp` on Linux), which finds servers started without `hub`. Only Node processes are listed, so a database or another application is never offered for stopping, and a process belongs to a worktree when the worktree's path appears in its command line. `hub stop` refuses a found server with no worktree, since it may be another project's server or a program the maintainer runs for something else.

- Rejected: the registry alone, which misses servers started by hand, the leftovers the list exists to find.
- Rejected: the port scan alone, which cannot always tell which worktree a process belongs to and costs a process listing on every refresh.

An entry is a persisted format that every worktree's `hub` reads and writes, whatever its version:

- It carries `version`, starting at `1`. A reader skips an entry whose version it does not know or that does not parse, rather than failing or removing it, since a newer `hub` on another branch may have written it.
- It records the process `hub` started, the worktree, the package, the script (`dev`, `debug`, `demo`, `preview`, or `dev:ui`), the command, and the start time. The script names both the environment and the mode, so they are not recorded apart.
- The start time, taken once the process has started, tells the recorded process from a later one that reused its ID: a process that started after its entry was written is not the one recorded. An interrupted `hub` that could not remove its entry leaves an ID the system may give to another process.
- `hub stop` adds the optional `stopping: true` before it stops the server, so the `hub` that started it reports it as stopped and exits with 0. It was added within version `1`, since an older reader ignores fields it does not know and reports such a server as failed, as before.

Rejected: recording the root process's command line and comparing it with the process list. On Windows the root `cmd.exe /d /s /c "<script>"` keeps its command line, but `/bin/sh -c` may replace itself with the script's last command, as the `bash` behind macOS's `sh` does, so the recorded process would stop matching while it runs.

Ports are read from the running process tree, from the same listing that finds servers started by hand, not from configuration. Environments set a fixed port without `strictPort`, so Vite moves to the next free port without saying so, several environments ask for the same port, and the same environment started in two worktrees always collides. Until its tree listens, a server has no ports and shows as starting. The tree stops at a `hub` run of anything but a server script, such as a browser check the app runs, since the servers Playwright starts for that check are the check's. A process counts as a child only when it started no earlier than the process holding its listed parent's ID, since Windows never re-parents a process whose parent exited and that ID can belong to a later process.

- Rejected: writing the ports into the entry once the server listens, which makes `hub` watch the server and is still wrong if the server moves later.
- Rejected: reading the port from configuration, which is wrong whenever it collides.
- Rejected: parsing the address the server prints, which differs between Vite, Astro, and wrangler and changes with their versions.
- Rejected: having `hub` choose a free port and pass it down, which every script between `hub` and the server, such as `pnpm --filter … dev`, would have to forward.

A server started from a terminal keeps running when the app stops, and the registry finds it again on the next start. A server the app started is its child, so its output reaches the app, and the app stops it with every process it started when the app stops, as a terminal's server stops with that terminal.

The app lists and stops servers through the `hub` of the checkout it runs from, whose output always matches the app's parser, and leaves its own server out of the list so it never offers to stop itself. It starts them through the worktree's own `hub`, which knows that branch's scripts, offers each environment that `hub` reports, and refuses one already running in that worktree. A branch whose `hub` predates server records still starts the server; it shows as found once it listens, without the link to its output.

## Running and stopping processes

Commands run as child processes of the app, in the chosen worktree, and their output reaches the page through server-sent events, which carry a one-way stream over plain HTTP and reconnect on their own.

**One events stream per browser.** Browsers allow six connections to a host across every tab, and a stream per tab or per followed output used them up with a few tabs open, after which every request hung without a word. So the page holds one stream, `GET /api/events`, shared across tabs by a shared worker, and changes what it follows with `POST /api/events/follow`, naming the stream and every output it follows. The stream names itself with an ID only it is sent, then sends the whole state, then what changed, and each output newly followed comes with every line kept. A tab says it leaves as it is hidden, since a closed tab cannot say so reliably; a tab that crashes keeps what it follows while the worker runs, since posting to a port whose tab is gone does not fail. A browser without shared workers gives each tab its own stream. A stream whose reader leaves more than 4 MiB unread, not counting the whole state and the kept lines sent on opening or following, is ended; `EventSource` reconnects and gets everything again.

- Rejected: one tab only, which the maintainer would have to remember and the browser does not enforce.
- Rejected: naming the outputs followed in the stream's address, as `?follow=`, which reopens the stream and resends the whole state on every follow.

**Stopping stops the whole process tree.** Stopping only the shell that started a run or server leaves its children running and holding the port, which is how leftovers happen. The app reuses `hub`'s code rather than writing its own: a server through `hub stop`, which stops exactly the processes its listing counted, and refuses any process its list does not show; a run through `stopProcessTree`, which the private `@codenhub/tools` exports as `@codenhub/tools/process`. A run is stopped by the process ID the app started it with, never one a request names.

- Rejected: stopping a run through `hub stop`, whose refusal of every process that is not a listed server is what makes it safe to expose.
- Rejected: a copy of the tree-stopping code in the app, a second copy of the platform-specific part to keep in step.

**The app stops what it started before it exits.** On Ctrl+C, a stop signal, its terminal closing, or on Windows Ctrl+Break, it stops every run and server it started with `stopProcessTreeAndWait`, which waits for each tree to end and kills what ignored the request, since a kill left on a timer would never be sent once the app exits. It refuses to start anything meanwhile. Ending the app by force cannot be noticed and leaves them running: a server left so is found by the next listing, and a run must be ended by hand. A server whose stop fails shows as running again, with Stop offered.

**Checks.** A check runs as `hub <command> <selection> --events`. A `hub` that predates `--events` would hand the flag to the tool it runs, so the app looks for it in that worktree's `hub --help` first and otherwise runs the command plainly, with its output as lines. The app runs `format`, `lint`, `build`, `typecheck`, `test`, `test:browser`, `check`, and `verify`, for any selection of the worktree's packages checked against its `hub info`, or the whole worktree; during `verify`, `server/runs.ts` also tracks the repository-wide `format`, `lint` and `check` steps from `verify › <step>` logs and the summary table.

- Never `--fix`: a fix rewrites files in a worktree an agent may be working in, so it is not one click away.
- One check per worktree. Two would build the same packages and fail each other; `hub`'s build lock would make the second wait, but silently, so the app refuses it instead. Runs in different worktrees go on at once, except their tests, type checking, and compliance checks, and separately their browser suites, which `hub` runs one run at a time on the machine, the second saying in its output what it waits for ([tooling](../../../../docs/tooling.md#worker-budget)).
- A run or server whose process cannot start, such as in a worktree removed meanwhile, ends once, with the reason as its output.

**Runs live in memory.** The app keeps the last 5,000 lines of each run and the last 20 runs, dropping only ended runs, oldest first. Output travels as its own events, only to a page that follows it, so the state stays small. Each start of the app gives its runs and servers IDs with a prefix of its own, such as `3fa9c1-4`, so a page left open across a restart never shows a new run that took the same number. A server's output is kept until the same environment starts again in that worktree, or its worktree is removed and it has exited. A server stopped from the app shows as stopped whatever its exit code; one that ended by itself with any code but 0, or none, shows as failed.

**Release readiness** runs as `hub release <package> --skip-verify --json`, as a run, one at a time in a worktree, because it builds the package. `--skip-verify` keeps a full verification from starting each time the view is checked; `verify` is its own check. The report is its standard output, and anything else `hub` prints is the run's output. The state carries each package's last report without the size records, which `GET /api/packages/release?worktree=&package=` serves. It never publishes: the steps it shows end at the command the maintainer runs in a terminal.

- Rejected: reading readiness whenever the page opens. It builds the package, which competes with a check in the same worktree and rewrites the `dist` a running dev server may be watching.
- Rejected: writing every server's output to a log file beside its registry entry, which writes without a bound on every server for a view that is rarely opened.

## Opening a worktree in the editor

`CODENHUB_EDITOR`, read when the app starts, names the editor: `code` for VS Code, the default, or `zed`. The app starts the editor apart from itself, so it stays open when the app stops, and keeps nothing of its output. On Windows, VS Code's `code` is a `.cmd` script, which Node starts only through a shell, so the app starts `Code.exe` from the folder above the one holding `code.cmd` on the `PATH`.

- Rejected: a shell for this one call, which would make a worktree's path part of a command line; the app never starts a program through one.
- Rejected: any editor `EDITOR` names, usually a terminal editor, which has no terminal when the app starts it.
- Rejected: the first editor found on the `PATH`, which picks by an order the maintainer cannot see.

## Changes on disk

The app watches each worktree's folder and the shared git folder, and reads a worktree's git state a quarter of a second after its files change, so a burst of writes is read once.

- `node_modules`, build output such as `dist`, and git's objects and logs are passed to Node's watch as `ignore`, since nothing shown depends on them and on Linux a recursive watch adds one watcher per folder. A worktree nested in another's folder, such as one under `.claude/worktrees`, is left out of the outer watch the same way.
- A change in the shared folder reads only the worktrees it concerns: its HEAD or index, the worktrees on a branch whose ref moved, or every worktree for `origin/main`, `main`, tags and `packed-refs`. Other remote branches, `FETCH_HEAD` (rewritten by every fetch), config, hooks, the stash and rebase state read nothing.
- Git is read for at most three worktrees at a time, and a refresh from the page joins the watcher's queue, so an older read never overwrites a newer one.
- A change to the servers registry lists servers again; the port scan runs every 15 seconds.

`hub info` runs again only when a worktree's HEAD, its `git status`, the time and size of a file the status lists, the repository's tags, or the time and size of `node_modules/.modules.yaml` changed: a new tag moves every package's release position, and `pnpm install` writes that file last. The status alone misses a second edit to an already modified file. A new tag queues every worktree, after those whose own files changed. A read that failed, or found dependencies missing, runs again with the next git read, at most a minute later. Status is read without git's optional locks, so reading never rewrites the index it watches, and with `--porcelain=v1 -z --untracked-files=all`, so each file in a new folder is listed and no path comes back quoted. Changed packages are read again also when `origin/main` or `main` moves, without `hub info`, so a merged branch stops showing its packages as changed.

Worktrees are listed every five seconds and every worktree is read once a minute, for a change a watcher missed. A worktree whose watcher cannot start or fails, as on Linux, is read every five seconds, as is every worktree when the shared folder cannot be watched; the terminal says which. On Windows, Node reports no error for a deleted watched folder and instead repeats its absolute path as fast as it can, so an absolute path, or a folder that is gone, ends the watcher; the next listing that still has it watches it again.

- Rejected: polling git alone, which misses the second edit, shows a change seconds late, and runs git per worktree on every poll.
- Rejected: a watching library such as chokidar, a dependency for what Node's recursive watch does on Windows and macOS, and on Linux at the cost the fallback covers.

## What needs attention

The Overview's list is read from the whole state: a package changed since its last release without a version raised, and a translation behind its English, from each worktree's `hub info`; a check whose last run failed; and a server running from a folder that is no longer a worktree.

- A failed check stays until a later run of the same command in that worktree passes over at least its packages. The app keeps these apart from its last 20 runs, so other runs never push one out, and forgets them with their worktree. A whole-worktree pass clears every selection; a failed whole-worktree run clears only on a whole-worktree pass.
- Release runs are left out, since their page shows why they failed, and stopped runs, which did not fail.
- A server with no worktree is left out, since it may be a program started for something else.
- Each item names the package, run or process it is about, so the page can link to it or act on it.
- Size grown past the last release is not listed: only a readiness run reads the size at the last release.

## Information that is slow to fetch

What npm serves is read through `hub info --json --registry` in the checkout the app runs from, since npm's answer is the same from every worktree: on start, every ten minutes, and on request, shown with its age. A package npm did not answer for keeps the version it last had, and the page says which.

The state goes to the page on every change, so it carries only each entrypoint's size totals and a count of commits since release; the server keeps the whole size record and the commit list for `GET /api/packages/size?worktree=&package=` and `GET /api/packages/commits?worktree=&package=`. The state goes out at most once every 150 milliseconds, as what changed: each changed part, and of the worktrees the order and each one that changed, so an idle minute sends kilobytes rather than megabytes. A scheduled read sends the state only when what it found changed, and shows that it is reading only when the page asked for it. Rejected: leaving the size record out, which sends the maintainer back to `size.json` for a fact the app already read.

Open issues and pull requests are read with `gh issue list` and `gh pr list` with `--json`, in the main checkout, every few minutes and on request. An issue belongs to a package through its `pkg:` label, or else the package named before the colon in its title; a pull request to the packages its `pkg:` labels and title scope name, and to the worktree whose branch it came from. Without `gh` or its sign-in, the app says so and shows everything else. Rejected: calling the GitHub API directly, which needs a token stored by the app, when `gh` already keeps one.

## Keeping it to the maintainer

Any web page open in a browser can send requests to `localhost`, so listening locally is not enough. The app:

- listens on `127.0.0.1` only, never on all interfaces;
- rejects a request whose `Host` header is not `127.0.0.1:4300` or `localhost:4300`, which defeats DNS rebinding, and answers an address it cannot decode with 400;
- rejects a state-changing request whose `Origin` header is not its own, and a request to change what an events stream follows, which starts or stops nothing and so takes no token, likewise;
- requires a token generated at startup, given in the address it prints, on every request that starts or stops something. The page takes the token out of the address and keeps it in the browser's storage, so a reload still works; a new start makes a new token, and the page asks to be opened from the new address;
- runs only `hub` commands from a fixed list, with targets `hub` resolves, never a command string from a request, and only read commands of `git` and `gh`;
- stops only processes it lists as servers or runs, and opens only worktrees it lists in the editor;
- serves its page with a Content Security Policy that runs scripts only from its own files and from the inline scripts its built page carries, each allowed by its hash. The theme's pre-paint script is inline because it must run before the first paint; a script injected later matches no hash and does not run.

The endpoints that start or stop something take the token and a JSON body naming what to act on, never a command: `POST /api/servers` with a worktree, package, and script; `POST /api/servers/stop` with a process ID the server list shows; `POST /api/runs` with a worktree, a command from the fixed list or `release` for one public package, and package names; `POST /api/runs/stop` with a run ID; `POST /api/open` with a worktree path. `shared/requests.ts` reads each body, typed in `shared/types.ts`, for the app and the fake app alike, so the page cannot send a body the app would refuse and both refuse the same ones.

## Stack

The server is plain Node, with `node:http` and `node:child_process`: a handful of endpoints and an event stream do not need a framework.

The page is TypeScript built with Vite, as the package dev environments are, with `@codenhub/styles` and `@codenhub/theme`. It does not use `@codenhub/store`, async persistence without change notifications, while the page's state is replaced whole by each event; nor `hadar` or `@codenhub/components`, since the app has too few views to need a router and neither has been maintained recently enough to depend on.

Rejected: Astro with a server adapter. Astro suits content sites such as `apps/docs`; this app is almost entirely live state and streamed output.

The page is a view over plumbing that knows nothing of the DOM: state comes in, the view renders it, and actions go out. The plumbing (`client/api.ts`, `streams.ts`, `shared-connection.ts`, `records.ts`, `model.ts`, `describe.ts`, `route.ts`) takes `fetch`, `EventSource`, storage, and the address as arguments, so its tests run in Node; `client/main.ts` is the view, and keeps icons, markup, and scroll pinning. `shared/patch.ts` takes and applies state changes for the app, the fake app, and the page. Each state of a server and of a run is named once, in a table in `client/describe.ts` that the scenario coverage test reads.

The view is replaced on each state event, which arrives every second or two while many worktrees change, so it keeps live updates from interrupting the maintainer: it preserves scroll position, restores focus by `data-focus-key` (or href and index for unkeyed links), defers redraws while a text selection is held inside `main`, keeps in-flight actions and copy confirmations across redraws, and applies only appended and dropped lines to the open output, so a selection survives streaming and a scrolled-up view stays anchored at the 5,000-line cap. Tabs are addressed as `#/packages/<name>/<tab>`, so a reload or a link keeps them. The sidebar logo comes from `codenhub.assets` in the manifest, placed in `client/public/assets/` at build time and ignored by git.

## Working on the page

`pnpm dev:ui`, which runs `hub dev:ui apps/dev`, serves the page from Vite's dev server, with hot reload, over fake data instead of the app's server. `hub` runs `dev:ui` as it runs `dev`: it first builds what the page imports, `icons`, `styles`, `theme`, and `frisket`, but not the app itself, then keeps the server attached to the terminal without a time limit, and records it for `hub servers`. The page is served in about 11 seconds, almost all of it those builds, or about a second with `--no-build`. `vite.ui.config.ts` adds the plugin in `fake/plugin.ts` to `vite.config.ts`, so a build never loads it, and the plugin applies only to the dev server.

The plugin answers every endpoint the page uses from a scenario in `fake/scenarios.ts`, built with the server's test fixtures and typed against `shared/types.ts`, so a change to the state's shape breaks the scenarios at type checking. What needs attention is read from the scenario with the server's own `findAttention`. Starting and stopping runs and servers changes the plugin's copy, with the refusals the app gives, in the app's order and words: a run's output arrives over a few seconds, a server listens after a second or two, and a stopped server or run shows as stopping, then ends a moment later, as the app sets its end only when its process exits. It checks neither the token nor the origin, since it acts on nothing real; the page still needs a token in its address to enable its buttons, and any value does.

The address chooses the scenario, as `?scenario=<name>`, and the terminal lists them; an unknown name answers with the list. The scenario holds until another is chosen, so a reload after an edit keeps what was started. Choosing another ends every open events stream, as a restart of the app does, so each tab follows its outputs again from the new scenario. `&pace=live` moves the fake at the app's pace until `&pace=instant` is chosen: it sends what changed every 1.5 seconds and answers each action and refresh after a second, so a view shows what it does between updates and while a request is in flight. The scenarios are:

- `calm`: everything read, nothing needs attention, with pull requests in each review state, a package never released, one with its description, demo, and catalog listing, one left out of catalogs, a site with a `preview` environment, and a branch that raises the version of styles and grows it.
- `attention`: a package to release, a stale translation, a fact `hub` could not read, a failed check, a server left in a removed worktree, failed reads of packages and of servers, and a package missing a documentation file.
- `github-signed-out`: `gh` missing or signed out.
- `npm-stale`: npm unreachable, with versions read three hours ago.
- `old-hub`: a worktree whose `hub` predates `hub info`, and servers that cannot be listed.
- `reading`: the first seconds after the app starts, nothing read yet.
- `running`: a check streaming output and a stopped one in the main checkout; in a branch, a release readiness check under way, which has no steps, a failed check, one that ended without an exit code, one over several packages whose steps warned, were skipped, and timed out, and one from a `hub` without step events; and one stopping in another branch.
- `servers`: servers starting, running, stopping while still listening, stopped, failed, ended, ended by a signal without an exit code, started from a terminal, found without `hub`, and from no worktree.
- `release-blocked`: a release readiness check with blocked preconditions.
- `release-ready`: release readiness at every other stage, ready to tag, released, and release tags unreadable, a check that failed before it reported, and GitHub read with nothing open.
- `many`: twenty worktrees, for density, one detached and one not compared with `main`.

`fake/scenarios.test.ts` fails when no scenario shows one of the states the page must handle: each kind of attention item, release stage and check state, server, run, and step state, and the cases above. It takes the server and run states from the tables in `client/describe.ts`, so a state added there needs a scenario that shows it.
