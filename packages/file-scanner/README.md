# @codenhub/file-scanner

Finds, reads, and watches the files of a project that a build reads as text: globs, `.gitignore` rules, binaries, and encodings.

This package is private and repository-local. It is not published: each package that uses it, today `@codenhub/styles`, `@codenhub/icons`, and `@codenhub/css-generator`, declares it as a `workspace:*` dependency, and each public one lists it in `codenhub.bundled` and inlines it into its own build, as [A private workspace package](../../docs/specs/packages-lifecycle.md#a-private-workspace-package) describes. A change here reaches consumers only through those packages' releases, so it passes the gate for each of them, `pnpm verify file-scanner css-generator icons styles`, and is named in their changelogs.

Nothing in it is about CSS: which words in a file count, and what is written from them, stays with each caller. Its name says what it does rather than who uses it, so that it can serve another tool, or be published, without a rename, as the [repository roadmap](../../docs/roadmap.md#current-focus) records.

It holds:

- **Entries the caller names.** `findFiles` and `readFiles` resolve each entry as a literal path first and a glob second, and read each file one at a time, as UTF-16 after a UTF-16 byte order mark and as UTF-8 otherwise. Two strict modes, `failOnUnmatched` and `failOnUnreadable`, are off unless the caller turns them on. [Build command](../icons/docs/internal/cli.md#the-shared-scanner) in `@codenhub/icons` records why.
- **A project's files, found by walking it.** `walkProject` lists every file under a root but what `.gitignore` excludes, `node_modules`, `.git`, and the folders the caller skips, by git's rules, ported from its `dir.c` and `wildmatch.c` and held to git itself by `src/walk.test.ts`. `isWalked` says whether a file created or changed since would be listed, and `ignoreFilesAbove` names the `.gitignore` files above the root, which a watcher of the root does not see. A file or folder the walk cannot read throws `UnreadablePathError`, which each caller words for its own users. [Vite plugin](../styles/docs/internal/vite.md#which-files-are-read) in `@codenhub/styles` records the rules.
- **Reading what a watcher reports.** `isBinary` tells a binary file by git's rule, and `waitUntilWritten` waits for the text of a file a watcher reported while it was still empty.
- **Words.** `splitWords` splits text into the runs of the characters a word may hold, which the caller gives.

## Development

```sh
pnpm test file-scanner
pnpm typecheck file-scanner
```

The source runs as it is: `exports` names `src/index.ts`, and each package's bundler compiles it into that package's output.
