---
title: Comparación
description: Las formas en que las clases de icono llegan a una página, los puntos de entrada del paquete detrás de ellas y cómo elegir.
group: Métodos de entrega
order: 2
source: 5d5e7fd5df8480c89f64a671d3a09cd90fc67920
---

# Cómo llegan los iconos a tu CSS

Todos los métodos de entrega entienden exactamente las mismas clases de icono, y cada método CSS produce para ellas las mismas reglas de máscara. La única excepción es el plugin de Vite, que reescribe etiquetas `<i>` a [SVG en línea](vite.md) y no emite ninguna regla de máscara. Entre los métodos CSS, lo que cambia entre ellos es de dónde salen esas reglas por icono: bien de una hoja de estilos precompilada que contiene todos los iconos de una familia, o bien de un paso de build que lee tu marcado y genera solo los iconos que escribiste, mediante Tailwind CSS o [`frisket`](frisket.md). Esta página compara las opciones para que elijas la que encaja con tu build.

## Puntos de entrada

| Punto de entrada           | Para                                        | Qué entrega                                                                                                                                                          |
| -------------------------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@codenhub/icons`          | Todos los métodos                           | Las reglas base `.ic`, alrededor de 2 KB. Nunca las reescribe un plugin.                                                                                             |
| `@codenhub/icons/tw`       | Tailwind CSS v4                             | Reglas base más el plugin. Todas las familias no de marca resolubles; solo emite los usados. Las familias de marcas necesitan `@plugin` con `families` nombrándolas. |
| `@codenhub/icons/tailwind` | Tailwind CSS v4, configurado                | El plugin por sí solo, para que `@plugin` pueda llevar opciones.                                                                                                     |
| `@codenhub/icons/<family>` | CSS simple, sin paso de build               | Una familia completa, con cada icono ya escrito.                                                                                                                     |
| `@codenhub/icons/frisket`  | `frisket`, desde Vite, PostCSS o su comando | La fuente que escribe las reglas base y solo los iconos que usan tus archivos.                                                                                       |
| `@codenhub/icons/vite`     | Vite, SVG en línea                          | Reescribe las etiquetas de icono a `<svg>` en línea y sirve un módulo por icono.                                                                                     |

`@import "@codenhub/icons"` significa una sola cosa en todas partes: las reglas base sobre las que se apoyan las clases de icono. Nada lo reescribe y nada lo elimina. La única pieza móvil es qué mecanismo genera a su lado las reglas de máscara por icono.

## Cómo elegir uno

| Si tu proyecto…                                                                | Usa                                               |
| ------------------------------------------------------------------------------ | ------------------------------------------------- |
| Ya usa Tailwind CSS v4                                                         | [Tailwind](tailwind.md)                           |
| Compila con Vite (o un framework basado en Vite)                               | [frisket](frisket.md), mediante `frisket/vite`    |
| Ejecuta un pipeline de PostCSS pero no Vite (Next.js, otros)                   | [frisket](frisket.md), mediante `frisket/postcss` |
| No ejecuta ninguno de ellos, pero puede ejecutar un comando antes de desplegar | [frisket](frisket.md), mediante `frisket build`   |
| Compila con Vite y quiere elementos `<svg>`, no máscaras CSS                   | [SVG en línea](vite.md)                           |
| No tiene paso de build, o quieres la configuración más simple                  | [CSS simple](plain-css.md)                        |

Tailwind CSS y `frisket` mantienen pequeña la salida CSS sin podar manualmente: un proyecto que usa tres iconos distribuye unos 10 KB de CSS. Las hojas de estilos de familia en CSS simple hacen el intercambio opuesto — cero configuración de build a cambio de distribuir todos los iconos de la familia, donde Lucide por sí sola pesa unos 1.3 MB y las 17 familias juntas alcanzan unos 39 MB.

Una capacidad también depende de un paso de build: el modificador de grosor de trazo `ic-lucide-heart/1.5` necesita Tailwind CSS, `frisket` o SVG en línea, porque las hojas de estilos de CSS simple renderizan las familias de trazos con su grosor original. Consulta [Conceptos](../concepts.md) para el modelo compartido.

## Siguiente paso

Lee la guía del método que elegiste — empezando por [CSS simple](plain-css.md) si buscas cero configuración — o salta directo a [Frameworks](../frameworks/index.md) para la integración con Astro, Next.js y SvelteKit.
