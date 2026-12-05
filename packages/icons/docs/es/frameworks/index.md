---
title: Visión general
description: Qué método de entrega elegir según el framework, y las particularidades de cada framework que vienen con él.
group: Frameworks
order: 3
source: f16be5d19674316623da7557344b8b8c43cc7919
---

# Configuración por framework

Todos los frameworks consumen `@codenhub/icons` a través de uno de los [métodos de entrega](../delivery/index.md). La mayoría de los frameworks basados en Vite funcionan de entrada sin necesidad de una guía dedicada, mientras que unos pocos tienen pipelines de build o extensiones de plantillas con sus propias reglas. Esta sección cubre los tres que vale la pena señalar.

| Framework                           | Método recomendado                  | Notas                                                                                                                         |
| ----------------------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| [Astro](astro.md)                   | CSS simple, Tailwind v4 o `frisket` | Importa `virtual:icons.css` desde un layout; el SVG en línea omite `.md` y `.mdx`.                                            |
| [Next.js](nextjs.md)                | Tailwind v4 o `frisket/postcss`     | Sin pipeline de Vite, así que el plugin de Vite no aplica.                                                                    |
| [SvelteKit](sveltekit.md)           | `frisket/vite`                      | Importa `virtual:icons.css` desde el layout raíz.                                                                             |
| Vue, SolidStart, Nuxt, Remix (Vite) | `frisket/vite`                      | Sigue [SvelteKit](sveltekit.md); `frisket` lee los archivos `.vue` igual que los `.svelte`.                                   |
| Cualquier framework                 | CSS simple                          | Los imports de familia en [CSS simple](../delivery/plain-css.md) funcionan en cualquier entorno que resuelva CSS de paquetes. |

Si tu framework falta en la tabla y compila con Vite, sigue la guía de [SvelteKit](sveltekit.md). Si compila con webpack u otro entorno con PostCSS, sigue [Next.js](nextjs.md). Si no compila con ninguno de los dos, como un sitio de Django, Rails o Laravel, ejecuta [`frisket build`](../delivery/frisket.md) antes de desplegar. Y si solo quieres iconos en pantalla sin ningún cableado de build, [CSS simple](../delivery/plain-css.md) funciona en todas partes a costa de hojas de estilos más grandes.

## Siguiente paso

Elige arriba la guía de framework que encaja con tu stack — empezando por [Astro](astro.md) — o sigue hacia la [API de JavaScript](../javascript-api.md) cuando necesites control programático fuera de un build de framework.
