---
title: Sin bundler
description: Enlazar las hojas de estilos compiladas desde HTML simple, Rails, Laravel, Django o cualquier aplicación renderizada en el servidor, y generar solo las clases que usas con frisket.
order: 7
source: 65da069f9af73740f10fe63749ce745fde40c2ea
---

# Sin bundler

Las hojas de estilos compiladas son CSS terminado: cada una es un único archivo sin `@import` ni referencias a otro archivo, y cada imagen que dibuja va incrustada como URL `data:`: las máscaras del tick y del guion del checkbox, y los filtros de lente SVG que usa `.glass-liquid`. Una página puede cargar una con una simple etiqueta `<link>`, desde cualquier servidor, sin paso de build, y la hoja de estilos no hace más peticiones.

Lo que necesita una herramienta de build es el _nombre_ del import. `@import "@codenhub/styles"` nombra un paquete, y encontrar el archivo que hay detrás de ese nombre, `node_modules/@codenhub/styles/dist/index.css`, lo hacen herramientas que conocen Node, como Vite, webpack o la CLI de Tailwind, que leen el mapa `exports` del paquete. Un navegador no: resuelve la URL de un `@import` respecto a la hoja de estilos que lo contiene y un `<link href>` respecto a la página, así que un nombre de paquete sin más se convierte en una petición a una ruta que no existe. Sin bundler, enlaza el archivo por su ruta.

Los puntos de entrada `/tw` son código fuente de Tailwind y necesitan un build de Tailwind. `/aesthetics/tw` es la excepción, CSS simple sin nada que Tailwind tenga que procesar, pero sin bundler enlaza en su lugar los archivos compilados de `dist/aesthetics/`, como se muestra abajo. Esta página es para una página que no tiene un build de CSS con Node.js: HTML simple, Rails, Laravel, Django o cualquier aplicación renderizada en el servidor. Hay dos caminos:

1. **Enlazar la hoja de estilos compilada.** No necesita más que archivos estáticos. Envías todas las clases, las usen tus páginas o no.
2. **Generar una hoja de estilos con el comando `frisket build` y el source de este paquete.** Escanea tus plantillas y escribe una hoja de estilos con solo las clases que usan. Consulta [Generar solo las clases que usas](#generar-solo-las-clases-que-usas).

## Qué archivo enlazar

Cada ruta de import compilada es un archivo en la carpeta `dist/` del paquete:

| Ruta de import                  | Archivo                                                        |
| ------------------------------- | -------------------------------------------------------------- |
| `@codenhub/styles`              | `dist/index.css`                                               |
| `@codenhub/styles/theme`        | `dist/theme.css`                                               |
| `@codenhub/styles/components`   | `dist/components.css`                                          |
| `@codenhub/styles/native`       | `dist/native.css`                                              |
| `@codenhub/styles/palette`      | `dist/palette.css`                                             |
| `@codenhub/styles/aesthetics`   | `dist/aesthetics/index.css`                                    |
| `@codenhub/styles/aesthetics/*` | `dist/aesthetics/<name>.css`, como `dist/aesthetics/pixel.css` |

Enlaza un solo archivo base, no varios, porque se solapan, y las estéticas que uses. Su orden no importa, porque cada archivo declara las [capas de cascada](../setup.md#capas-de-cascada) antes de usar alguna. [Configuración inicial → Todos los puntos de entrada](../setup.md#todos-los-puntos-de-entrada) explica qué contiene cada uno.

## Desde un CDN

jsDelivr y unpkg sirven todos los archivos de cada versión publicada en npm, así que una página puede enlazar uno sin instalar nada:

```html
<head>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@codenhub/styles@0.11.0/dist/index.css" />
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@codenhub/styles@0.11.0/dist/aesthetics/pixel.css" />
</head>
```

Pon la versión exacta en la URL. Sin ella, el CDN sirve la última versión, y por debajo de 1.0 una versión menor puede renombrar o eliminar una clase; consulta [Versionado](../index.md#versionado).

## Desde tu propio servidor

Instala el paquete y después sirve su carpeta `dist/` como archivos estáticos:

```sh
npm install @codenhub/styles
```

Cada framework sirve de forma distinta una carpeta de `node_modules`, así que abajo está cada uno. Donde el framework lee la carpeta en su sitio, como hacen Rails y Django, actualizar el paquete y volver a desplegar es todo lo que hace falta para una actualización.

### HTML simple

Copia `node_modules/@codenhub/styles/dist` en la carpeta que publica tu servidor y después enlázala:

```html
<link rel="stylesheet" href="/vendor/codenhub-styles/index.css" />
```

Repite la copia después de cada actualización, por ejemplo desde un script `postinstall` de npm.

### Ruby on Rails

Una aplicación Rails construida con `cssbundling-rails` ya usa un bundler: importa el paquete desde `app/assets/stylesheets/application.css` como en [Configuración inicial → Importar la hoja de estilos](../setup.md#importar-la-hoja-de-estilos).

Con Propshaft y sin bundler de CSS, añade la carpeta del paquete a las rutas de assets:

```ruby
# config/initializers/assets.rb
Rails.application.config.assets.paths << Rails.root.join("node_modules/@codenhub")
```

Después enlázala desde el layout, por su ruta dentro de esa carpeta:

```erb
<%# app/views/layouts/application.html.erb %>
<%= stylesheet_link_tag "styles/dist/index" %>
<%= stylesheet_link_tag "styles/dist/aesthetics/pixel" %>
```

Apunta la ruta a `node_modules/@codenhub` y no directamente a `dist/`. Propshaft sirve los archivos por su ruta dentro de cada carpeta de assets, así que añadir `dist/` directamente publicaría un `index.css` suelto que choca con cualquier `index.css` tuyo.

Los archivos que enlazas están en `dist/`, que contiene CSS terminado sin `@import` que resolver, más un `index.d.cts` vacío para TypeScript y el source de frisket del paquete con los archivos que lee. El código fuente de Tailwind vive en `tw/`, fuera de `dist/`, así que un pipeline estático que sirve `dist/` o le añade huellas no encuentra ningún `@import` que no pueda resolver.

### Django

Añade la carpeta a `STATICFILES_DIRS` con un prefijo, que mantiene sus nombres de archivo separados de tus propios archivos estáticos:

```python
# settings.py
STATICFILES_DIRS = [
    ("codenhub-styles", BASE_DIR / "node_modules/@codenhub/styles/dist"),
]
```

```django
{% load static %}
<link rel="stylesheet" href="{% static 'codenhub-styles/index.css' %}" />
```

Apunta el prefijo a `dist`, no a la carpeta del paquete. `dist/` contiene CSS terminado sin `@import` que resolver, más un `index.d.cts` vacío para TypeScript y el source de frisket del paquete con los archivos que lee, que el almacenamiento copia tal cual, así que `collectstatic` también funciona con `ManifestStaticFilesStorage`, que añade una huella a cada archivo y reescribe las referencias que contiene. La carpeta del paquete también contiene el código fuente de Tailwind en `tw/`, cuyas líneas `@import "tailwindcss/..."` ese almacenamiento no puede resolver.

### Laravel

Una aplicación Laravel usa Vite por defecto, así que tiene un bundler: importa el paquete desde `resources/css/app.css` como en [Configuración inicial → Importar la hoja de estilos](../setup.md#importar-la-hoja-de-estilos), y carga ese archivo con la directiva `@vite` como de costumbre.

## Generar solo las clases que usas

[frisket](https://docs.codenhub.dev/frisket/), un paquete aparte, lee tus plantillas en busca de nombres de clase y escribe una sola hoja de estilos con solo el CSS que usan. Este paquete le da un _source_, `styles()` de `@codenhub/styles/frisket`, que le dice a frisket qué palabras son clases de StyleKit y escribe sus reglas, minificadas. Una página que usa un botón recibe alrededor de una séptima parte de la hoja de estilos completa; el tamaño exacto depende de las clases que uses, porque cada componente trae las reglas compartidas de las que depende.

El comando también sirve con un bundler. Un proyecto cuyo bundler no ejecuta Tailwind, como un build con webpack, puede escribir la hoja de estilos entre sus fuentes, `--output src/stylekit.css`, e importar ese archivo donde importaría `@codenhub/styles`. Un proyecto Vite obtiene la misma hoja de estilos con el [plugin de Vite de frisket](./vite.md), sin comando que ejecutar ni archivo que importar, y un proyecto que usa Tailwind CSS v4 obtiene la misma reducción con el [punto de entrada de código fuente](./tailwind.md); ninguno de los dos necesita el comando.

Necesita Node.js 24 o posterior en la máquina que genera el CSS, sea tu portátil, un job de CI o un paso del despliegue, y no necesita Tailwind. Instala los dos paquetes como dependencias de desarrollo desde la raíz de tu proyecto; npm crea un `package.json` si no tienes uno:

```sh
npm install --save-dev @codenhub/styles frisket
```

Después enumera el source de este paquete en un archivo `frisket.config.mjs` en la raíz de tu proyecto:

```js
// frisket.config.mjs
import styles from "@codenhub/styles/frisket";

export default {
  sources: [styles()],
};
```

La hoja de estilos que escribe el comando es CSS simple, así que los servidores que sirven tu sitio no necesitan ni Node.js ni los paquetes. Añade el build a los scripts de tu `package.json`, donde el comando instalado está en el path con su nombre:

```json
{
  "scripts": {
    "build:css": "frisket build --content \"app/views/**/*.erb\" --output public/stylekit.css"
  }
}
```

Después ejecútalo desde la raíz de tu proyecto, donde encuentra `frisket.config.mjs`:

```sh
npm run build:css
```

Para ejecutarlo una sola vez sin un script, usa `npx frisket build --content "app/views/**/*.erb" --output public/stylekit.css`. Si todo va bien, el comando imprime una línea: la ruta absoluta que escribió y el tamaño del archivo en bytes:

```text
/home/you/shop/public/stylekit.css 24497 bytes
```

Enlaza ese archivo desde tu layout como cualquier hoja de estilos estática.

Cada ejemplo de abajo lee también los scripts que añaden clases en el navegador, como `.active` o `.indeterminate` en una [barra de progreso](../usage/feedback.md#mostrar-el-progreso), porque una clase que no nombra ningún archivo que lee el build se queda fuera. Quita ese `--content` si tus scripts no añaden ninguna, porque un glob que no coincide con nada hace fallar el build.

### Vistas de Rails

```json
"build:css": "frisket build --content \"app/views/**/*.erb\" --content \"app/helpers/**/*.rb\" --content \"app/javascript/**/*.js\" --output public/stylekit.css"
```

```erb
<%# app/views/layouts/application.html.erb %>
<link rel="stylesheet" href="/stylekit.css" />
```

### Vistas Blade de Laravel

```json
"build:css": "frisket build --content \"resources/views/**/*.blade.php\" --content \"resources/js/**/*.js\" --output public/css/stylekit.css"
```

```blade
{{-- resources/views/layouts/app.blade.php --}}
<link rel="stylesheet" href="{{ asset('css/stylekit.css') }}" />
```

### Plantillas de Django

Un proyecto Django guarda las plantillas en una carpeta `templates/` del proyecto, en la carpeta `templates/` de cada app, o en ambas. Pasa un `--content` por cada lugar donde estén las tuyas, y deja fuera los que no uses, porque un glob que no coincide con nada hace fallar el build:

```json
"build:css": "frisket build --content \"templates/**/*.html\" --content \"shop/templates/**/*.html\" --content \"static/js/**/*.js\" --output static/stylekit.css"
```

```django
{% load static %}
<link rel="stylesheet" href="{% static 'stylekit.css' %}" />
```

Escribe la salida en una carpeta incluida en `STATICFILES_DIRS`, aquí `static/`, para que `collectstatic` la recoja. La configuración de arriba solo incluye la carpeta del paquete, así que añade `BASE_DIR / "static"` a esa lista si tu proyecto aún no la tiene.

### Opciones

Las opciones del comando son las de frisket: `--content` (`-c`) indica los archivos que se leen, una vez por glob, `--output` (`-o`) la hoja de estilos que se escribe, `--config` otro archivo de configuración, y `--no-minify` escribe una declaración por línea, para leer la salida. Pon cada glob entre comillas, con `\"` dentro de un script de `package.json`, o tu shell lo expande a una lista de archivos antes de que el comando lo vea. [El comando de frisket](https://docs.codenhub.dev/frisket/command/) explica cada opción, cómo se lee un glob y cuándo el comando se niega a reemplazar un archivo existente. Una hoja de estilos que `chs build` escribió antes de 0.13.0 se reemplaza como una que escribió frisket, así que la ruta de salida puede quedarse igual.

`content` en el archivo de configuración enumera globs que el comando lee siempre, junto a los que añade `--content`, como describe [la configuración de frisket](https://docs.codenhub.dev/frisket/configuration/#content).

`styles()` acepta una opción, `aesthetics`, que añade [estéticas](../usage/aesthetics.md) después de las reglas propias del paquete: `neobrutalism`, `glass`, `pixel`, `chunky-tile`, `cyber` o `sketch`.

```js
// frisket.config.mjs
import styles from "@codenhub/styles/frisket";

export default {
  sources: [styles({ aesthetics: ["glass", "pixel"] })],
};
```

Las estéticas se piden explícitamente porque el build no puede saber por tus plantillas cuál quieres: cada una se añade cuando la pides, sin sus reglas para las clases que tus plantillas no usan, y no se incluye ninguna cuando no lo haces. Un nombre que el paquete no trae detiene el build con `cannot load frisket.config.mjs: unknown aesthetic "<name>"; choose from ...`, que nombra las que trae esta versión. Van en minúsculas y con guion, como `chunky-tile`.

### Lo que contiene la hoja de estilos

La salida empieza con el comentario de cabecera de frisket, `/*! frisket */`, y el orden de las capas de cascada. Después viene la parte de este paquete: el tema, sus design tokens como propiedades personalizadas de CSS, el reset, las reglas base de las que dependen todos los componentes y cuatro clases, las nombre o no un archivo: `.dark`, `.theme-dark` y `.theme-light`, que cambian el tema, y `.disabled`. Encima va cada clase de StyleKit que usan los archivos que lee el build, y cada [utilidad de Tailwind](#utilidades-de-tailwind) que nombran, y después cada estética que enumera `aesthetics`. Cualquier otra clase que un script añade en el navegador, como `.active` o `.indeterminate` en una barra de progreso, se conserva solo cuando la nombra un archivo que lee el build, así que pasa también tus scripts con un `--content`. La parte del paquete se construye a partir de la hoja de estilos completa, no de `/native`, así que no incluye los mapeos sin clases. Con frisket 0.3 o 0.4, un build cuyas plantillas nombran todas las clases escribe la hoja de estilos completa, byte a byte, después de la cabecera de frisket y el orden de las capas. frisket 0.5 y posteriores también eliminan las reglas de elementos y atributos que tus archivos nunca muestran, así que `[data-theme=dark]` desaparece cuando nada en tus archivos escribe `data-theme`, mientras `.theme-dark` se queda. Cuando un script fuera de tus archivos pone uno de esos atributos, como un selector de tema de otro paquete que pone `data-theme`, `data-contrast` o `data-motion` en `<html>`, nómbralo en el [`keep`](https://docs.codenhub.dev/frisket/configuration/#keep) de frisket en `frisket.config.mjs`, como en `keep: ["[data-theme]"]`.

### Cómo se encuentran las clases

El build no ejecuta tus plantillas. Lee cada archivo que coincide con tus globs de `--content`, recoge cada palabra que podría ser un nombre de clase y escribe las reglas de las palabras que son clases de StyleKit. frisket 0.3 y 0.4 leen cada archivo como texto simple, como Tailwind CSS lee el contenido. frisket 0.5 y posteriores leen cada archivo según su lenguaje, como describe [cómo encuentra frisket las clases](https://docs.codenhub.dev/frisket/finding-classes/): cuenta una clase en un atributo `class`, en una cadena de un script o en un archivo de un tipo que no lee por lenguaje, como un helper de Ruby o un archivo de texto, y no cuenta una en un comentario o en la prosa de una página.

Solo se leen los archivos con los que coinciden tus globs, así que una clase que solo añade un script, como en `bar.classList.add("indeterminate")`, se encuentra solo cuando el script es uno de ellos. Nombra tus scripts con su propio `--content`, como `app/javascript/**/*.js`.

Una clase tiene que aparecer en un archivo como una palabra completa. `class="btn primary"`, `class: "btn primary"` y `classes = ["btn", "primary"]` funcionan, y también una clase escrita antes o después de dos puntos, como en `class:primary={isPrimary}` de Svelte o en `btn: true` de un hash de Ruby. Una palabra que solo parece una clase también cuenta: una cadena o, con frisket 0.3 o 0.4, un comentario que dice "card" añade todas las reglas de la tarjeta a la hoja de estilos, lo que agranda el archivo y no cambia nada en la página.

Un nombre de clase que tu código arma al renderizar nunca aparece completo en ningún archivo, así que el build no puede encontrarlo. En `class="btn <%= @order.priority %>"`, `btn` se encuentra, pero la intención es lo que contenga `priority` al renderizar; si es `destructive`, el botón se renderiza sin su rojo. Hay dos salidas:

- **Escribe los nombres de clase completos.** Asigna cada valor a un nombre de clase completo en un archivo que el build lea, como `{ "urgent" => "destructive", "normal" => "neutral" }.fetch(@order.priority)` en un helper.
- **Enuméralos en un archivo de safelist.** Un archivo de texto simple con un nombre de clase por línea, añadido con su propio `--content`, como `--content config/stylekit-classes.txt`. Guárdalo junto al código que arma los nombres de clase, para que quien cambie uno vea el otro.

Algunos archivos con los que coincide un glob no se leen en busca de clases, porque cada uno nombra todas las clases del paquete y conservaría la hoja de estilos entera: un archivo que empieza con el comentario `/*! frisket */` de frisket, con el que empieza toda hoja de estilos que escribe el comando, así que dos builds sobre una misma carpeta nunca se leen entre sí, o con el comentario `/*! @codenhub/styles` del paquete, con el que empieza una hoja de estilos que escribió `chs build`; una lista de nombres de clase copiada de `dist/purge/classes.json` del paquete, que publicaron las versiones 0.9.0 a 0.11.0; una copia de cualquiera de sus tablas, `dist/utilities.json` y `dist/classes.json`, de cualquier versión; y un archivo idéntico, byte a byte, a uno que la versión instalada trae en `dist/`, como las copias que hacen `collectstatic` o Propshaft. Una copia de otra versión del paquete que no empieza con ninguno de los dos comentarios, como una estética o `theme.css` que un despliegue anterior dejó en `STATIC_ROOT`, sí se lee, así que limita tus globs a tus plantillas y scripts en lugar de la carpeta donde se recogen tus archivos estáticos.

### Variantes

Una clase de intención, presentación o modificador puede llevar uno de catorce prefijos, escritos como en Tailwind: `sm:`, `md:`, `lg:`, `xl:` y `2xl:` la aplican a partir de ese breakpoint, `hover:`, `focus:`, `focus-visible:`, `focus-within:`, `active:` y `disabled:` mientras el elemento está en ese estado, `group-hover:` mientras se pasa el cursor sobre un ancestro con la clase `group`, `motion-reduce:` cuando el movimiento está reducido, como describe [Accesibilidad](../accessibility.md) para el atributo `data-motion`, y `dark:` allí donde se aplica el tema oscuro, como describe [Temas → La variante dark:](../usage/theming.md#la-variante-dark). `md:lg` hace grande un botón a partir del breakpoint `md`, y `hover:primary` le da la intención primary al pasar el cursor:

```html
<button class="btn sm md:lg ghost hover:soft">Save</button>
```

Eso abarca las intenciones como `primary` y `destructive`, las clases de relleno y de borde como `soft` y `edged`, y los modificadores como `sm`, `lg`, `raised`, `pill`, `tight` y `ruled`. La clase `disabled` no lleva ninguno: es un estado en el que está el elemento, así que escríbelo como atributo o como clase. Las clases de componente como `btn` y `card`, y los helpers de texto y de layout, no llevan prefijo. Las [utilidades de Tailwind](#utilidades-de-tailwind) llevan los catorce, como en `md:flex`. `group` en sí no escribe nada: solo marca el elemento que lee `group-hover:`, como en Tailwind:

```html
<a class="card group" href="/docs">Docs <span class="invisible group-hover:visible">→</span></a>
```

Cada prefijo es una copia fija de esas clases, incluida en el paquete, así que la lista recoge los más comunes y no todos los de Tailwind. El paquete no apila prefijos, como en `md:hover:primary`, ni ofrece otros, como `print:` o `peer-hover:`. Una clase así no recibe estilo, y el elemento se renderiza sin ella.

### Utilidades de Tailwind

El build también escribe las utilidades de layout, espaciado, tamaño y tipografía de Tailwind CSS que nombran tus archivos, con los nombres y los valores de Tailwind, así que el mismo marcado se ve igual en un proyecto que ejecuta Tailwind. `mt-4` es `margin-top: calc(var(--spacing) * 4)`, 1rem, y sigue el token `--spacing` como los componentes:

```html
<div class="flex flex-col gap-4 md:flex-row">
  <div class="card p-6 max-w-md mx-auto">…</div>
</div>
```

Son una lista fija, no todo Tailwind:

- **Display y layout:** `block`, `inline-block`, `inline`, `flex`, `inline-flex`, `grid`, `inline-grid`, `contents`, `flow-root`, `table`, `hidden`, `visible` y `invisible`; `flex-row`, `flex-col` y sus formas `-reverse`, `flex-wrap`, `flex-wrap-reverse`, `flex-nowrap`, `flex-1`, `flex-auto`, `flex-initial`, `flex-none`, `grow`, `grow-0`, `shrink`, `shrink-0`, y de `order-1` a `order-12` con `order-first`, `order-last` y `order-none`; de `grid-cols-1` a `grid-cols-12` y de `grid-rows-1` a `grid-rows-12`, cada uno con `-none`, de `col-span-1` a `col-span-12` y de `row-span-1` a `row-span-12`, cada uno con `-full`, `col-start-*`, `col-end-*`, `row-start-*` y `row-end-*` del 1 al 13 y `auto`, y `grid-flow-row`, `grid-flow-col` y sus formas `-dense`.
- **Alineación:** `items-*`, `justify-*`, `justify-items-*`, `justify-self-*`, `self-*`, `content-*` y `place-*`, con las palabras clave de Tailwind, formas `-safe` incluidas.
- **Espaciado y tamaño:** padding (`p-*`, `px-*`, `pt-*` y los demás lados), margin (`m-*`, `mx-*`, `mt-*` y los demás lados), `gap-*`, `gap-x-*`, `gap-y-*`, los desplazamientos `inset-*`, `top-*`, `right-*`, `bottom-*` y `left-*`, `w-*`, `h-*`, `size-*`, `min-w-*`, `min-h-*`, `max-w-*` y `max-h-*`, y `basis-*`. Cada uno lleva los pasos del 0 al 12, con las mitades 0.5, 1.5, 2.5 y 3.5, como en `px-1.5`, luego 14, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60, 64, 72, 80 y 96, y `px`. Los desplazamientos, los tamaños y `basis-*` también llevan las fracciones 1/2, 1/3, 2/3, 1/4 y 3/4, como en `w-1/2` e `inset-x-1/4`. Margin, los desplazamientos y `basis-*` también llevan `auto`, como en `mx-auto`, y `basis-*` lleva `full`. `w-*` y `h-*` también llevan `full`, `auto`, `screen`, `fit`, `min` y `max`, como en `w-full` y `w-fit`, `size-*` lleva `full`, `auto`, `fit`, `min` y `max`, `h-dvh` y `min-h-dvh` llevan el viewport dinámico, están `min-w-full`, `min-h-full` y `min-h-screen`, y `max-w-full`, `max-w-none`, `max-w-prose`, `max-h-full` y `max-h-screen`.
- **Posición y overflow:** `static`, `relative`, `absolute`, `fixed`, `sticky`, `z-0`, `z-10`, `z-20`, `z-30`, `z-40`, `z-50` y `z-auto`, y `overflow-*`, `overflow-x-*` y `overflow-y-*`.
- **Tipografía:** `text-left`, `text-center`, `text-right`, `text-justify`, `text-start`, `text-end`, los tamaños de `text-xs` a `text-9xl`, `font-sans`, `font-serif`, `font-mono`, los pesos de `font-thin` a `font-black`, `leading-*` y `tracking-*` con los nombres de Tailwind, como `leading-tight` y `leading-none`, de `max-w-3xs` a `max-w-7xl`, `underline`, `no-underline`, `italic`, `not-italic`, `uppercase`, `lowercase`, `capitalize`, `normal-case`, `truncate`, y `whitespace-normal`, `whitespace-nowrap`, `whitespace-pre`, `whitespace-pre-line`, `whitespace-pre-wrap` y `whitespace-break-spaces`.
- **Márgenes y desplazamientos negativos:** cada paso de margin y de desplazamiento salvo el 0 con un signo menos, como en `-mt-4` y `-mx-px`, y las fracciones de los desplazamientos, como en `-top-1/2`.
- **Relación de aspecto y cursor:** `aspect-auto`, `aspect-square` y `aspect-video`, y `cursor-*` con cada una de las palabras clave de Tailwind, como `cursor-pointer`, `cursor-not-allowed` y `cursor-grab`.

Una utilidad que lee un valor del tema que el paquete no declara, como `--container-md` para `max-w-md`, trae ese valor, y solo se escriben los valores que leen tus utilidades. Las utilidades van en la capa `utilities` donde Tailwind las ordena entre las reglas del propio paquete, así que `class="btn mt-4"` se resuelve como en un proyecto que compila el [punto de entrada de código fuente](./tailwind.md).

Lo demás no recibe estilo, y el elemento se renderiza sin ello: las utilidades de color y de borde, como `text-red-500` y `border-2`, porque el color es de las [clases de intención y de presentación](../concepts.md#intención-qué-color); un paso fuera de la lista, como `mt-13`; un paso negativo en cualquier cosa salvo margin y los desplazamientos, como `-translate-x-4`; un valor arbitrario, como `mt-[13px]`; otro decimal, como `mt-4.5`; otra fracción, o una en el espaciado, como `w-1/5` o `p-1/2`; y los prefijos apilados, como `md:hover:flex`.

### Lo que no hace

- **No incluye todo Tailwind.** Solo se escriben las [utilidades de arriba](#utilidades-de-tailwind). Para el layout, los propios [helpers de layout](../usage/content-and-layout.md) de StyleKit están en el build como cualquier otra clase. Un proyecto que quiere el resto de las utilidades de Tailwind, sus demás variantes o prefijos apilados ejecuta Tailwind por su cuenta e importa el [punto de entrada de código fuente](./tailwind.md), que da las tres cosas.
- **No tiene modo watch.** Genera una vez y termina. Vuelve a ejecutarlo después de cambiar una plantilla, desde un script o desde un observador de archivos que ya tengan tu framework o tu editor. Una clase que la hoja de estilos todavía no tiene deja su elemento sin estilo hasta el siguiente build.
- **No admite un tema propio.** No puedes añadir tus propios valores de `@theme`, definiciones de `@utility` ni plugins de Tailwind. Para cambiar el aspecto, sobrescribe las propiedades personalizadas en una hoja de estilos tuya cargada después de esta, como describe [Personalización](../usage/customizing.md). Esa hoja de estilos puede pasar por el mismo build, como un source `css(file)` junto a `styles()`, como describe [la configuración de frisket](https://docs.codenhub.dev/frisket/configuration/#a-stylesheet-of-your-own-cssfile).

### En un despliegue

Genera la hoja de estilos antes del paso que recoge o añade huella a tus assets, como `rails assets:precompile`, `php artisan optimize` o `python manage.py collectstatic`. Puedes hacer commit de la salida, de modo que los servidores no necesitan Node.js en absoluto, a cambio de un archivo generado que alguien tiene que acordarse de regenerar; o generarla en el despliegue, de modo que la máquina de build necesita Node.js 24 o posterior.

Fija las versiones. Por debajo de 1.0 una versión menor puede renombrar o eliminar una clase, así que el mismo comando puede escribir otra hoja de estilos con una versión más nueva. La salida no depende de nada más que de las versiones de los dos paquetes, de tu configuración y de tus plantillas, así que haz commit de `package.json` y del lockfile que escribe npm, e instala con `npm ci` en la máquina de build, para que cada build use las versiones que probaste.

### Cuando el build falla

Cada fallo imprime una línea que empieza por `frisket:` en la salida de error estándar y termina con estado 1, sin escribir el archivo de salida, así que un script de despliegue se detiene en lugar de publicar una hoja de estilos desactualizada o vacía. La línea dice qué salió mal y qué hacer, y [el comando de frisket](https://docs.codenhub.dev/frisket/command/#errors) los enumera todos. Dos vienen de este paquete:

- **`cannot load frisket.config.mjs: unknown aesthetic "<name>"; choose from ...`.** Elige uno de los nombres de la lista.
- **`frisket.config.mjs: source 1 is not a source; it needs a name, isClass, and css.`** La configuración enumera `styles` donde se quería `styles()`. Llámalo.

## Migrar desde `chs build`

Hasta 0.12.0, el paquete traía su propio comando, `chs build`. 0.13.0 lo elimina: `frisket build` hace el mismo trabajo con el source de este paquete, y con los sources de otros paquetes a su lado. Para migrar un proyecto:

1. Instala frisket: `npm install --save-dev frisket`.
2. Escribe el `frisket.config.mjs` de arriba. Pasa cada `--aesthetic <name>` a `styles({ aesthetics: [...] })`.
3. En cada script, reemplaza `chs build` por `frisket build` y quita los flags `--aesthetic`. `--content`, `-c`, `--output`, `-o` y `--no-minify` conservan su significado.

La ruta de salida puede quedarse igual: `frisket build` reemplaza una hoja de estilos que escribió `chs build`. La hoja de estilos nueva empieza con la cabecera de frisket y el orden de las capas, y después contiene las mismas reglas que antes.

## Comprobar que funciona

Renderiza un elemento con estilo, como en [Integración → Comprobar que funciona](./index.md#comprobar-que-funciona):

```html
<button class="btn primary">Save changes</button>
```

Un botón redondeado relleno con el color principal significa que la hoja de estilos se ha cargado. Si el botón se ve como el predeterminado del navegador, abre el panel de red del navegador: un `404` en la hoja de estilos significa que la ruta o la configuración de archivos estáticos es incorrecta.

## Siguiente paso

Vuelve al camino principal: [Construir una pantalla](../concepts.md) añade la primera tarjeta y el primer formulario a la página de ajustes. [Configuración inicial → Todos los puntos de entrada](../setup.md#todos-los-puntos-de-entrada) enumera todas las demás hojas de estilos que puedes importar.
