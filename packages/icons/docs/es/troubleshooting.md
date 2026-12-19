---
title: Solución de problemas
description: Por qué un icono no renderiza nada, sale como un cuadrado sólido, tiene el grosor incorrecto o pierde su aviso de licencia, y cómo resolver cada caso.
order: 6
source: d7056619edcf97144a5a8cab96692354100b5ed6
---

# Solución de problemas

La mayoría de los fallos con iconos son silenciosos: el build termina bien y el icono faltante o roto aparece recién en el navegador. Salta al síntoma que coincide con lo que ves.

## El icono no renderiza nada

Ninguna regla base coincidió con el elemento, así que no tiene tamaño — o, con SVG en línea, ningún SVG lo sustituyó o una colisión de IDs lo ocultó.

- **Faltan las reglas base.** CSS simple y un `@plugin` de Tailwind declarado necesitan `@import "@codenhub/icons";` en una hoja de estilos. `@codenhub/icons/tw`, la salida de `frisket build` y la hoja de estilos de la fuente de `frisket` ya incluyen las reglas base, salvo que la fuente defina `injectBase: false`. El SVG en línea renderiza sin reglas base, aunque añadir `@import "@codenhub/icons"` aporta `--ic-size`, las clases de tamaño y `--ic-color` para iconos que no tienen color propio.
- **El elemento no es un `<i>` ni tiene `.ic`.** Las reglas base coinciden con `<i class="ic-…">`, o con cualquier elemento que también lleve `.ic`. Un `<span class="ic-lucide-heart">` sin `.ic` no coincide con ninguna regla.
- **Un logotipo en línea cuya primera copia está oculta.** Con SVG en línea, dos copias del mismo icono de `logos` comparten los IDs de gradient, mask y clip-path. Si la primera copia está dentro de un elemento con `display: none`, todas las copias posteriores se renderizan en blanco (observado en Chromium). Coloca una copia visible antes de la oculta, oculta con `visibility: hidden` o usa máscaras CSS; consulta [SVG en línea](delivery/vite.md#qué-reescribe).

## El icono se renderiza como un cuadrado sólido

Las reglas base dieron tamaño y color al elemento, así que aparece como una caja — pero ninguna regla de máscara coincidió con él, dejando toda la caja pintada con el color del icono.

- **El nombre no existe en la familia.** Los nombres son los del proyecto original: Material Symbols escribe `check_circle`, Lucide escribe `circle-check` y Lucide no tiene `close` (es `x`). Comprueba el nombre exacto en la familia; consulta [Cómo encontrar el nombre de un icono](concepts.md#cómo-encontrar-el-nombre-de-un-icono).
- **Un nombre sin calificar y sin familia por defecto.** `ic-heart` solo se resuelve donde hayas definido un valor por defecto: `defaultPrefix` en la fuente de `frisket` y en el plugin de Vite, `default:` en el plugin de Tailwind, o la última hoja de estilos de familia base importada en CSS simple. Escribe el nombre calificado `ic-lucide-heart`, o configura un valor por defecto. Consulta [Nombres](concepts.md#nombres).
- **La familia no está cargada.** La fuente de `frisket` y el plugin de Vite resuelven únicamente las familias listadas en `families`, o, en el caso del plugin de Vite, registradas en el `registry` pasado en su lugar.
- **Un icono de marca a través de `@codenhub/icons/tw`.** `/tw` nunca resuelve `simple-icons` ni `logos`. Declara el plugin con `families` nombrando la familia de marcas; consulta [Tailwind CSS](delivery/tailwind.md#configurar-el-plugin).
- **La clase se arma en tiempo de ejecución.** Un paso de build encuentra una clase solo cuando está escrita completa: `` `ic-${name}` `` es invisible en tiempo de build. Escribe cada clase literalmente, o carga el icono como un [módulo](delivery/vite.md#un-módulo-por-icono).
- **La clase está en un archivo que `frisket` no lee.** Sus plugins leen cada archivo bajo la raíz del proyecto excepto lo que excluye `.gitignore`, `node_modules` y las hojas de estilos; `frisket build` lee solo los archivos que nombran `--content` y `content`. Un archivo fuera de la raíz necesita una entrada en `content`. Consulta [Búsqueda de clases](https://docs.codenhub.dev/frisket/finding-classes/).
- **Astro, SvelteKit u otro framework que escribe su propio HTML.** `frisket/vite` enlaza `virtual:icons.css` solo desde las páginas HTML que Vite sirve o compila, así que impórtalo explícitamente desde un layout compartido. Consulta [Frameworks](frameworks/index.md).
- **SVG en línea, sobre un elemento que no reescribe.** El plugin de Vite sustituye etiquetas `<i class="ic-…">` y no emite reglas de máscara, así que `.ic` en cualquier otro elemento no tiene ninguna regla detrás. El build avisa, nombrando la clase y el archivo. Bajo Astro, `.md` y `.mdx` no se reescriben y nada avisa; envuelve el icono en un componente para `.mdx`, o usa máscaras CSS para `.md`. Consulta [SVG en línea](delivery/vite.md#qué-reescribe) y [Astro § SVG en línea](frameworks/astro.md#svg-en-línea).

## El grosor de trazo no cambia

- **CSS simple.** Las hojas de estilos de familia llevan cada icono con su grosor original; `ic-lucide-heart/1.5` necesita Tailwind, `frisket` o SVG en línea. Consulta [Grosor de trazo](concepts.md#grosor-de-trazo).
- **Una familia dibujada con rellenos.** Solo `lucide` y `line-md` están basadas en trazos. Todas las demás familias incluidas ignoran el modificador.

## El color no cambia

Define `--ic-color` en el icono o en un ancestro, o `--<prefix>-color` bajo un prefijo de clase personalizado. El `color` normal llega solo a los iconos sin color propio: un icono de marca conserva su color de marca hasta que `--ic-color` lo sobrescribe. Definir `background-color` en el propio elemento del icono sustituye su pintura, porque los iconos con máscara CSS se pintan a través de su `background`. Con SVG en línea bajo una Content Security Policy que bloquee atributos `style`, o con `colorOverride: false`, un icono de marca conserva su color de marca e ignora `--ic-color`. Consulta [Color](concepts.md#color).

## Un icono de marca es invisible en modo oscuro

Su color de marca es casi negro, como ocurre con GitHub, X y Vercel. Define `--ic-color` con un color claro en esas clases dentro de tu tema oscuro. Consulta [Color](concepts.md#color).

## Falta el aviso de licencia en la salida

Un minificador configurado con `legalComments: "none"` elimina los comentarios `/*! … */`. Configura tu minificador para conservar los comentarios legales. Consulta [Licencias](licensing.md).

## Siguiente paso

Vuelve a la [Introducción](index.md) para ver el orden de lectura completo, o consulta exportaciones y opciones concretas en la [referencia de la API](../reference/index.md).
