---
status: APPROVED
last_updated: 2026-12-10
scope: What the local development app in apps/dev is for, what it shows and does, and how it should feel to use.
---

# Development app

`apps/dev` is a local application that gives the maintainer one place to see and control the repository while they work. It is private, never published, and never deployed, and it runs on Windows, Linux, and macOS. How it is built is recorded with the app, in `apps/dev/docs/internal/`.

## Why it exists

Most changes here are written by agents, each in its own worktree, and the maintainer's work is to review what they produce and decide what ships. That work is mostly not in the editor. It is knowing which branch is doing what, whether a package's checks pass, what a package would release and to whom, whether a demo still looks right, and which servers are still running from a session that ended an hour ago. Today each of those answers lives in a different terminal, browser tab, or folder, and keeping them open is most of the overhead of a working day.

The app collects those answers in one place, and lets the maintainer act on them from there: start the server they want to look at, run the check they want to trust, stop what was left behind. The editor goes back to being where code is read.

## What it shows

The app is a view of the hub, not of a list of worktrees. It opens on the main checkout, and the worktree it shows is chosen from a selector, the way a project is chosen in a hosted console. Choosing another worktree shows the same views as that branch sees them. Everything the app knows across worktrees, such as which branches are changing a package, appears in the views it belongs to rather than in a view of its own.

The app answers four questions, in this order of importance.

**What needs my attention?** This is the question the maintainer opens the app with, and the app should answer it before they look for anything. A check that failed, a server left running in a worktree nobody is using, a package whose source has moved past its last release without a version change, a translation that has fallen behind its English source, a release whose size grew beyond what its last one measured. Each of these is a reason to act, and each is shown with what it means and what can be done about it. When nothing needs attention, the app says so plainly instead of showing a full screen of green.

**What is going on right now?** Every worktree on the machine, what branch it is on and how far that branch has moved from `main`, whether it has uncommitted work, and what is running from it: servers, checks, builds. This is the view that replaces a row of terminals. It covers worktrees wherever they live, including those an agent harness creates outside the main checkout.

**What is being worked on?** Which packages have a change in progress, on which branches, and with which pull requests, and which issues are open against each package. A package with a branch changing it and a pull request open for it reads differently from one nobody is touching, and the open issues say what is known to be wrong or wanted. This is what the maintainer needs to decide what to review next and what a release would carry.

**Where does each package stand?** A package's story is its position between the code in a worktree and the version people have installed: what version npm serves, how much has changed since, whether the change is ready to release, and what the next release would carry. Around that sits what the package ships to the people who use it: whether it is public or internal, its documentation and how complete it is, the languages it is translated into, how large it is, and whether it has a dev environment, a demo, or a page on the documentation site to open. The point is not to list these facts but to let the maintainer judge a package at a glance and find the detail when they need it. The same package can also be compared across worktrees, since the question during review is often "what does this branch change about it?"

The facts the app shows are the ones the repository's own tooling reports, never a separate computation of them. A worktree on another branch can follow different rules, and the answer that matters for that branch is the one its own tooling gives.

Two kinds of information come from elsewhere, because the repository's tooling does not own them. Which packages a branch changes comes from Git, so a branch whose tooling is too old to report its packages still shows what it is working on. Issues and pull requests come from GitHub, read with the maintainer's own sign-in and shown with how old they are. The app only reads them: it never comments, labels, merges, or closes.

## What it does

From the app, the maintainer can:

- Start and stop the servers development uses: a package's dev, debug, and demo environments, and the documentation, demo, and marketing sites, in dev or preview mode, in any worktree.
- See every development server running on the machine, including those started from a terminal or by an agent, and stop the ones left behind.
- Run the repository's checks, such as formatting, linting, type checking, tests, builds, and the full verification, for one package, a selection, or the whole workspace, in any worktree, and follow their output as it is written.
- Prepare a release: see whether a package is ready to publish, what is missing if it is not, and the exact command that publishes it.
- Open a worktree in the editor.

It does not edit code, commit, push, or switch branches. Those belong to the editor, Git, and the agents doing the work.

It does not publish. A published version can never be replaced, and publishing asks for a one-time password, so the publish itself stays in a terminal the maintainer is watching. The app gets a release as far as the last command.

## How it should feel

The app is used all day, next to an editor and a few agents, so it should behave like a good instrument panel rather than a report.

- **Attention first, detail on demand.** The first screen is short and says what matters now. Everything else is one step away, never all at once. A wall of every field for every package is the failure to avoid: it makes the maintainer read everything to find the one thing that changed.
- **Organized by what the maintainer is doing, not by where data comes from.** Reviewing a branch means seeing that branch's packages, servers, and checks together. Preparing a release means seeing one package's readiness, changes, and size together. The structure follows those tasks.
- **Explain, not just report.** A value that needs interpretation carries it: "12 commits since 0.4.0, version not raised" says what a bare `12` does not. A status is said in words as well as color.
- **Live.** Output streams as it is written, a server appears when it starts and disappears when it stops, and a change on disk is reflected without a manual refresh. An update never interrupts the maintainer: an output log keeps its scroll, and focus, a text selection, and a request still in flight survive it. Data that is slow to fetch, such as what npm serves, says how old it is.
- **Safe to leave open.** Starting something is one action; stopping or anything that cannot be undone says what it will affect first. The app never acts on a process or a worktree it was not asked to.
- **Calm and fast.** Light and dark themes, dense enough to show a meaningful amount at once, usable from the keyboard, and quick to open, since it competes with simply opening a terminal.

## Trust

The app can start processes on the maintainer's machine, so it must be usable only by the maintainer. No other device on the network can reach it, no web page open in the browser can drive it, and it runs only the repository's own commands, never one a request makes up. It stops only the development servers it lists, so it can never be used to stop an unrelated program.
