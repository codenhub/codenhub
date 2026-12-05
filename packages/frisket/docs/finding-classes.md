---
title: Finding classes
description: How frisket reads a file into words, which words count as classes, and which files each route reads and skips.
order: 2
---

# Finding classes

A rule ships when a class it needs is found in your project's files. This page explains what "found" means: how a file becomes words, which words count, and which files are read at all. When a rule is missing or one is kept that you expected gone, the answer is almost always here.

## Words, not code

`frisket` reads each file as plain text and never runs it, whatever its language: HTML, JSX, a Django template, a Markdown post, a Ruby view. Every run of the characters a class name can hold is a word: letters, digits, `_`, `-`, `:`, `.`, and `/`.

```html
<button class="btn md:btn-lg px-1.5">Save</button>
```

The words here include `button`, `class`, `btn`, `md:btn-lg`, `px-1.5`, and `Save`. Each source then says which words are its classes, and each source gets only the words it claimed. A `css("./src/widgets.css")` source claims the classes `widgets.css` defines; `@codenhub/styles` claims its own classes and the utilities it knows.

A word no source claims is read again by its parts:

- **Around each colon.** Svelte's `class:active={isActive}` and a Ruby hash's `active: true` both find `active`.
- **Around each dot and slash.** A CSS module's `styles.card` finds `card`. A word such as `px-1.5` or `w-1/2` stays whole when a source claims it, so a dot inside a class is never mistaken for punctuation.
- **A dot or slash at either end is dropped first**, since no class starts or ends with one: the full stop in `// uses px-1.5.` is punctuation.

Because nothing runs, two things follow:

- **A class assembled at runtime is never found.** `` `btn-${size}` `` names `btn-` and `size`, not `btn-lg`. Write each whole name somewhere in your files, even in a lookup table: `const sizes = { lg: "btn-lg", sm: "btn-sm" }`.
- **A word that only looks like a class keeps its rule.** A post that says "the card game" keeps `.card` and `.game` when a source defines them. The cost is a few extra rules, never a missing one.

## The routes read different files

The command reads only what you name. The plugins read the whole project and let you name more.

### The command

`frisket build` reads the files its `--content` entries and the configuration's `content` name, and nothing else. It does not look around the folder it runs in. An entry that matches no file, or a file it cannot read, fails the build, naming it.

### The plugins

`frisket/vite` reads every file under the Vite root, and `frisket/postcss` every file under the working directory, each the same way. They leave out:

- **What `.gitignore` excludes**, with git's own rules: the `.gitignore` in the root, in every folder below it, and in every folder above it up to the one that holds `.git`, each relative to its own folder; the last matching line wins, and a deeper file overrides a higher one. The root itself is always read, even when a `.gitignore` above it ignores its folder. `.git/info/exclude` and your global excludes file are not read, so a build writes the same stylesheet on every machine. Matching is case-sensitive everywhere.
- **`node_modules` and `.git`**, at any depth.
- **Stylesheets**: `.css`, `.less`, `.sass`, `.scss`, `.styl`, `.stylus`, `.pcss`, `.postcss`, and `.sss`. A property value is a word too, and `border: 1px solid` would keep a `.solid` rule. The `<style>` block of a Vue or Svelte file is read with the rest of the file.
- **Binary files**: a file with a NUL byte in its first 8,000 bytes, unless it starts with a UTF-16 byte order mark. Only those bytes are read, so a video in `public/` costs nothing.
- **Under Vite only, the build output and the cache**: `build.outDir` (and each environment's on Vite 6 and newer), Vite's cache folder, and the plugin's own. The PostCSS plugin has no way to know your build output, so it leaves it out only when `.gitignore` does. Ignore your build output, or its classes keep their rules.

A link to a file is read; a link to a folder is not followed, so a link cycle cannot hang the read. A file or folder the plugin cannot read stops the build, naming it, rather than ship a stylesheet without its classes. The message says to fix its permissions or add it to `.gitignore`.

`content` adds files on top. A file it names is read whatever the rules above say, a stylesheet or a file `.gitignore` excludes included.

## Copies are skipped

A copy of a file a source ships names every class that source has, so reading it would keep them all. Django's `collectstatic`, for one, copies each package's stylesheets into a static folder that is easy to point `--content` at. Every route skips two kinds of copy:

- **A file `frisket build` wrote**, recognized by the comment it starts with, `/*! frisket */`. Reading last build's output would keep last build's classes forever. The command also never reads its own `--output`, however a glob reaches it.
- **A file a source recognizes as its own**, through the source's `isCopy`. `css(file)` recognizes a file whose text is exactly the stylesheet's; `@codenhub/styles` recognizes its stylesheets and tables.

A copy that a source does not recognize, such as a stylesheet you edited after copying it, is read like any other file.

## Next

[The command](command.md) puts this to work: `frisket build`, its options, and what it writes.
