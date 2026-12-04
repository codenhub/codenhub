# gampi

Writes only the CSS a project uses. List the stylesheets and packages a project draws on as _sources_, and `gampi` reads the project's files, finds the classes they name, and writes just the rules those classes need: as a command (`gampi build`), a Vite plugin (`gampi/vite`), or a PostCSS plugin (`gampi/postcss`). It is the build behind `@codenhub/styles` and `@codenhub/icons` without Tailwind CSS, and it trims a project's own stylesheet the same way.

It is named after the shrub whose bark makes the finest washi paper: your classes are the fiber, and `gampi` makes the sheet.

> [!WARNING] This package is experimental. The source interface and the helpers a package's source uses to write its rules may change in a minor release, and so may how the plugins deliver CSS: which imports they replace, where a source's own stylesheet goes, and which files they read.

## Installation

```sh
pnpm add -D gampi
npm install -D gampi
```

Install it in the project that builds, beside the packages it lists as sources.

## Usage

List the sources in `gampi.config.mjs` at the project root. A project's own stylesheet is a source through `css(file)`:

```js
// gampi.config.mjs
import { css } from "gampi";

export default {
  sources: [css("./src/widgets.css")],
};
```

Then build one stylesheet from the files that name the classes:

```sh
npx gampi build --content "templates/**/*.html" --output static/app.css
```

`static/app.css` holds the rules of `src/widgets.css` whose classes the templates name, and every rule that names no class. With a bundler, pass the same configuration to `gampi/vite` or `gampi/postcss` instead, which read every file in the project and replace the import of the stylesheet with its trimmed copy.

The command refuses to overwrite a file it did not write, and every route fails on a `content` entry that matches no file, rather than ship a stylesheet missing its classes.

## Documentation

- [Documentation overview](docs/index.md): what `gampi` does and the reading path.
- [Configuration](docs/configuration.md): the config file, `sources`, `content`, and `css(file)`.
- [Finding classes](docs/finding-classes.md): how words become classes, and which files each route reads.
- [The command](docs/command.md): `gampi build`, its options, and its errors.
- [Vite plugin](docs/vite.md) and [PostCSS plugin](docs/postcss.md): setup, import rules, and live update.
- [Writing a source](docs/writing-a-source.md): the `Source` interface and the helpers, for package authors.
- [Troubleshooting](docs/troubleshooting.md): a missing rule, a rule that should be gone, and every error message.
- [API reference](docs/reference/index.md): every export of `gampi`, `gampi/vite`, and `gampi/postcss`.

## Requirements

| Requirement | Details                                                                                              |
| ----------- | ---------------------------------------------------------------------------------------------------- |
| Node.js     | 24 or newer, for the command and both plugins.                                                       |
| Vite        | `vite` >= 5.0.0, an optional peer, only for `gampi/vite`.                                            |
| PostCSS     | `postcss` >= 8.0.0, an optional peer, only for `gampi/postcss`, which goes before `postcss-import`.  |
| Config file | An ES module: `gampi.config.mjs`, or `gampi.config.js` where `package.json` sets `"type": "module"`. |

## Notes

- Classes are found as words in the text of each file, never by running it. A class name built at runtime, such as `"btn-" + kind`, is never found; write the whole name somewhere the project's files hold it.
- A stylesheet passed to `css(file)` is trimmed, never extended: it writes no variant the stylesheet does not already compile, and keeps a nested rule only with its parent.
- `gampi` finds no sources on its own. Installing a package does nothing until the configuration lists its source.

## License

This package is licensed under the [Apache-2.0](LICENSE) license.
