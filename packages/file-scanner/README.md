# @codenhub/file-scanner

Finds, reads, and watches the files of a project that a build reads as text: globs, `.gitignore` rules, binaries, and encodings.

This package is private and repository-local. It is not published: each package that uses it, today `@codenhub/styles` and `frisket`, declares it as a `workspace:*` dependency, and each public one lists it in `codenhub.bundled` and inlines it into its own build, as [A private workspace package](../../docs/specs/packages-lifecycle.md#a-private-workspace-package) describes. A change here reaches consumers only through those packages' releases, so it passes the gate for each of them, `pnpm verify file-scanner frisket styles`, and is named in their changelogs.

Nothing in it is about CSS: which words in a file count, and what is written from them, stays with each caller. Its name says what it does rather than who uses it, so that it can serve another tool, or be published, without a rename, as [CSS build](../../docs/specs/css-build.md#versioning) records.

It holds:

- **Entries the caller names.** `findFiles` and `readFiles` resolve each entry as a literal path first and a glob second, and read each file one at a time, as UTF-16 after a UTF-16 byte order mark and as UTF-8 otherwise. Two strict modes, `failOnUnmatched` and `failOnUnreadable`, are off unless the caller turns them on: a command that reads only the files it is told fails rather than write a stylesheet without some of their classes.
- **A project's files, found by walking it.** `walkProject` lists every file under a root but what `.gitignore` excludes, `node_modules`, `.git`, and the folders the caller skips, by git's rules, ported from its `dir.c` and `wildmatch.c` and held to git itself by `src/walk.test.ts`. `isWalked` says whether a file created or changed since would be listed, and `ignoreFilesAbove` names the `.gitignore` files above the root, which a watcher of the root does not see. A file or folder the walk cannot read throws `UnreadablePathError`, which each caller words for its own users. [`frisket`'s architecture](../frisket/docs/internal/architecture.md#which-files-are-read) records the rules.
- **One file at a time.** `readText` reads a file a walk or a glob already found, decoded as `readFiles` decodes it, without resolving it again; with `skipBinary` it tells a binary file by git's rule in the same open, and with `skipMissing` it gives nothing for a file deleted since. `readTextSync` is the one `readFiles` reads each file with.
- **Reading what a watcher reports.** `isBinary` tells a binary file by git's rule, and `waitUntilWritten` waits for the text of a file a watcher reported while it was still empty.
- **Words.** `splitWords` splits text into the runs of the characters a word may hold, which the caller gives.

## Development

```sh
pnpm test file-scanner
pnpm typecheck file-scanner
```

The source runs as it is: `exports` names `src/index.ts`, and each package's bundler compiles it into that package's output.
