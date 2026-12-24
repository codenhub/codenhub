# frisket

A CSS trimmer for a site that ships a stylesheet it did not write, such as Bootstrap's or Bulma's, or one that has outgrown its own. It reads your project's files the way each language writes them, and drops each rule that needs a class, element, id, or attribute none of them use, keeping any rule it cannot be sure of.

On [twenty-five small projects](docs/comparison.md#what-each-breaks), each written the way one stack writes classes, `frisket` 0.8.1 keeps all 399 selectors their pages need. PurgeCSS 9.1.0 loses 86, including Vue's and Nuxt's transition classes, React Transition Group's, the class a router puts on the current link and a framework on a form's errors, the `<tbody>` a browser adds to a table, the markup a script or a Markdown renderer builds, and the element rules written for what `<Link>`, Django's `{{ form }}`, and other components and templates render. It runs as a command (`frisket build`), which can also bundle a stylesheet's imports and assets, as a Vite plugin (`frisket/vite`), as a PostCSS plugin (`frisket/postcss`), and from code (`build()` and `frisket/browser`). A package can give it a _preset_, from which it generates only the classes a project names. `frisket why` explains each rule it kept or dropped, and `frisket check` tests a trim against the pages your site built.

It is named after the frisket of a printing press, the sheet cut open only where the page should print: ink reaches only those parts, and only the CSS your classes use reaches your stylesheet. Same idea, with a lot more parsing.

> [!WARNING]
>
> `frisket` is experimental: it is below 1.0, and the only projects that ship with it are the sites of this repository. A minor release may still change its options and their defaults, the messages it prints, and the CSS it writes, and `frisket/preset`, which presets build on, stays experimental after 1.0 too.

## Installation

```sh
pnpm add -D frisket lightningcss
npm install -D frisket lightningcss
```

Install it in the project that builds, beside the packages whose presets it lists. `lightningcss` is optional: the command minifies the stylesheet it writes with it, while the Vite plugin leaves minifying to Vite, and the PostCSS plugin to whatever runs after it, such as `cssnano` or a bundler.

## Usage

Name a stylesheet and where to write the trimmed copy. For a shop's page with a navbar, a dropdown, and a card, using Bootstrap 5.3.9:

```sh
npx frisket build node_modules/bootstrap/dist/css/bootstrap.css -o static/app.css
```

```text
/home/me/shop/static/app.css 10095 bytes
node_modules/bootstrap/dist/css/bootstrap.css: kept 12245 of 280620 bytes, 95% trimmed
```

It reads every file in the project, less stylesheets, binary files, its own output, what `.gitignore` excludes, and `node_modules`. `static/app.css` holds the rules whose classes, elements, ids, and attributes those files show; link it from your layout in place of the original. Bootstrap's script adds `.show` to an open dropdown, which no file names, so name it in `keep`. To run with no options, list them in `frisket.config.mjs` at the project root, then run `npx frisket build`:

```js
// frisket.config.mjs
export default {
  stylesheets: ["./node_modules/bootstrap/dist/css/bootstrap.css"],
  output: "static/app.css",
  keep: [".show"],
};
```

[CSS frameworks](docs/frameworks/index.md) lists every class Bootstrap's and Bulma's scripts add. With a bundler, pass the same configuration to `frisket/vite` or `frisket/postcss` instead, which replace the import of the stylesheet with its trimmed copy.

The command refuses to overwrite a file it did not write, and every route fails on a `content` entry that matches no file, rather than ship a stylesheet missing its classes.

## Documentation

- [Documentation overview](docs/index.md): what `frisket` does, the evidence, and the reading path.
- [Getting started](docs/getting-started.md): one shop, trimmed with the command, with Vite, and with PostCSS.
- [How frisket decides](docs/finding-classes.md): what it reads in each language, when a rule stays, `keep`, and `dropUnreferenced`.
- [Configuration](docs/configuration.md): every key, its default, and the routes that read it.
- [The command](docs/command.md): `frisket build`, its options, and its errors.
- [Why and check](docs/why-and-check.md): why a rule stayed or went, and a trim tested against the built pages.
- [Vite plugin](docs/vite.md) and [PostCSS plugin](docs/postcss.md): setup, import rules, and live update.
- [`build()` and `frisket/browser`](docs/api.md): the same build from a script, or in a web page.
- [Build tools](docs/build-tools/index.md): the setup for Astro, SvelteKit, Nuxt, React Router, Qwik City, Next.js, webpack, Rspack, Rsbuild, Parcel, Angular, `postcss-cli`, Django, Eleventy, and WordPress.
- [CSS frameworks](docs/frameworks/index.md): the `keep` list for Bootstrap and Bulma, whose scripts add classes no template names.
- [Compared with PurgeCSS](docs/comparison.md): what each keeps and drops on the same stylesheets, how long each takes, and where PurgeCSS is the better choice.
- [Moving from PurgeCSS](docs/moving-from-purgecss.md): what each PurgeCSS option becomes, and what has no equivalent.
- [Composing classes](docs/composing.md): `@compose`, for a class of your own built from the classes your presets and stylesheets write.
- [Writing a preset](docs/writing-a-preset.md): the `Preset` type and the helpers, for package authors.
- [Troubleshooting](docs/troubleshooting.md): a missing rule, a rule that should be gone, and every error message.
- [Upgrading from 0.7](docs/upgrading.md): each change that can break a 0.7 project.
- [API reference](docs/reference/index.md): every export of `frisket`, `frisket/preset`, `frisket/vite`, `frisket/postcss`, and `frisket/browser`.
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
- A stylesheet in `stylesheets` is trimmed, never extended: it writes no variant the stylesheet does not already compile, and judges a nested rule with its parent's selector, as the browser reads it.
- `frisket` finds no presets on its own. Installing a package does nothing until the configuration lists its preset in `presets`.

## License

This package is licensed under the [Apache-2.0](LICENSE) license.
