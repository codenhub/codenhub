---
status: APPROVED
last_updated: 2026-12-10
scope: How apps/dev implements docs/specs/dev-app.md, and what it needs from hub.
---

# Architecture

`docs/specs/dev-app.md` says what the development app is for, what it shows, and what it does. This document records how `apps/dev` does it: where its information comes from, how it runs and stops processes, how it keeps the maintainer the only one able to use it, and what it is built with.

## One instance for the machine

One instance serves every worktree. It lists them with `git worktree list --porcelain`, which reports worktrees wherever they live, including those created outside the main checkout's folder.

It listens on `127.0.0.1:4300`, a port nothing else in the workspace uses: Astro defaults to 4321, wrangler to 8787, and the package dev environments use the 5180s and 5190s. A second instance that finds the port held by a healthy instance prints that instance's address and exits, rather than choosing another port, so there is never more than one to look at.

Rejected: one instance per worktree. Instances would compete for ports, each would see only its own worktree's servers, and the app exists to be the one place to look.

## Information comes from hub

Every fact about a package comes from running `hub` in the worktree it describes, as a child process, and reading its machine-readable output. Facts `hub` does not own, such as a worktree's branch and how far it is from `main`, come from `git`.

Each worktree runs its own `hub` because each branch can carry a different version of it, with different rules. A branch that changes how readiness or size is judged must be shown by that judgment, or the app reports something the branch's own checks would contradict.

Rejected: importing `@codenhub/tools` into the app. That would run the app's own copy of the rules against every worktree. Rejected: computing facts in the app. Every rule would exist twice, and the copy in the app would drift without any check noticing. Rejected: parsing `hub`'s human-readable output. Its wording is free to change, and every rewording would break the app.

Since worktrees run different versions of `hub`, the app must expect one that lacks a command or a field it knows. It shows that information as unavailable on that branch rather than failing. The app checks every output it reads, from `hub info`, `hub servers`, `hub release`, and a run's events, against the shape it uses, and treats one that does not match as unavailable, with the reason, rather than trusting it: a branch whose `hub` changed a field without raising its schema version must not take the app, and every server and run it started, down with it. One malformed package makes that worktree's whole list unavailable rather than leaving it out, since a partial list would hide that the branch's `hub` is out of step. An event whose kind the app knows but whose fields it cannot read shows as a line of output.

Which packages a branch changes is the exception. The app lists the files the branch changed since it left `main`, with `git diff --name-only --no-renames -z` against the merge base, adds its uncommitted files, and assigns each file to the package whose folder holds it, using the folders the main checkout's `hub` reports. A file moved counts at both its paths, committed or staged, since moving it out of a package's folder changes that package too. Files are assigned again only when a worktree's changed files, its packages, or the main checkout's packages are read again, since a branch can carry thousands of changed files and the state is built on every change. It is a fact about files, not a rule about packages, so it holds on every branch whatever its `hub` can do.

Rejected: asking each branch's `hub` which packages it changes. A branch older than that command could never say, and those are often the branches most worth knowing about.

## What hub gains

The app makes `hub` a program that other programs, not only people, drive. That is useful well beyond this app: agents, CI, and scripts read the same output. So `hub` gains a machine interface designed as a whole rather than one `--json` flag at a time. Each addition below is documented in `docs/tooling.md` when it lands; until then this list is the intent.

- **Machine-readable output on every command.** One shape across commands: a schema version, the command, the resolved selection, a result per package, and the overall outcome. A consumer can then handle any command the same way, and tell from the version which fields to expect.
- **Streamed events for long runs.** A run of `build`, `test`, or `verify` reports, one JSON object per line, when each package starts, the output it writes, and how it ends. A consumer can then show per-package progress and output live, instead of waiting for the run to finish.
- **One command for what a package is.** The facts a package carries: whether it is public, its version, what npm serves, its documentation and how complete it is, its translations and whether they have drifted, its size against its last release, its environments and their ports, and its release position. Today these are spread across `list`, `status:npm`, `release`, and `check`, or only implied by files. Gathering them in `hub` keeps each judgment in the one place that already owns the rule behind it.
- **Release readiness without verification.** `hub release` runs `verify` before its preconditions. Showing whether a package is ready to release must not start a full verification each time the view opens, so `hub` reports the preconditions alone and leaves `verify` to an explicit run.
- **Servers as a hub concern.** Starting a package's or a site's server through `hub`, listing what runs, and stopping it. The registry described in [Servers](#servers) then lives in `hub`, so a server started from a terminal through `hub` is known to the app too, and an agent can list and stop servers without the app open.

## Servers

A server started through `hub` is recorded under the repository's shared Git directory, the path `git rev-parse --git-common-dir` prints, at `codenhub/servers/<pid>.json`, with its worktree, package, environment, command, and start time. Every worktree shares that directory, so a server started from one worktree is visible from all of them, and nothing is written into a working tree. One file per server means two writers never edit the same file. An entry whose process has exited is removed the next time it is read, and so is one whose process ID now belongs to a process that started after the entry was written: an interrupted `hub` that could not remove its entry leaves an ID the system may give to another process.

A server started without `hub`, such as `astro dev` run by hand, has no entry. The app finds those by listing the processes listening on local ports: `netstat -ano` with the process's command line on Windows, `lsof -iTCP -sTCP:LISTEN -P -n` on macOS, and `ss -ltnp` on Linux. A process belongs to a worktree when the worktree's path appears in its command line, and is shown as unattributed otherwise. Only Node processes are listed, so a database or another application listening locally is never offered for stopping. An unattributed one is listed but not stopped: `hub stop` refuses a found server with no worktree, since it may be another project's server or a program the maintainer runs for something else, and stopping it would reach outside the repository.

Rejected: the registry alone, which misses servers started by hand, the leftovers the list exists to find. Rejected: the port scan alone, which cannot always tell which worktree a process belongs to and costs a process listing on every refresh.

An entry is a persisted format that every worktree's `hub` reads and writes, whatever its version, so it carries a `version` field, starting at `1`. A reader skips an entry whose version it does not know or that does not parse, rather than failing or removing it, since a newer `hub` on another branch may have written it. An entry records the process `hub` started, the worktree, the package, the script it runs (`dev`, `debug`, `demo`, `preview`, or `dev:ui`, which serves this app's page over fake data), the command, and the start time. The script names both the environment and the mode, so they are not recorded apart. The start time, taken once the process has started, is also what tells the recorded process from a later one that reused its ID: the process list reports when each process started, and a process that started after its entry was written is not the one recorded. Every entry written since the registry began carries the start time, so the check needs no new field and applies to entries any branch's `hub` wrote. `hub stop` adds `stopping: true` to an entry before it stops the server, so the `hub` that started it, which sees its server exit as a failure would, by an exit code or a signal, reports it as stopped and exits with 0 instead. The field is optional and was added within version `1`, since a reader that predates it reads the fields it knows and ignores the rest: an older `hub` reports a server stopped this way as failed, as it did before.

Rejected: recording the root process's command line and comparing it with the one the process list reports. On Windows the root is `cmd.exe /d /s /c "<script>"`, which keeps its command line, but `/bin/sh -c` may replace itself with the script's last command, as the `bash` behind macOS's `sh` does, so the recorded process would stop matching while it runs.

The ports are read from the running process, not from configuration. Environments set a fixed port without `strictPort`, so Vite moves to the next free port without saying so, and several environments share a port today: `icons/dev`, `styles/demo`, and `theme/dev` all ask for 5185. The same environment started in two worktrees always collides. Listing servers reads which ports each recorded server's process tree listens on, from the same listing that finds servers started by hand, so a server that moved to another port is shown where it is. Until its tree listens, a server has no ports, and the app shows it as starting. A process counts as a child only when it started no earlier than the process holding its listed parent's ID: Windows never re-parents a process whose parent exited, so that ID can belong to a later process, such as a server's shell, and the older process's ports would otherwise be taken for the server's.

Rejected: writing the ports into the entry once the server listens. `hub` would have to watch the server after starting it, and the entry would still be wrong if the server moved later; reading them on each listing costs nothing the listing does not already read.

Rejected: reading the port from configuration, which is wrong whenever it collides. Rejected: parsing the address the server prints, which differs between Vite, Astro, and wrangler and changes with their versions. Rejected: having `hub` choose a free port and pass it down, which every script between `hub` and the server, such as `pnpm build && pnpm --filter … dev`, would have to forward.

`hub` gains:

- **Starting is unchanged.** `hub dev`, `hub debug`, `hub preview`, and the demo environment write an entry when the server starts and remove it when it exits. A server started from a terminal keeps running when the app stops, since the registry finds it again on the next start. A server the app started is its child, so its output reaches the app, and it stops with the app, as a server started from a terminal stops with that terminal.
- **`hub servers --json`** lists the registry merged with the port scan, each server marked as registered or found, with its worktree when one can be told.
- **`hub stop <pid>`** stops the process tree of a server that list shows, as that listing read the tree, and nothing else; a found server with no worktree is shown but refused.

The app lists and stops servers through the `hub` of the checkout it runs from, whose output always matches the app's parser, and leaves its own server out of the list so it never offers to stop itself. It starts them through the worktree's own `hub`, which knows that branch's scripts. A package's page offers to start each environment that worktree's `hub` reports for it, and refuses one that already runs in that worktree. A branch whose `hub` predates server records still starts the server; it shows as found once it listens, without the link to its output.

## Running and stopping processes

Commands run as child processes of the app, in the chosen worktree. Their output reaches the page through server-sent events, which carry a one-way stream over plain HTTP and reconnect on their own.

Stopping a run or a server stops its whole process tree: `taskkill /t /f` on Windows, and elsewhere a signal to the process and to each process descended from it, found through `ps` before the first is sent. Stopping only the shell that started it leaves its children running and holding the port, which is how leftovers happen. `hub` already stops a timed-out package run this way, in `packages/tools/src/process/execute.ts`, and the app reuses that code rather than writing its own: a server through `hub stop`, which refuses any process its list does not show and stops, each by its process ID, the processes that listing counted in the server's tree, since asking `taskkill /t` to walk the tree again could follow a parent ID a later, unrelated process took, and a run through `stopProcessTree`, which the private `@codenhub/tools` package exports as `@codenhub/tools/process` for this. A run is the app's own child, so it is stopped by the process ID the app started it with, never one a request names.

Rejected: stopping a run through `hub stop`. Its refusal of every process that is not a listed server is what makes it safe to expose, and widening it for runs would loosen that for every caller. Rejected: a copy of the tree-stopping code in the app, which would be a second copy of the platform-specific part to keep in step.

A check runs as `hub <command> <selection> --events`, which prints [one JSON object per line](../../../../docs/tooling.md#events): a package starting, a chunk of its output with the stream it came from, and a package ending with its outcome and duration, then an end line with the run's outcome. Each line carries the schema version of its shape. A `hub` that predates `--events` would hand the flag to the tool it runs, so the app looks for `--events` in that worktree's `hub --help` first; without it, the command runs plainly and its output shows as lines, without each package's progress.

The app runs `format`, `lint`, `build`, `typecheck`, `test`, `test:browser`, `check`, and `verify`, for one package from its page or for the whole worktree from the Checks view. The app takes any selection of the worktree's packages, each checked against what that worktree's `hub info` reports and passed together to one `hub <command>`; none means the whole worktree. A package's page lists every check that covered it, alone or in a selection. None of them with `--fix`: a fix rewrites files in a worktree an agent may be working in, so it is not one click away. A worktree runs one check at a time, and a second is refused until the first ends, since two would build the same packages at once and fail each other in ways that are hard to read. Runs in different worktrees go on at once. A run is a child of the app, as a server it starts is, so it stops with the app. A run or a server whose process cannot start, such as in a worktree removed meanwhile, ends once, with the reason as its output.

The app keeps a list of its runs: worktree, command, packages, state, start time, and each package's script with its state and duration, builds included. The list is part of the state the page receives. A run's output travels as its own events, keyed by run, at `GET /api/runs/output?id=`, so the state stays small. Output a package prints is marked with the package's name, unless the run is for that package alone. The app keeps the last 5,000 lines of each run, so a page opened mid-run shows what came before, and the last 20 runs. Only runs that have ended are dropped to keep that number, oldest first, so a run still going is never lost, and the list grows past 20 while more are running. Runs live in memory and are lost when the app stops. The output of a server the app started is kept the same way, at `GET /api/servers/output?id=`, until the same environment starts again in that worktree, or until its worktree is removed and it has exited, when the server leaves the list too. A server stopped from the app shows as stopped, not failed, whatever its exit code; one that ended by itself with any code but 0, or with none, since it could not start or a signal ended it, shows as failed. A server started elsewhere shows no output, since its output went to whatever started it.

A public package's page also offers its release readiness, which runs as `hub release <package> --skip-verify --json` in the worktree the page shows. It runs as a run does, one at a time in a worktree, because it builds the package, and it can be stopped the same way. Its standard output is the report, which the app reads when the run ends; what `hub` prints besides, such as a warning that release tags could not be fetched, is the run's output. The state carries the last report of each package checked: every precondition, the next step with its commands, and each entrypoint's totals now and at the last release tag. The server keeps the whole report, both size records included, at `GET /api/packages/release?worktree=&package=`, as it does for `hub info`'s size records. A report the run could not produce, such as from a `hub` that predates `release --json`, is shown with why. A stopped run leaves the last report in place. It never runs `verify`, which is its own check, and never publishes: the steps it shows end at the command the maintainer runs in a terminal.

Rejected: reading readiness whenever the page opens. It builds the package, which competes with a check running in the same worktree and rewrites the `dist` a running dev server may be watching.

Rejected: writing every server's output to a log file beside its registry entry. That would show output for servers started from a terminal or by an agent, but it writes without a bound on every server for a view that is rarely opened. It can be added when a case needs it.

## Opening a worktree in the editor

The Overview offers to open the worktree it shows in the editor. `CODENHUB_EDITOR`, read when the app starts, names the editor: `code` for VS Code, the default, or `zed` for Zed. The app starts the editor apart from itself, so the editor stays open when the app stops, and keeps nothing of its output. The editor decides whether the folder opens in a new window or in the one already showing it.

On Windows, VS Code's `code` command is a `.cmd` script, which Node starts only through a shell, so the app starts VS Code's own `Code.exe`, in the folder above the one holding `code.cmd` on the `PATH`; Zed's command is already a program. Elsewhere, the command starts as it is.

Rejected: a shell for this one call, which would make a worktree's path part of a command line, and the app never starts a program through one. Rejected: any editor `EDITOR` names, since that is usually a terminal editor, which has no terminal to run in when the app starts it. Rejected: the first editor found on the `PATH`, which picks for the maintainer by an order they cannot see when more than one is installed.

The endpoints that start or stop something take the token and a JSON body naming what to act on, never a command: `POST /api/servers` with a worktree, package, and script; `POST /api/servers/stop` with a process ID the server list shows; `POST /api/runs` with a worktree, a command from the fixed list or `release` for one public package, and package names; `POST /api/runs/stop` with a run ID; `POST /api/open` with a worktree path. Each body's type is in `shared/types.ts`, and `shared/requests.ts` reads it, for the app and the fake app alike, so the page cannot send a body the app would refuse as malformed and both refuse the same ones.

## Changes on disk

The app watches each worktree's folder and the git folder the worktrees share, and reads a worktree's git state a quarter of a second after its files change, so a burst of writes is read once. Changes under `node_modules`, build output such as `dist`, and git's objects and logs are left out, since nothing the app shows depends on them, and those folders are passed to Node's watch as `ignore`, so they are never watched: on Linux, a recursive watch adds one watcher per folder, and would otherwise walk every folder of `node_modules`. A worktree nested in another's folder, such as an agent's under `.claude/worktrees` in the main checkout, is left out of the outer one's watch the same way, since its own watcher reads it, and reading the outer one too would run git there for nothing. A change in the shared folder reads the worktree it belongs to: its own HEAD or index, the worktrees on a branch when `refs/heads/<branch>` changes, or every worktree for a ref they are all compared with, such as `origin/main` or `main`, and for tags and `packed-refs`. Other remote branches change nothing the app shows, so they read nothing, and neither does anything else there, such as `FETCH_HEAD`, which every fetch rewrites whether or not a ref moved, the config, hooks, the stash, or what a rebase keeps while it runs. Git is read for at most three worktrees at a time, so a full read does not start dozens of git processes at once. A refresh asked for from the page joins the same queue as the watcher's, so a slower, older read never overwrites a newer one. A change to `hub`'s registry of servers lists servers again, so a server started from a terminal through `hub` appears, and one that stops disappears, as soon as the listing ends. A server started without `hub` is found by the port scan, every 15 seconds.

`hub info` runs again only when a worktree's HEAD, its `git status`, the time and size of a file the status lists, the repository's tags, or the time and size of `node_modules/.modules.yaml` changed, since a new release tag moves every package's release position, and `pnpm install` writes that file last while changing nothing git or the watcher sees. A new tag queues every worktree, one `hub info` after another, so a worktree whose own files changed is read before those queued only for the tag, rather than minutes later. A read that failed, or found the dependencies not installed, runs again the next time the worktree's git state is read, at most a minute later, so a worktree read mid-install does not keep saying so. The status alone misses a second edit to a file that already has changes, such as raising a version again in a `package.json` that is already modified. The app reads status without git's optional locks, so reading never rewrites the index it watches, and with `--porcelain=v1 -z --untracked-files=all`, so each file in a new folder is listed on its own, and an edit inside that folder is seen, and no path comes back quoted. Which files a branch changed, and so which packages it touches, is read again on the same moves and also when `origin/main` or `main` moves, without running `hub info` again: a branch merged and fetched would otherwise keep showing its packages as changed though it no longer differs from main.

The app still lists worktrees every five seconds, which finds new and removed ones and keeps GitHub, npm, and servers on their own schedules, and reads every worktree once a minute, for a change a watcher missed. A worktree whose watcher cannot start or fails, as can happen on Linux, where a recursive watch takes one watcher per folder, is read every five seconds, as is every worktree when the shared folder cannot be watched; the terminal says which. A watched folder that is deleted ends its watcher: on Windows, Node never reports an error for it, and instead repeats the folder's own absolute path as fast as it can, so the app takes an absolute path, or a folder that is gone, as the end. A worktree's folder is watched again on the next listing that still has it, such as one removed and added again at the same path.

Rejected: polling git every few seconds alone, which misses the second edit, shows a change seconds late, and runs a few git processes per worktree on every poll whether anything changed or not. Rejected: a watching library such as chokidar, a dependency for what Node's own recursive watch does on Windows and macOS, and does on Linux at the cost the fallback covers.

## What needs attention

The Overview's list of what needs attention is read from the whole state. It names a package changed since its last release without a version raised, and a translation behind its English, from each worktree's `hub info`; a check whose last run failed, by command and package, in a worktree the app lists, until a later run of the same command in that worktree passes over at least its packages, which the app keeps apart from its last 20 runs so other runs never push it out, and forgets with its worktree; and a server running from a folder that is no longer a worktree. A run of the whole worktree covers every selection, so its pass clears them all, while a failed run of the whole worktree clears only when the whole worktree passes, since a selection leaves the rest unchecked. A release run is left out, since its page already shows why it failed, and so is a stopped run, which did not fail. A server with no worktree is left out too, since it may be a program the maintainer started for something else. Size grown past the last release is not listed yet: the size at the last release is read only by a readiness run.

## Information that is slow to fetch

What npm serves is fetched from the registry, which is slow and limits request rates. The app asks through `hub info --json --registry` in the checkout it runs from, since npm's answer is the same from every worktree: on start, every ten minutes, and on request, and shows it with its age. A package npm did not answer for keeps the version it last had, and the page says which. Everything read from the working tree is read when shown and refreshed when the worktree's files change.

`hub info` reports every fact it reads, and the app keeps all of them. Most of its output is the size record of each package: each export's cost and the bytes per source file. The state goes to the page on every change, for every worktree, so it carries only each entrypoint's totals, and the server keeps the whole record for the package page to ask for at `GET /api/packages/size?worktree=&package=`. The commits a public package has had since its last release, which are most of what remains, are kept the same way, at `GET /api/packages/commits?worktree=&package=`, and the state carries only their count. The state goes out at most once every 150 milliseconds, as the latest state, so a burst of changes, such as a run's packages starting and ending, sends one copy rather than one per change. Rejected: leaving the record out, which would send the maintainer back to `size.json` for a fact the app already read.

Open issues and pull requests are read with the GitHub CLI, `gh issue list` and `gh pr list` with `--json`, in the main checkout, so they use the maintainer's existing sign-in and the app never holds a token. They are read every few minutes and on request, and shown with their age. An issue belongs to a package through its `pkg:` label, or, without one, the package named before the colon in its title, as in `styles: …`. A pull request belongs to the packages its `pkg:` labels name and the scope of its title, as in `fix(icons): …`, and to the worktree whose branch it was opened from. When `gh` is missing or not signed in, the app says so and shows everything else.

Rejected: calling the GitHub API directly. It would need a token stored by the app, which `gh` already keeps for the maintainer.

## Keeping it to the maintainer

Any web page open in a browser can send requests to `localhost`, so listening locally is not enough. The app:

- listens on `127.0.0.1` only, never on all interfaces;
- rejects a request whose `Host` header is not `127.0.0.1:4300` or `localhost:4300`, which defeats DNS rebinding, and answers an address it cannot decode with 400;
- rejects a state-changing request whose `Origin` header is not its own;
- requires a token generated at startup, given in the address it prints, on every request that starts or stops something. The page takes the token out of the address and keeps it in the browser's storage, so a reload still works; a new start makes a new token, and the page asks to be opened from the new address;
- runs only `hub` commands from a fixed list, with targets `hub` resolves, never a command string from a request, and only read commands of `git` and `gh`;
- stops only processes it lists as servers or runs, and opens only worktrees it lists in the editor;
- serves its page with a Content Security Policy that runs scripts only from its own files and from the inline scripts its built page carries, each allowed by its hash. The theme's pre-paint script is inline because it must run before the first paint; a script injected later matches no hash and does not run.

## Stack

The server is plain Node, with `node:http` and `node:child_process`. It serves a handful of endpoints and an event stream, which do not need a framework.

The page is TypeScript built with Vite, as the package dev environments are. It uses the repository's own packages where they fit a real need of the app and are reliable today: `@codenhub/styles` for the interface, `@codenhub/theme` for light and dark themes, and `@codenhub/store` for live state where it fits. It does not use `@codenhub/router` or `@codenhub/components`: the app has too few views to need a router, and neither package has been maintained recently enough to depend on.

Rejected: Astro with a server adapter. Astro suits content sites such as `apps/docs`; this app is almost entirely live state and streamed output.

The page is a view over plumbing that knows nothing of the DOM: state comes in, the view renders it, and actions go out. The plumbing takes `fetch`, `EventSource`, storage, and the address as arguments, so its tests run in Node:

- `client/api.ts` takes the token out of the address, keeping the view in its hash, and keeps it in storage, which may be blocked (`readToken`). It sends what starts or stops something with that token, through one function per action, each taking that action's request type, answering `{ ok: true }` or the app's refusal in its own words with why, from the status code: a token from another start of the app, a request from another page, a refusal of what was asked, or the app out of reach; asks for a refresh, telling a request from another page from a failed read, and fetches a package's whole size record and its commits since the last release.
- `client/streams.ts` follows the state from `/api/events` and says whether the connection is live or reconnecting (`connect`), and follows a run's or a server's output, keeping its last 5,000 lines (`followOutput`). Each batch hands the view every line kept, as a new array, with how many lines at its end are new and how many at its start were dropped, so a view can render it whole or apply only the change, keeping its scroll position and selection. `EventSource` reconnects by itself, so neither retries; the app answers a reconnection with every line it kept, which replace those shown before.
- `client/records.ts` keeps what the page fetched on demand between renders and says when it changed: size records by worktree, package, and bundle hash, so a new build is asked for again, and commit lists by the time the worktree's packages were read.
- `client/model.ts` holds the rules that join and order the state: the worktree an address selects and the work on each of its packages, which packages a branch, pull request, or issue concerns, the order of worktrees, which listed server the app started and which environment it runs, and which runs and release reports belong to a package.
- `client/describe.ts` holds the wording: each value, and each status as plain data, a kind such as `success`, `danger`, or `pending` with its words, for the view to give its color and icon. A pending release is a warning only in the main checkout.
- `client/route.ts` holds the address of each view.
- `client/main.ts` is the view: it holds the latest state and the output being followed, renders, and wires the plumbing to the document. Icons, markup, and scroll pinning stay in it.

The page replaces the whole view on each state event, which arrives every second or two while many worktrees change. That loses what the maintainer is doing: an output log scrolled up to read is rebuilt and stops where it was, focus on a button is dropped, since only a focused link is restored, a text selection is cleared, and a button whose request is still in flight is enabled again. A view that replaces the current one must keep, across updates, its long-lived nodes, such as an output log, the focused control, the selection, and each request's in-flight state, so a live update never interrupts reading, selecting, or acting.

## Working on the page

`pnpm dev:ui`, which runs `hub dev:ui apps/dev`, serves the page from Vite's dev server, with hot reload, over fake data instead of the app's server. `hub` runs `dev:ui` as it runs `dev`: it first builds what the page imports, `icons`, `styles`, `theme`, and `frisket`, but not the app itself, then keeps the server attached to the terminal without a time limit, and records it for `hub servers`. `vite.ui.config.ts` adds the plugin in `fake/plugin.ts` to `vite.config.ts`, so a build never loads it, and the plugin applies only to the dev server.

The plugin answers every endpoint the page uses from a scenario in `fake/scenarios.ts`, built with the server's test fixtures and typed against `shared/types.ts`, so a change to the state's shape breaks the scenarios at type checking. What needs attention is read from the scenario with the server's own `findAttention`. Starting and stopping runs and servers changes the plugin's copy, with the refusals the app gives, a run's output arriving over a few seconds, a server listening after a second or two, and a stopped server marked stopped at once but ending, and leaving the list, a moment later, as the app sets its end only when its process exits. It checks neither the token nor the origin, since it acts on nothing real; the page still needs a token in its address to enable its buttons, and any value does.

The address chooses the scenario, as `?scenario=<name>`, and the terminal lists them; an unknown name answers with the list. The scenario holds until another is chosen, so a reload after an edit keeps what was started:

- `calm`: everything read, nothing needs attention, with pull requests in each review state, a package never released, one with its description, demo, and catalog listing, one left out of catalogs, and a site with a `preview` environment.
- `attention`: a package to release, a stale translation, a fact `hub` could not read, a failed check, a server left in a removed worktree, failed reads of packages and of servers, and a package missing a documentation file.
- `github-signed-out`: `gh` missing or signed out.
- `npm-stale`: npm unreachable, with versions read three hours ago.
- `old-hub`: a worktree whose `hub` predates `hub info`, and servers that cannot be listed.
- `reading`: the first seconds after the app starts, nothing read yet.
- `running`: a check streaming output and a stopped one in the main checkout; in a branch, a failed check, one over several packages whose steps warned, were skipped, and timed out, and one from a `hub` without step events.
- `servers`: servers starting, running, stopped, failed, ended, found without `hub`, and from no worktree.
- `release-blocked`: a release readiness check with blocked preconditions.
- `release-ready`: release readiness at every other stage, ready to tag, released, and release tags unreadable, a check that failed before it reported, and GitHub read with nothing open.
- `many`: twenty worktrees, for density, one detached and one not compared with `main`.

`fake/scenarios.test.ts` fails when no scenario shows one of the states the page must handle: each kind of attention item, release stage and check state, server, run, and step state, and the cases above.

Started through `hub`, the page is served about 11 seconds after the command starts, almost all of it the four builds, which `hub` runs side by side and whose longest, `styles`, takes about 12 seconds alone; with `--no-build`, when they are known to be built, it is served in about 1.1 seconds, with Vite ready in under a second (10.5 to 11.6 seconds over three runs, against 21 and 23 with the builds run one at a time; Windows 11 Home 26300, Node.js 26.13, pnpm 12.16, Vite 8.4.1, December 2026). An edit to the stylesheet shows in under 200 milliseconds without a reload; an edit to the page's TypeScript reloads it, with the new code running in about 200 milliseconds (Windows 11, Vite 8.4, December 2026).

## Order of delivery

Each step is useful without the next:

1. What the app shows, read only, with the `hub` output it needs.
2. The server list, with stopping.
3. Starting servers.
4. Running checks with streamed output.
5. Opening a worktree in the editor.
6. The package facts `hub` reports, listed in [What hub gains](#what-hub-gains).
7. Preparing a release, which reads those facts.
8. Following changes on disk as they happen, described in [Changes on disk](#changes-on-disk).
