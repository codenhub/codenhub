---
title: CSS frameworks
description: Why a trimmed CSS framework can break the components its scripts drive, and a tested keep list for Bootstrap and Bulma.
group: CSS frameworks
order: 14
---

# CSS frameworks

A CSS framework's components move. A dropdown opens, a modal dims the page behind it, a burger menu folds out, and each of those is a class or an attribute a script adds while the page runs. Your templates write `class="dropdown-menu"`, never `class="dropdown-menu show"`, so `frisket` reads your files, finds no `show`, and drops `.dropdown-menu.show { display: block }`. The page builds, the button is there, and the menu never opens.

`keep` is the way out: it names what to treat as found though no file shows it, as [Configuration](../configuration.md#keep) describes. The hard part is knowing what to name, and that is what these pages hold: the names each framework's scripts add, read from the framework's own source, and tried in a browser on a page that opens each component, built once with the list and once without. For a framework these pages do not cover, or a component they missed, [the Vite dev server names each one](../vite.md#catching-what-a-script-adds) the first time a script adds it.

| Framework | Its scripts                                                        | Tried with      | Page                      |
| --------- | ------------------------------------------------------------------ | --------------- | ------------------------- |
| Bootstrap | Its own, `bootstrap.bundle.js`                                     | Bootstrap 5.3.9 | [Bootstrap](bootstrap.md) |
| Bulma     | None; the ones in Bulma's documentation, which your project copies | Bulma 1.0.4     | [Bulma](bulma.md)         |

Each list was checked against the version it names. A new minor version of the framework can add a component, or a state class to an old one: when you upgrade, open each component once and compare with the untrimmed stylesheet.

## A script `frisket` reads

A name a script adds shows in a file only when `frisket` reads that script. Your own `app.js`, listed in `content`, shows `"is-active"` in `classList.add("is-active")`, since [a string shows every role](../finding-classes.md#each-file-by-its-language), and its rules stay without any `keep`. A script `frisket` does not read shows nothing: a framework's bundle in `node_modules`, a script from a CDN, or one outside `content`. Each page says which of the two its framework's scripts are.

## Next

Open the page of your framework. When a component still looks wrong, [Troubleshooting](../troubleshooting.md) works back from the missing rule to the name to keep.
