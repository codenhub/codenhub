# frisket

A CSS trimmer that does not break your pages. Give it any stylesheet, Bootstrap's, Bulma's, or your own, and `frisket` reads your project's files, finds the classes, elements, ids, and attributes they use, and drops each rule that needs one they do not. It reads each file by its language and judges escaped names such as `.md\:grid`, nested rules, `:has()`, and selectors that can never match, and it keeps a rule whenever it cannot tell. It runs as a command (`frisket build`), a Vite plugin (`frisket/vite`), or a PostCSS plugin (`frisket/postcss`), and `frisket/browser` runs the same trim from text in a web page.

A package can also plug in as a _source_ that writes its CSS on demand, only for the classes a project names, as `@codenhub/styles` and `@codenhub/icons` do. [Compared with PurgeCSS](docs/comparison.md) shows what each tool keeps and drops on the same stylesheets, and [Build tools](docs/build-tools/index.md) has the setup for each common build tool.

It is named after the frisket of a printing press, the sheet cut open only where the page should print: ink reaches only those parts, and only the CSS your classes use reaches your stylesheet. Same idea, with a lot more parsing.

> [!WARNING] This package is experimental. Only the Vite plugin runs in a shipped project: the sites in this repository build with it, trimming the `@codenhub/styles` and `@codenhub/icons` sources and reading extra files through `content`. The command, the PostCSS plugin, and the Vite plugin trimming a stylesheet listed with `css(file)` were tried by hand, on a fresh project for each [build-tool page](docs/build-tools/index.md), with the version the page names. No project ships with `build()`, `frisket/browser`, `frisket check`, `@compose`, or the options the sites never set, `keep`, `languages`, `dropUnreferenced`, `report`, `pages`, and `!` entries in `content`: tests cover them, and the pages record a trial by hand only of `keep`, in [the comparison](docs/comparison.md), and of `report`, with webpack. A minor release may still change how all of these are configured and how they deliver CSS. `frisket/source`, the interface and helpers a package's source writes its rules with, stays experimental after 1.0 too.

## Installation

```sh
pnpm add -D frisket lightningcss
npm install -D frisket lightningcss
```

Install it in the project that builds, beside the packages it lists as sources. `lightningcss` is optional: the command minifies the stylesheet it writes with it, while the Vite plugin leaves minifying to Vite, and the PostCSS plugin to whatever runs after it, as `cssnano` or a bundler.

## Usage

Name a stylesheet, the files that use it, and where to write the trimmed copy:

```sh
npx frisket build node_modules/bootstrap/dist/css/bootstrap.css -c "templates/**/*.html" -o static/app.css
```

```text
/home/me/site/static/app.css 14766 bytes
node_modules/bootstrap/dist/css/bootstrap.css: kept 14751 of 228949 bytes, 93% trimmed
```

`static/app.css` holds the rules whose classes, elements, ids, and attributes the templates show; link it from your layout in place of the original. Leave out `-c` and it reads every file in the project instead, less what `.gitignore` excludes and `node_modules`. To run it with no options, and stop retyping them, list them in `frisket.config.mjs` at the project root, then run `npx frisket build`:

```js
// frisket.config.mjs
export default {
  stylesheets: ["./node_modules/bootstrap/dist/css/bootstrap.css"],
  content: ["templates/**/*.html"],
  output: "static/app.css",
};
```

Bootstrap's and Bulma's scripts add classes no template names, which [CSS frameworks](docs/frameworks/index.md) lists for `keep`. With a bundler, pass the same configuration to `frisket/vite` or `frisket/postcss` instead, which read every file in the project and replace the import of the stylesheet with its trimmed copy.

The command refuses to overwrite a file it did not write, and every route fails on a `content` entry that matches no file, rather than ship a stylesheet missing its classes.

## Documentation

- [Documentation overview](docs/index.md): what `frisket` does and the reading path.
- [Configuration](docs/configuration.md): the config file, `stylesheets`, `presets`, `content`, `keep`, and `css(file)`.
- [Finding classes](docs/finding-classes.md): how each file is read by its language, and which files each route reads.
- [The command](docs/command.md): `frisket build`, its options, and its errors, with `build()` from code and `frisket/browser` in a web page.
- [Vite plugin](docs/vite.md) and [PostCSS plugin](docs/postcss.md): setup, import rules, and live update.
- [Build tools](docs/build-tools/index.md): the setup for Astro, SvelteKit, Nuxt, React Router, Qwik City, Next.js, webpack, Rspack, Rsbuild, Parcel, Angular, `postcss-cli`, Django, and Eleventy.
- [CSS frameworks](docs/frameworks/index.md): the `keep` list for Bootstrap and Bulma, whose scripts add classes no template names.
- [Compared with PurgeCSS](docs/comparison.md): what each keeps and drops on the same stylesheets, how long each takes, and where PurgeCSS is the better choice.
- [Composing classes](docs/composing.md): `@compose`, for a class of your own built from your sources' classes.
- [Writing a source](docs/writing-a-source.md): the `Source` interface and the helpers, for package authors.
- [Troubleshooting](docs/troubleshooting.md): a missing rule, a rule that should be gone, and every error message.
- [API reference](docs/reference/index.md): every export of `frisket`, `frisket/source`, `frisket/vite`, `frisket/postcss`, and `frisket/browser`.
- [Changelog](docs/changelog/index.md): what changed in each release.

## Requirements

| Requirement | Details                                                                                                                                             |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node.js     | 24 or newer, for the command and both plugins.                                                                                                      |
| Check       | `htmlparser2` ^12.0.0 and `css-select` ^7.0.0, optional peers only for `frisket check`.                                                             |
| Vite        | `vite` >= 5.0.0, an optional peer, only for `frisket/vite`.                                                                                         |
| PostCSS     | `postcss` >= 8.1.0, an optional peer, only for `frisket/postcss`, which goes before `postcss-import`.                                               |
| Minifier    | `lightningcss` >= 1.0.0, an optional peer, only for the command to minify its output.                                                               |
| Config file | An ES module: `frisket.config.mjs`, `frisket.config.js` where `package.json` sets `"type": "module"`, `frisket.config.ts`, or `frisket.config.mts`. |

## Notes

- Classes, elements, ids, and attributes are found by reading each file by its language, never by running it. A class name built at runtime, such as `"btn-" + kind`, is never found; write the whole name somewhere the project's files hold it, or name it in `keep`. The build warns when such code lost a stylesheet's rules, and gives the `keep` entry.
- A stylesheet passed to `css(file)` is trimmed, never extended: it writes no variant the stylesheet does not already compile, and judges a nested rule with its parent's selector, as the browser reads it.
- `frisket` finds no sources on its own. Installing a package does nothing until the configuration lists its source in `presets`.

## License

This package is licensed under the [Apache-2.0](LICENSE) license.
