---
title: Herramientas de build
description: Qué vía toma cada herramienta de build hacia frisket, la versión con la que se probó cada configuración y una página por herramienta.
group: Herramientas de build
order: 9
source: 47087e1b759000c55d12f3e612fb7c78ca7fae98
---

# Herramientas de build

Tu herramienta de build ya ejecuta Vite, ejecuta PostCSS o no ejecuta ninguno. Eso decide cómo se une a ella `frisket`, y las páginas de aquí muestran la configuración para cada herramienta, hasta los nombres de archivo que lee. Cada una se probó en un proyecto nuevo creado con la plantilla inicial de la propia herramienta: un build de producción conservó la regla de una clase que usa una página y eliminó una que ningún archivo nombra, y un build sin `frisket` publicó las dos, para que la prueba significara algo.

Cada página usa el ejemplo recurrente de [la visión general](../index.md#inicio-rápido): una hoja de estilos propia que contiene `.widget` y `.gadget`, y una página que solo muestra `widget`. La hoja de estilos es `widgets.css` en la mayoría de los ejemplos, `app/globals.css` en Next.js y `src/styles.css` en Angular.

| Herramienta               | Vía               | Probado con          | Página                                     |
| ------------------------- | ----------------- | -------------------- | ------------------------------------------ |
| Vite                      | `frisket/vite`    | Vite 8.4.4           | [Plugin de Vite](../vite.md#configuración) |
| Astro                     | `frisket/vite`    | Astro 7.5.0          | [Astro](astro.md)                          |
| SvelteKit                 | `frisket/vite`    | SvelteKit 3.5.2      | [SvelteKit](sveltekit.md)                  |
| Nuxt                      | `frisket/vite`    | Nuxt 4.7.1           | [Nuxt](nuxt.md)                            |
| React Router, antes Remix | `frisket/vite`    | React Router 8.5.4   | [React Router](react-router.md)            |
| Qwik City                 | `frisket/vite`    | Qwik City 1.20.5     | [Qwik City](qwik.md)                       |
| Next.js                   | `frisket/postcss` | Next.js 16.5.2       | [Next.js](../../build-tools/nextjs.md)     |
| webpack                   | `frisket/postcss` | webpack 5.113.0      | [webpack](webpack.md)                      |
| Rspack                    | `frisket/postcss` | Rspack 2.3.7         | [Rspack](rspack.md)                        |
| Rsbuild                   | `frisket/postcss` | Rsbuild 2.3.10       | [Rsbuild](rsbuild.md)                      |
| Parcel                    | `frisket/postcss` | Parcel 2.16.4        | [Parcel](parcel.md)                        |
| Angular                   | `frisket/postcss` | Angular 22.3.1       | [Angular](angular.md)                      |
| `postcss-cli`             | `frisket/postcss` | `postcss-cli` 12.0.0 | [postcss-cli](postcss-cli.md)              |
| Django                    | `frisket build`   | Django 6.1.4         | [Django](django.md)                        |
| Eleventy                  | `frisket build`   | Eleventy 3.1.8       | [Eleventy](eleventy.md)                    |

JavaScript gana herramientas de build más rápido de lo que cualquier tabla puede enumerarlas. Una herramienta que falta en la tabla igualmente toma una de las tres vías. Una construida sobre Vite toma [el plugin de Vite](../vite.md), como hace Laravel a través de `laravel-vite-plugin`; una cuyo build ejecuta PostCSS toma [el plugin de PostCSS](../../postcss.md), y un framework de servidor o un generador de sitios estáticos sin bundler, como Rails o Hugo, toma [el comando](../command.md), cuya sección [Enlazar la hoja de estilos](../command.md#enlazar-la-hoja-de-estilos) muestra la etiqueta link para Rails. En Laravel, haz `@import` de la hoja de estilos que enumeras con `css(file)` desde `resources/css/app.css`: una que `laravel({ input })` nombra directamente no se recorta, y el build avisa de que ningún import llegó a ella.

Una hoja de estilos que tu build compila desde Sass, Less o Stylus toma cualquiera de los dos plugins, enumerada por su propia ruta, como muestran [el plugin de Vite](../vite.md#una-hoja-de-estilos-sass-less-o-stylus) y [el plugin de PostCSS](../../postcss.md#a-sass-less-or-stylus-stylesheet). El comando no compila ninguno, así que con él enumera el archivo `.css` que escribe tu build.

## Siguiente

Abre la página de tu herramienta. Cuando falta una regla o debería haberse ido alguna, [Solución de problemas](../troubleshooting.md) va hacia atrás desde el síntoma.
