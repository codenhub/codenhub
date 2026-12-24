---
title: Build tools
description: Which route each build tool takes to frisket, the version each setup was tried with, and a page per tool.
group: Build tools
order: 13
---

# Build tools

Your build tool already runs Vite, runs PostCSS, or runs neither. That decides how `frisket` joins it, and the pages here show the setup for each tool, down to the file names it reads. Each one was tried on a fresh project, made with the tool's own starter where it has one: a production build kept the rule of a class a page uses and dropped one no file names, and a build without `frisket` shipped both, so the test meant something.

Every page uses the same example: a stylesheet of your own holding `.widget` and `.gadget`, and a page that shows only `widget`. The stylesheet is `widgets.css` in most examples, `app/globals.css` in Next.js, `src/styles.css` in Angular, and `css/theme.css` in WordPress.

| Tool                         | Route             | Tried with           | Page                            |
| ---------------------------- | ----------------- | -------------------- | ------------------------------- |
| Vite                         | `frisket/vite`    | Vite 8.4.4           | [Vite plugin](../vite.md#setup) |
| Astro                        | `frisket/vite`    | Astro 7.5.0          | [Astro](astro.md)               |
| SvelteKit                    | `frisket/vite`    | SvelteKit 3.5.2      | [SvelteKit](sveltekit.md)       |
| Nuxt                         | `frisket/vite`    | Nuxt 4.7.1           | [Nuxt](nuxt.md)                 |
| React Router, formerly Remix | `frisket/vite`    | React Router 8.5.4   | [React Router](react-router.md) |
| Qwik City                    | `frisket/vite`    | Qwik City 1.20.5     | [Qwik City](qwik.md)            |
| Next.js                      | `frisket/postcss` | Next.js 16.5.2       | [Next.js](nextjs.md)            |
| webpack                      | `frisket/postcss` | webpack 5.113.0      | [webpack](webpack.md)           |
| Rspack                       | `frisket/postcss` | Rspack 2.3.7         | [Rspack](rspack.md)             |
| Rsbuild                      | `frisket/postcss` | Rsbuild 2.3.10       | [Rsbuild](rsbuild.md)           |
| Parcel                       | `frisket/postcss` | Parcel 2.16.4        | [Parcel](parcel.md)             |
| Angular                      | `frisket/postcss` | Angular 22.3.1       | [Angular](angular.md)           |
| `postcss-cli`                | `frisket/postcss` | `postcss-cli` 12.0.0 | [postcss-cli](postcss-cli.md)   |
| Django                       | `frisket build`   | Django 6.1.4         | [Django](django.md)             |
| Eleventy                     | `frisket build`   | Eleventy 3.1.8       | [Eleventy](eleventy.md)         |
| WordPress                    | `frisket build`   | WordPress 7.2        | [WordPress](wordpress.md)       |

JavaScript gains build tools faster than any table can list them. A tool missing from the table still takes one of the three routes. One built on Vite takes [the Vite plugin](../vite.md), as Laravel does through `laravel-vite-plugin`, one whose build runs PostCSS takes [the PostCSS plugin](../postcss.md), and a server framework or static site generator with no bundler, such as Rails or Hugo, takes [the command](../command.md), whose [Linking the stylesheet](../command.md#linking-the-stylesheet) shows the link tag for Rails. In Laravel, `@import` the stylesheet you list with `css(file)` from `resources/css/app.css`: one that `laravel({ input })` names itself is not trimmed, and the build warns that no import reached it.

A stylesheet your build compiles from Sass, Less, or Stylus takes either plugin, listed by its own path, as [the Vite plugin](../vite.md#a-sass-less-or-stylus-stylesheet) and [the PostCSS plugin](../postcss.md#a-sass-less-or-stylus-stylesheet) show. The command compiles none, so with it, list the `.css` file your build writes.

## Next

Open the page of your tool. When a rule is missing or one should be gone, [Troubleshooting](../troubleshooting.md) works back from the symptom.
