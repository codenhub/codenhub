---
title: Configuración
description: El archivo de configuración, los sources, content, keep, languages y output que enumera, y css(file) para una hoja de estilos propia.
order: 1
source: d43501ad22e068ceffaae711e5bd47b0a520757c
---

# Configuración

Todas las vías leen la misma configuración: qué sources participan y, opcionalmente, qué archivos adicionales leer en busca de clases. Esta página cubre dónde vive, qué contiene y cómo una hoja de estilos propia se convierte en un source. Nada participa por estar instalado; un build escribe solo para los sources que enumeras. `frisket` no sale a buscar trabajo.

## El archivo de configuración

El comando lee el primero que encuentra de `frisket.config.js`, `frisket.config.mjs`, `frisket.config.ts` y `frisket.config.mts` en la carpeta en la que lo ejecutas, o el archivo que nombra `--config`. El archivo es un módulo ES cuyo export por defecto es la configuración:

```js
// frisket.config.mjs
export default {
  sources: ["./src/widgets.css"],
  content: ["../shared/templates/**/*.html"],
};
```

Llámalo `.mjs` salvo que tu `package.json` defina `"type": "module"`, en cuyo caso `.js` también funciona. Lo carga Node.js, así que puede importar cualquier cosa que pueda importar tu proyecto: el source de un paquete, una familia de iconos, un helper propio. Un archivo que no se puede cargar detiene el build con `cannot load frisket.config.mjs:` y el motivo que da Node.js.

Una configuración en TypeScript, `frisket.config.ts` o `.mts`, se carga igual: Node.js elimina sus tipos y ejecuta el resto, como hace con cualquier archivo `.ts` desde Node.js 23.6. Node.js solo elimina tipos, así que el archivo no puede usar lo que TypeScript compila a código, como un `enum` o un `namespace`. Envuelve la configuración en `defineConfig` para que tu editor la compruebe y complete sus claves, tanto en un archivo `.ts` como en uno `.mjs`:

```ts
// frisket.config.ts
import { defineConfig } from "frisket";

export default defineConfig({
  sources: ["./src/widgets.css"],
  content: ["templates/**/*.html"],
});
```

`defineConfig` devuelve la configuración tal como la recibe; no cambia nada en tiempo de ejecución. Vite exporta su propio `defineConfig`, así que, en un archivo que necesita los dos, importa uno con otro nombre, como en `import { defineConfig as frisketConfig } from "frisket"`.

Sin un editor vigilando, el build comprueba las claves por su cuenta. Una clave que `frisket` no conoce detiene todas las vías, en lugar de ignorarse: de lo contrario, `keeps: [".show"]` no conservaría nada, y la primera señal sería un menú desplegable que nunca se abre. El mensaje nombra la clave y, cuando hay una parecida, la clave que probablemente querías:

```text
frisket.config.mjs: unknown key "keeps"; did you mean "keep"?
```

Los plugins reciben el mismo objeto como argumento. Guárdalo en el archivo de configuración e impórtalo, para que el comando y el plugin nunca discrepen:

```js
// vite.config.mjs
import frisket from "frisket/vite";
import { defineConfig } from "vite";

import config from "./frisket.config.mjs";

export default defineConfig({ plugins: [frisket(config)] });
```

O escríbelo en línea, como en `frisket({ sources: ["./src/widgets.css"] })`. Un proyecto que solo usa un plugin no necesita ningún archivo de configuración.

Para el comando, el archivo también puede exportar una lista de configuraciones, una por cada hoja de estilos que escribir, como muestra [Varias hojas de estilos](#varias-hojas-de-estilos).

## `sources`

`sources` enumera las entradas, en el orden en que se escribe su CSS: una hoja de estilos por su ruta, o el source de un paquete. El comando y los plugins pueden prescindir de él, como explica [Sin sources](#sin-sources); `build()`, `frisket/browser` y cada configuración de una [lista](#varias-hojas-de-estilos) necesitan al menos uno.

```js
import icons from "@codenhub/icons/frisket";
import lucide from "@codenhub/icons/data/lucide";
import styles from "@codenhub/styles/frisket";

export default {
  sources: [styles(), icons({ defaultPrefix: "lucide", families: [lucide] }), "./src/app.css"],
};
```

El source de cada paquete recibe las opciones propias de ese paquete: `styles()` recibe `aesthetics`, e `icons()` recibe `families`, `defaultPrefix`, `prefix`, `strokeWidth`, `injectBase` y `attribution`. La documentación de esos paquetes explica cada una; `frisket` no les pasa nada y no conoce ninguno de sus nombres.

El orden importa solo donde el CSS acaba en un solo archivo, como en la hoja de estilos que escribe el comando. Los paquetes de este repositorio escriben en capas de cascada, así que su orden en el archivo no cambia el peso de ninguna regla. Una hoja de estilos propia que no usa capas gana a las reglas en capas sea cual sea su lugar, y entre reglas sin capa gana la posterior, como en cualquier CSS.

Una palabra que dos sources reclaman como clase va a los dos, así que cada uno escribe sus reglas para ella.

### Sin sources

Con `sources` ausente o vacío, se recortan las hojas de estilos propias de tu proyecto, y las de los paquetes se dejan como están.

- **El comando** recorta cada hoja de estilos nombrada en su línea de comandos, como en `frisket build src/app.css`, y conserva sus imports. Con [`bundle`](#bundle), también recorta cada archivo `.css` al que esos imports llegan por una ruta, como `./base.css`, fuera de `node_modules`, justo donde estaba su import, y en cada build, así que `--watch` detecta un import nuevo. La hoja de estilos de un paquete, importada por su nombre, como `bootstrap`, se escribe entera, aunque un workspace la enlace desde otra carpeta. Si tampoco se nombra ninguna hoja de estilos, genera cada hoja de estilos del proyecto que enlazan tus páginas, en la carpeta que nombra `-o`, como muestra [El comando](./command.md), y cuando ninguna página enlaza una, falla nombrando la hoja de estilos que hay que indicar y `--bundle`.
- **Los plugins** enumeran cada archivo `.css` del proyecto cuando arrancan, bajo la raíz de Vite, o bajo el directorio de trabajo en PostCSS, y recortan cada uno al que llega un import, o que PostCSS procesa, justo donde estaba. El plugin de Vite deja fuera de esa lista la salida del build y la carpeta de caché de Vite, así que nunca enumera una hoja de estilos que escribió un build. Una hoja de estilos Sass, Less o Stylus no es uno de ellos, ya que solo se enumeran por ti los archivos `.css`: se publica entera hasta que la enumeras en `sources`, como muestra [Una hoja de estilos Sass, Less o Stylus](#una-hoja-de-estilos-sass-less-o-stylus). Un archivo `.css` al que nada llega se deja como está, sin ninguna advertencia. Una hoja de estilos que añades mientras corre el servidor de desarrollo se publica entera hasta que lo vuelves a arrancar. Cuando el build no recortó ninguna, el plugin lo dice en una línea, como muestra [Solución de problemas](./troubleshooting.md#un-build-dice-que-no-se-recortó-nada).

La hoja de estilos de un paquete se recorta solo cuando la enumeras. Sus clases suelen escribirlas sus propios scripts dentro de `node_modules`, que ninguna vía lee, como pasa con las de un selector de fechas, así que recortarla sin que lo pidas rompería sus widgets en el primer build.

## `content`

`content` enumera archivos adicionales que leer en busca de clases, como rutas o globs. Es para `frisket` lo que `@source` es para Tailwind CSS: dónde buscar nombres de clase. `sources`, pese al nombre, es otra cosa: las hojas de estilos y los paquetes a partir de los que se escribe CSS. `content` es opcional, y lo que añade depende de la vía:

- **El comando** lee solo los archivos que nombran `content` y su opción `--content`. Sin ninguna entrada en ninguno de los dos lugares, o solo con entradas `!`, lee en su lugar el proyecto, como hacen los plugins, desde la carpeta en la que se ejecuta. Nombrar archivos reemplaza ese recorrido en lugar de sumarse a él.
- **Los plugins** ya leen todos los archivos del proyecto: bajo la raíz de Vite, o bajo el directorio de trabajo en PostCSS. `content` añade archivos fuera de ella, como una carpeta de plantillas compartida por varias apps en un monorepo, o una librería de componentes enlazada desde otra carpeta.

```js
export default {
  sources: [css("./src/widgets.css")],
  content: ["../shared/templates/**/*.html", "node_modules/@acme/ui/dist/**/*.js"],
};
```

Una entrada es primero una ruta literal: un archivo cuyo nombre parece un glob, como el archivo de una ruta llamado `[slug].astro`, se lee como ese archivo cuando existe. Si no, es un glob, donde `*` coincide dentro de una carpeta y `**` a través de carpetas. Un comodín nunca entra en `node_modules` salvo que la entrada nombre esa carpeta, como hace la segunda entrada de arriba, porque las páginas de demostración de una dependencia conservarían clases que tus páginas nunca usan.

Una entrada se lee relativa a la carpeta en la que se ejecuta el comando o, en los plugins, relativa a la raíz de Vite o al directorio de trabajo. Una entrada que no coincide con ningún archivo detiene el build o el arranque del servidor, nombrando la entrada, en lugar de publicar una hoja de estilos sin sus clases. [Solución de problemas](./troubleshooting.md#una-entrada-de-content-no-coincide-con-ningún-archivo) tiene cada motivo que da y su solución.

### Dejar archivos fuera

Una entrada que empieza por `!` deja fuera cada archivo con el que coincide su glob, en todas las vías: los archivos que los plugins encuentran en el proyecto y los que nombran las demás entradas. Las stories, las pruebas y los fixtures nombran clases que ninguna página usa, y sus reglas se publican hasta que se dejan fuera. Una story existe para mostrar cada variante, que es justo lo que un recortador no debería contar:

```js
export default {
  sources: ["./src/app.css"],
  content: ["!**/*.stories.*", "!**/*.{test,spec}.*", "!src/fixtures/**"],
};
```

El glob se compara con la ruta de cada archivo desde la carpeta desde la que se leen las entradas, así que `!src/fixtures/**` deja fuera esa carpeta del proyecto y `!**/*.stories.*` cada story que contiene. El orden de las entradas no importa, y ninguna entrada recupera un archivo que deja fuera una entrada `!`. `*` y `**` no coinciden con un nombre que empieza por un punto, igual que en las demás entradas.

Una entrada `!` no nombra ningún archivo que leer, así que, con solo entradas `!`, el comando lee el proyecto, como los plugins, y deja fuera los archivos que coinciden con ellas. Una entrada cuyos archivos deja fuera, todos, una entrada `!` falla, nombrándola, igual que una entrada `!` que nombra una carpeta, ya que un glob nombra archivos: escribe `!stories/**`, no `!stories`. Una entrada `!` que no coincide con ningún archivo no es un problema, así que un mismo archivo de configuración sirve para proyectos que todavía no tienen stories. En la línea de comandos, pon una entrada `!` entre comillas simples, como en `-c '!**/*.stories.*'`, porque un Bash o un Zsh interactivo lee `!` dentro de comillas dobles como su historial.

`content` tiene que ser un array de cadenas, y ninguna puede estar vacía; cualquier otra cosa falla, y el error de un plugin muestra la forma correcta. Un `!` sin glob detrás, o un segundo `!`, también falla.

## `keep`

`keep` nombra lo que se trata como encontrado aunque ningún archivo lo muestre, para el marcado que `frisket` no puede leer: un componente dentro de `node_modules`, HTML de un CMS o de una base de datos, o un atributo que pone un script de otro paquete, como el `data-theme` de un selector de tema. Es opcional, y todas las vías lo leen. Son los nombres que `frisket` acepta bajo tu palabra.

```js
export default {
  sources: [css("./src/widgets.css")],
  keep: ["table", ".prose", "#app", "[data-theme]"],
};
```

Cada entrada es un nombre, escrito como lo escribe un selector: un elemento (`table`), una clase (`.prose`), un id (`#app`) o un atributo (`[data-theme]`, sin valor). Un escape se lee como en un selector, así que `".md\\:flex"` conserva la clase `md:flex`, y los elementos y los atributos no distinguen mayúsculas de minúsculas. Una entrada conserva cada regla a la que solo le faltaba ella, así que `table` conserva `table { … }`, `table td { … }` cuando un archivo muestra `td`, y cualquier otra regla que la falta de `table` habría eliminado. Una clase va al source que la reclama, igual que una clase que nombra un archivo.

Para una clase armada en tiempo de ejecución, da entre llaves las partes que varían:

```js
export default {
  sources: [css("./src/widgets.css")],
  keep: [".btn-{primary,danger}", ".col-{1..12}", ".gap-{x,y}-{0..4}"],
};
```

Eso da los dos botones, las doce columnas y diez gaps, de `gap-x-0` a `gap-y-4`. Cada nombre va a los sources igual que si lo hubieras escrito completo, así que esto también funciona con los sources de paquetes. Los rangos admiten enteros, cuentan en cualquier dirección, conservan los ceros a la izquierda (`{03..01}`) y admiten un paso como tercer número, como en `".w-{100..900..100}"` o `".w-{900..100..100}"`. Una lista puede contener otro par de llaves, como en `".btn-{plain,tone-{1..3}}"`, y una opción vacía, como en `".btn{,-lg}"`, da `btn` y `btn-lg`. Escribe `"\\{"`, `"\\}"` y `"\\,"` para una llave o una coma literal en un nombre. Las llaves sin cerrar o vacías, un paso que es cero o no es un número entero, o más de 10 000 nombres de una sola entrada detienen el build y nombran la entrada.

Para el marcado escrito en algún lugar que no puedes enumerar, como un artículo que un CMS pone dentro de `<div class="prose">`, pon ` *` después del nombre para conservar todo lo que hay dentro:

```js
export default {
  sources: [css("./src/widgets.css")],
  keep: [".prose *"],
};
```

Eso conserva `.prose` y cada regla en la que le sigue un espacio o `>`, venga lo que venga después: `.prose h2`, `.prose > ul li` y `.prose a.footnote` se quedan. Un `+` o un `~` detrás se juzga como siempre, porque un hermano no está dentro, así que `.prose + .aside` sigue necesitando que un archivo muestre `aside`. Lo que va antes, como `.dark` en `.dark .prose h2`, también se juzga como siempre. También funciona con un elemento, un id o un atributo, como en `"article *"`, y con llaves. Un source de paquete escribe solo las clases por las que se le pregunta, así que solo se le pregunta por `prose`: nombra las clases que escribe dentro completas o con llaves, mientras que los elementos, los ids y los atributos de dentro se conservan para todos los sources.

Una entrada también puede ser una expresión regular, para los nombres que un script añade en tiempo de ejecución, como `.modal-backdrop` y `.collapsing` de Bootstrap:

```js
export default {
  sources: [css("./vendor/bootstrap.css")],
  keep: [/^modal-/, /^collaps/],
};
```

Un patrón se prueba contra cada nombre desnudo, sin `.`, `#` ni `[ ]`, en todos los roles: `/^modal-/` conserva por igual la clase `modal-open`, el id `modal-root` y el atributo `modal-x`. Conserva las clases de una hoja de estilos [`css(file)`](#una-hoja-de-estilos-propia-cssfile). Un source de paquete reclama las palabras por las que se le pregunta sin enumerar lo que puede escribir, así que nombra sus clases completas o con llaves. Los flags `g` e `y` del patrón se ignoran.

Una propiedad personalizada, como `"--brand"`, la protege de [`dropUnreferenced`](#dropunreferenced), y un patrón también protege ahí cada propiedad personalizada, nombre de keyframes y familia tipográfica con la que coincide. Una palabra simple, como `"spin"`, conserva los `@keyframes` y la familia de `@font-face` con ese nombre, como hace la palabra en un archivo. Una clase, como `".spin"`, no: las reglas que conserva ya conservan los keyframes con los que animan.

`keep` tiene que ser un array de esos nombres y patrones. Un selector completo, como `"table td"` o `".prose > *"`, o un atributo con valor, como `"[data-theme=dark]"`, falla nombrando la entrada.

El comando recibe más entradas con [`--keep`](./command.md#opciones), como en `frisket build --keep .show --keep ".col-{1..12}"`, y las añade a esta lista. Un patrón solo se puede escribir aquí.

### Conservar una regla desde su hoja de estilos

Una regla que solo usa un script puede conservarse donde está escrita, junto a su motivo, en lugar de en `keep`. Así, la próxima persona que ordene la hoja de estilos ve por qué se queda la regla antes de borrarla por no usarse. En una hoja de estilos [`css(file)`](#una-hoja-de-estilos-propia-cssfile), pon `/* frisket keep */` antes de la regla, o `/* frisket keep start */` y `/* frisket keep end */` alrededor de varias:

```css
/* frisket keep */
.tooltip.show {
  opacity: 1;
}

/* frisket keep start */
.toast.showing {
  opacity: 0.5;
}
.toast.hiding {
  opacity: 0;
}
/* frisket keep end */
```

- `/* frisket keep */` conserva entera la regla o la at-rule que le sigue, con cada selector de su lista y cada regla anidada en ella, así que también conserva un bloque `@media` entero. Entre el comentario y la regla solo puede haber espacios en blanco y otros comentarios.
- `/* frisket keep start */` y `/* frisket keep end */` conservan cada regla y cada at-rule que hay entre ellos, en el nivel en el que están: dentro de un bloque `@media` o de una regla, los dos van dentro. Un inicio sin final conserva todo lo que le sigue hasta el final de su bloque, y un final sin inicio no hace nada; el build continúa y lo dice, como muestra [Solución de problemas](./troubleshooting.md#a-un-comentario-keep-le-falta-el-inicio-o-el-final).
- El texto del comentario, sin los espacios de los extremos, tiene que ser exactamente `frisket keep`, `frisket keep start` o `frisket keep end`. Cualquier otro texto, como `frisket: keep` o `FRISKET KEEP`, es un comentario normal.
- Solo las hojas de estilos `css(file)` se leen en busca de estos comentarios. Un source de paquete escribe su propio CSS para las clases por las que se le pregunta.
- Lo que lee una regla conservada, sus propiedades personalizadas, sus keyframes y sus fuentes, sigue sujeto a [`dropUnreferenced`](#dropunreferenced), como en cualquier regla que se queda.
- [`frisket why`](./command.md#por-qué-una-regla-se-quedó-o-se-fue) nombra el comentario y su línea como el motivo por el que se quedó la regla. El [informe](#report) enumera lo que se eliminó, así que una regla conservada no está en él.

[Frameworks de CSS](./frameworks/index.md) enumera, para Bootstrap y Bulma, los nombres que añaden sus scripts y a los que da estilo la hoja de estilos del framework, y qué componentes se probaron en un navegador.

## `languages`

`languages` dice cómo leer los archivos cuyo nombre termina de cierta manera, para un lenguaje de plantillas que `frisket` no conoce o que lee de otra forma de la que necesitas. Es opcional, y todas las vías lo leen.

```js
export default {
  sources: [css("./src/widgets.css")],
  languages: { ".tpl": "HTML", ".dat": "words", ".pug": readPug },
};
```

Cada clave es una terminación de nombre de archivo, en minúsculas y con su punto, como `".tpl"` o `".page.tpl"`; el nombre de un archivo coincide con ella sin importar las mayúsculas y minúsculas. Cada valor es uno de estos:

- **Un lenguaje que `frisket` lee**, por su nombre: `HTML`, `PHP`, `Blade`, `ERB`, `EJS`, `Jinja`, `Razor`, `Mustache`, `JSP`, `Go`, `EEx`, `HEEx`, `Nunjucks`, `Twig`, `Liquid`, `Handlebars`, `Vue`, `Svelte`, `Astro`, `JavaScript`, `TypeScript`, `Markdown` o `MDX`, escrito con esas mayúsculas y minúsculas. `".tpl": "HTML"` lee un archivo `.tpl` como HTML.
- **`"words"`**, que lee cada palabra en todos los roles, como describe [Cómo se encuentran las clases](./finding-classes.md#cada-archivo-según-su-lenguaje) para un archivo sin lenguaje.
- **Un lector propio**: una función que recibe el texto del archivo y su nombre, y devuelve, o resuelve a, lo que muestra el archivo, como muestra [Un lenguaje propio](./finding-classes.md#un-lenguaje-propio) para Pug.

```ts
type Reader = (text: string, file: string) => ReaderResult | Promise<ReaderResult>;

interface ReaderResult {
  classes: string[]; // texto en el rol de clase, como el valor de un atributo class: "btn btn-primary"
  elements: string[]; // nombres de etiqueta, como "table"
  ids: string[]; // ids, como "main"
  attributes: string[]; // nombres de atributo, como "data-state"
}
```

Cada palabra de `classes` que reclama un source se conserva, leída por sus partes como las palabras de un valor `class`. Los nombres de elemento se toman en minúsculas. `frisket` exporta los dos tipos, como en `import type { Reader } from "frisket"`.

La terminación más larga que coincide con el nombre de un archivo decide cómo se lee, la hayas dado tú o la conozca `frisket`: con `".php": "words"`, `card.blade.php` sigue siendo Blade, y `".html": "words"` ocupa el lugar del `.html` propio de `frisket`.

Una clave que no es una terminación, como `"tpl"` o `".TPL"`, o un valor que no nombra ningún lenguaje, falla nombrando la entrada. Un lector que lanza una excepción o rechaza, o que devuelve cualquier cosa que no sean cuatro listas de cadenas, hace fallar el build nombrando el archivo y la terminación, como en `cannot read "views/page.pug" with the reader for ".pug": …`, con el mensaje propio del lector.

## `dropUnreferenced`

`dropUnreferenced: true` también elimina las propiedades personalizadas y las reglas `@property`, `@keyframes` y `@font-face` que nada lee. Está desactivado por defecto, y todas las vías lo leen.

```js
export default {
  sources: [css("./vendor/bootstrap.css")],
  dropUnreferenced: true,
};
```

Uno se queda cuando un archivo del proyecto lo menciona, o lo lee un CSS que se queda: `var(--brand)` o el nombre `--brand` en cualquier lugar conservan `--brand`, y la palabra `spin` conserva `@keyframes spin`, igual que una `.loader { animation: spin 1s }` conservada. Lo que se queda lee a su vez, así que `--brand: var(--blue-600)` conserva `--blue-600`. Las hojas de estilos propias del proyecto y los bloques `<style>` cuentan, para esto y no para las clases, y el [`@compose`](./composing.md) de una hoja de estilos cuenta como las reglas en las que se convierte; además, el CSS de todos los sources se juzga en conjunto, así que se queda un token que un source declara y otro lee.

Lo que lee un token puede estar fuera de la vista: una hoja de estilos en `node_modules`, el estilo en línea de un CMS o un nombre que arma un script, como `` `--${tone}` ``. Nombra esos en `keep`, como `"--tone-info"` o `/^--tone-/`, un nombre de keyframes o una familia tipográfica como palabra simple, como `"spin"`, o deja la opción desactivada. Una familia de varias palabras necesita cada una, como `"fira", "code"` para `"Fira Code"`, o un patrón, como `/^Fira Code$/`.

Una lista elimina solo los tipos que nombra, y conserva cada regla de los demás: `"property"` para las propiedades personalizadas y las reglas `@property`, `"keyframes"` para `@keyframes` y `"font-face"` para `@font-face`, los mismos nombres que el [informe](#report) da a cada `kind`. Un proyecto cuyo script arma nombres de tokens pero cuyas animaciones están todas en sus archivos elimina solo esos:

```js
export default {
  sources: [css("./vendor/bootstrap.css")],
  dropUnreferenced: ["keyframes", "font-face"],
};
```

No hay `"all"`: `true` elimina todos los tipos. `dropUnreferenced` tiene que ser `true`, `false` o una lista de al menos un tipo, cada uno nombrado una sola vez.

## `report`

`report` nombra un archivo JSON en el que escribir lo que eliminó un build, y por qué, para que "¿adónde fue mi regla?" tenga respuesta. Es opcional, relativo a la carpeta en la que se ejecuta el comando, a la raíz de Vite o al directorio de trabajo en PostCSS, y las carpetas que faltan se crean. El `--report` del comando ocupa su lugar.

```json
{
  "frisket": "report",
  "summary": "Dropped 2 selectors and 1 custom property.",
  "selectors": [
    { "source": "./vendor/bootstrap.css", "selector": ".modal-backdrop", "missing": [".modal-backdrop"] },
    { "source": "./vendor/bootstrap.css", "selector": "table td", "missing": ["table", "td"] }
  ],
  "unreferenced": [{ "kind": "property", "name": "--bs-gutter-y" }]
}
```

- **`selectors`** enumera cada selector eliminado, tal como lo escribe la hoja de estilos, con cada nombre que contiene y que ningún archivo muestra: una clase como `.name`, un elemento como `name`, un id como `#name` y un atributo como `[name]`. A un selector que nunca puede coincidir, como `.btn:not(.btn)`, no le falta ninguno. Una lista de selectores pierde solo los selectores que no pueden coincidir, así que una regla puede aparecer aquí y seguir en pie con el resto de su lista. El nombre que hay que añadir a `keep`, o a un archivo, está en `missing`.
- **`unreferenced`** enumera lo que eliminó [`dropUnreferenced`](#dropunreferenced), con cada `kind` igual a `property`, `keyframes` o `font-face`.

Un source de paquete, como `@codenhub/styles`, escribe solo las clases por las que se le preguntó, así que las clases que nunca escribió no aparecen; sí aparecen las reglas que `frisket` recorta de lo que escribió. El plugin de Vite vuelve a escribir el informe después de cada rebuild en el servidor de desarrollo, y el plugin de PostCSS después de cada hoja de estilos que cambia. Ninguna vía vuelve a leer un informe en busca de los nombres que enumera, dondequiera que se escriba. Un build reemplaza un informe anterior, o un archivo vacío, y rechaza cualquier otro, así que un `report` que nombra una página por error falla en lugar de sobrescribirla. `build()` no escribe ningún archivo de informe, y en su lugar devuelve el informe, como muestra [Desde código](./command.md#desde-código-build).

## `output`

`output` nombra la hoja de estilos que escribe `frisket build`, relativa a la carpeta en la que se ejecuta. Es opcional: el `--output` del comando ocupa su lugar cuando se da, y uno de los dos es obligatorio. Con `content` y `output` en el archivo, el comando no necesita ninguna opción:

```js
export default {
  sources: [css("./src/widgets.css")],
  content: ["templates/**/*.html"],
  output: "static/app.css",
};
```

```sh
npx frisket build
```

Los plugins no escriben ningún archivo propio, así que ignoran `output`, y un mismo archivo de configuración sirve para todas las vías. [`build()`](./command.md#desde-código-build) tampoco escribe ningún archivo, pero sin una opción `output` propia toma esta, y reescribe cada ruta relativa de `url()` y `@import` para llegar a su archivo desde allí, así que un script puede escribir en `output` la hoja de estilos que devuelve. El `build()` de `frisket/browser` hace lo mismo. `output` tiene que ser una ruta: cualquier otra cosa, una cadena vacía o `-` falla nombrando el archivo de configuración.

## `bundle`

`bundle: true` hace que `frisket build` siga cada `@import` que conservaría su salida y escriba lo que alcanza en el lugar del import, sea una hoja de estilos propia o la de un paquete, para que la página enlace un solo archivo y al navegador no le quede nada que ir a buscar. El `--bundle` del comando también lo activa. Está desactivado por defecto, porque un proyecto que entrega la salida a otra herramienta prefiere que sea esa herramienta la que empaquete.

```css
/* src/app.css */
@import "./base.css";
@import "normalize.css" layer(reset);

.card {
  padding: 1rem;
}
```

```js
export default {
  sources: ["./src/app.css"],
  content: ["templates/**/*.html"],
  output: "static/app.css",
  bundle: true,
};
```

`static/app.css` contiene entonces `base.css`, después `normalize.css` dentro de `@layer reset { … }`, y después lo que `app.css` conservó de sus propias reglas.

- **Recorta solo lo que enumera `sources`.** `app.css` se recorta, como siempre. `base.css` y `normalize.css` se escriben enteros, porque nunca le pediste a `frisket` que los recortara; enumera uno en `sources` y se recorta justo donde estaba su import. Sin `sources`, y con `app.css` nombrado en la línea de comandos, `base.css` también se recorta, por ser tuyo, y `normalize.css` se sigue escribiendo entero, como explica [Sin sources](#sin-sources). Sus rutas relativas se reescriben para llegar a los mismos archivos desde la salida, como las de una hoja de estilos de la lista.
- **Un archivo se resuelve como lo resuelve el [plugin de PostCSS](./postcss.md).** Una ruta es relativa a la hoja de estilos que la importa, y el nombre de un paquete se busca en `node_modules`, por sus `exports` con la condición `style` y después por su campo `style`. Se quitan el `~` de webpack, el `npm:` de Parcel y el `pkg:` de Sass delante del nombre de un paquete, así que `@import "npm:bootstrap/dist/css/bootstrap.css"` llega al mismo archivo que `@import "bootstrap/dist/css/bootstrap.css"`.
- **Las condiciones de un import envuelven lo que trae**, como las aplicaría el navegador: `layer(reset)` como `@layer reset { … }`, una media query como `@media`, `supports(…)` como `@supports`.
- **Un archivo al que llegan dos imports entra una sola vez**, en el primero.
- **Un import de una URL se queda como `@import`**, como el `@import url("https://fonts.googleapis.com/…")` de Google Fonts, y también una ruta desde la raíz de tu sitio, como `/print.css`: no hay ningún archivo en disco que escribir en su lugar. Un navegador sigue ignorando uno que va después de una regla, así que el build falla si fuera a quedar así; ponlo primero.
- **Un import que no llega a ningún archivo hace fallar el build**, nombrando la hoja de estilos y el import, en lugar de publicar un `@import` que da 404.
- **[`dropUnreferenced`](#dropunreferenced) deja entero un archivo empaquetado**, y conserva todo lo que este usa en las hojas de estilos que enumeraste.
- **Los archivos que una regla conservada nombra en un `url()` o un `image-set()` vienen con ella.** Cada fuente, icono o imagen se copia a `assets/` junto a la salida, como `static/assets/dot-1a2b3c4d.png`, y la ruta apunta a la copia, `url(./assets/dot-1a2b3c4d.png)`, en lugar de a una ruta dentro de `node_modules` de la que tu servidor nunca ha oído hablar. Una regla que eliminó el recorte no copia nada, y un comentario tampoco.
- **Una copia se nombra por sus bytes**: el nombre de su archivo y después los primeros 8 dígitos hexadecimales del SHA-256 de lo que contiene. Si cambias la imagen, su copia recibe un nombre nuevo, así que tu servidor puede decir a los navegadores que guarden `assets/` en caché para siempre. El `icon.svg` de dos paquetes recibe una copia cada uno; dos archivos con los mismos bytes comparten una.
- **Un `url()` que no nombra ningún archivo en disco se queda como está escrito**: una URL `data:`, una URL como `https://…`, una ruta desde la raíz de tu sitio, como `/static/logo.png`, o un fragmento, como `#shape`. Lo mismo pasa con uno relativo que no llega a ningún archivo, con una línea en stderr que lo dice, porque tu framework puede servir esa ruta desde algún lugar que el build no ve.
- **Una copia nunca reemplaza un archivo de `assets/` que contiene otros bytes**, porque esa carpeta puede ser tuya: el build falla antes de escribir la salida, nombrando los dos. El build tampoco borra nunca nada de `assets/`, así que las copias de versiones anteriores de una imagen se acumulan ahí; bórralas como borrarías cualquier otra salida del build.

Los plugins ignoran `bundle`, como ignoran `output`: Vite y un pipeline de PostCSS empaquetan por su cuenta, assets incluidos. [`build()`](./command.md#desde-código-build) no escribe ningún archivo, así que con `bundle` tampoco copia ninguno, y cada `url()` llega al propio archivo. [`frisket/browser`](./command.md#en-el-navegador-frisketbrowser) lo rechaza, porque no lee ningún archivo. Cualquier cosa que no sea `true` o `false` falla nombrando el archivo de configuración.

## `pages`

`pages` enumera el HTML generado que lee [`frisket check`](./command.md#comprobar-las-páginas-generadas), como rutas o globs relativos a la carpeta en la que se ejecuta, para que el comando no necesite `--pages`. `--pages` solo se lee con una configuración que no nombra `pages`. Todo lo que no es `check` lo ignora. Tiene que ser una lista de cadenas, no vacía, porque una vacía no comprobaría ninguna página, y cada entrada tiene que coincidir con un archivo.

```js
export default {
  sources: ["./src/widgets.css"],
  content: ["templates/**/*.html"],
  output: "static/app.css",
  pages: ["dist/**/*.html"],
};
```

## Varias hojas de estilos

Un sitio que sirve una hoja de estilos a sus páginas públicas y otra a sus páginas de administración necesita dos salidas: los visitantes nunca ven las tablas de datos del panel de administración, y los administradores pueden vivir sin la landing page. Exporta una lista de configuraciones, y `frisket build` escribe cada una como su propia hoja de estilos, una tras otra:

```js
// frisket.config.mjs
export default [
  { sources: ["./src/site.css"], content: ["templates/site/**/*.html"], output: "static/site.css" },
  { sources: ["./src/admin.css"], content: ["templates/admin/**/*.html"], output: "static/admin.css" },
];
```

`defineConfig` también recibe la lista, como en `export default defineConfig([{ … }, { … }])`.

- **Una configuración, un archivo.** Dos hojas de estilos en los `sources` de una configuración se recortan en una sola salida. Dos configuraciones escriben dos archivos, cada uno recortado para su propio `content`. Elige según lo que cargan las páginas, no según cómo están divididos los archivos fuente.
- **Cada configuración nombra su propio `output`**, y su `report` cuando tiene uno. Dos configuraciones que escriben el mismo archivo fallan, y también `--output` o `--report` en la línea de comandos, o una hoja de estilos nombrada después de `build`, porque ninguno de ellos dice a qué configuración pertenece. `--content` y las demás opciones se aplican a todas las configuraciones.
- **Los mensajes de cada configuración llevan su lugar en la lista**, contando desde 1, como en `frisket.config.mjs, config 2 has no output; each config of a list writes its own stylesheet, so name it, as in output: "dist/admin.css".` Una configuración que el archivo escribe mal, como una sin `output`, termina el comando con `1` antes de generar ninguna configuración; una configuración cuyo build falla lo termina con `1` después de que las configuraciones anteriores hayan escrito sus archivos, y las posteriores no se generan.

`frisket why` y `frisket check` leen todas las configuraciones de la lista e imprimen la respuesta de cada una bajo su etiqueta. Da a cada configuración las [`pages`](#pages) que cargan su hoja de estilos, como `pages: ["dist/admin/**/*.html"]` para la del panel de administración, para que `check` compruebe lo que eliminó el recorte del panel solo contra las páginas del panel: una página del panel que usa una clase que solo eliminó el recorte del sitio no es una rotura. Los plugins reciben una sola configuración, así que rechazan un archivo que exporta una lista: pasa al plugin la configuración que le corresponde, como en `frisket(configs[0])`.

## Una hoja de estilos propia: `css(file)`

Una ruta en `sources` enumera una hoja de estilos simple: la tuya, o la de un tercero que copiaste en el proyecto. Es la forma corta de `css(file)`, que exporta `frisket` y que es el nombre que usa el resto de estas páginas. Reclama cada clase que nombran los selectores de la hoja de estilos y, dadas las clases encontradas, escribe las reglas que pueden coincidir con lo que muestran los archivos del proyecto.

```js
export default {
  sources: ["./src/vendor/widgets.css"],
};
```

Cómo se juzga una regla:

- Una regla se queda cuando se usa cada clase que su selector requiere. `.card .title` necesita tanto `card` como `title`.
- Una clase dentro de `:not()` nunca se requiere, y basta con uno de los selectores dentro de `:is()`, `:where()` o `:has()`.
- Un selector que excluye lo que requiere, como `.btn:not(.btn, .primary)`, no coincide con ningún elemento y se va, se use lo que se use.
- Una lista de selectores conserva solo los selectores que pueden coincidir, así que `.a, .b` se convierte en `.b` cuando solo se usa `b`. Una lista cuya regla conserva una regla anidada se queda entera, porque `&` toma la especificidad de la lista completa.
- Una regla anidada se juzga con el selector de su regla exterior en lugar de `&`, o delante de ella cuando no tiene `&`, como la lee el navegador. En `.card { color: red; .title { … } &:hover { … } }`, la regla `.title` necesita tanto `card` como `title`, y se va cuando `title` no se usa mientras el resto de `.card` se queda. Una regla exterior que se queda sin ninguna declaración y sin ninguna regla anidada también se va. La copia mantiene el anidamiento tal como está escrito.
- Un nombre de elemento, de id o de atributo en un selector también tiene que aparecer en los archivos del proyecto, en su rol: `table td` necesita las etiquetas `table` y `td`, `#main` necesita `id="main"` y `[data-state=open]` necesita un atributo `data-state`, nunca su valor. Una cadena muestra todos los roles; [Cómo se encuentran las clases](./finding-classes.md#cada-archivo-según-su-lenguaje) enumera lo que muestra cada tipo de archivo, y [`keep`](#keep) nombra lo que ningún archivo puede mostrar. Los elementos y los atributos coinciden sin distinguir mayúsculas de minúsculas, así que el `readOnly` de JSX muestra `[readonly]`. `el.dataset.state` y `el.dataset["state"]` muestran `data-state`, `el.readOnly` muestra `readonly` y `el.ariaDisabled` muestra `aria-disabled`, como los nombra el navegador.
- `*`, `html`, `body`, `:root`, una pseudoclase o un pseudoelemento como `:hover` o `::before`, y `[open]`, que el navegador pone por su cuenta en un `<details>` o un `<dialog>` abierto, no necesitan nada. Así que una regla como `body { … }` o `:root { … }` siempre se queda, y también `@font-face`, `@keyframes` y `@property`.
- Dentro de `@media`, `@supports`, `@layer` o `@container`, cada regla se juzga de la misma manera. Un bloque `@layer` que queda vacío se queda, porque el lugar donde aparece por primera vez una capa fija su posición en la cascada.

`file` se lee relativo al directorio de trabajo: donde ejecutas `frisket build`, `vite` o el build de PostCSS. Ejecútalos desde la raíz del proyecto, o la ruta nombrará otro archivo. Un archivo que no se puede leer detiene el build con `cannot read ./src/vendor/widgets.css: ENOENT: …`.

El source sigue las ediciones: lee la hoja de estilos la primera vez que se le pregunta por una clase. El plugin de Vite la vuelve a leer cuando cambia, y el plugin de PostCSS en cada ejecución, así que una edición de la propia hoja de estilos llega a la copia recortada como una edición de una plantilla. El comando la lee en cada ejecución.

La hoja de estilos de un paquete se enumera por su ruta dentro de `node_modules`, como `./node_modules/bootstrap/dist/css/bootstrap.css`. `file` es una ruta, no un nombre de paquete, así que `bootstrap/dist/css/bootstrap.css` nombra una carpeta `bootstrap` del proyecto, y falla cuando no existe, con una pista cuando `node_modules` contiene ese archivo:

```text
cannot read bootstrap/dist/css/bootstrap.css; a package's stylesheet is listed by its path, as "./node_modules/bootstrap/dist/css/bootstrap.css": ENOENT: …
```

Un archivo Sass, Less o Stylus se enumera de la misma manera, y solo los plugins lo recortan, como explica [Una hoja de estilos Sass, Less o Stylus](#una-hoja-de-estilos-sass-less-o-stylus).

Una ruta en `sources` puede ser un glob, que se lee como lee uno [`content`](#content). Enumera cada hoja de estilos con la que coincide, en orden de ruta, como su propio `css(file)`, así que `"./src/**/*.module.css"` enumera cada CSS module de `src`. Una ruta que nombra un archivo existente es ese archivo, aunque tenga `[` y `]` en el nombre, como `./src/[slug]/page.css`. Un glob que no coincide con nada detiene el build y lo nombra, igual que una entrada de `content` sin coincidencias. `css()` en sí sigue recibiendo un solo archivo.

Escribe `css(file)` en sí, importado de `frisket`, solo para pasarle una opción. `css(file, { text })` recibe en su lugar la hoja de estilos como texto, para una que está en memoria, como la tiene un playground o una prueba. El archivo nunca se lee y no tiene que existir; sigue nombrando el source, los imports que reemplaza un plugin y desde dónde parten las rutas relativas de la hoja de estilos:

```js
css("./src/widgets.css", { text: ".card{padding:1rem}" });
```

Los elementos, los ids y los atributos se juzgan de la misma manera en el CSS de todos los sources, también en el de un paquete, después de que el source lo escribe. Las clases las sigue juzgando cada source, porque un paquete sabe cuáles de sus clases pone un script de fuera del proyecto.

### Adónde va su CSS

El source de una hoja de estilos _reemplaza_ a la hoja de estilos: dondequiera que se habría publicado, se publica en su lugar la copia recortada.

- **El comando** escribe la copia recortada en su único archivo de salida, donde la importa otra hoja de estilos de la lista o, si no, en el lugar del source dentro de `sources`.
- **El plugin de Vite** resuelve cada import del archivo, desde JavaScript o desde CSS, a la copia recortada. Un import se reconoce por el archivo al que llega, así que `./vendor/widgets.css` desde una carpeta y `../vendor/widgets.css` desde otra la reciben los dos, mientras que un archivo distinto que también se llama `widgets.css` se deja como está.
- **El plugin de PostCSS** recorta el archivo en el sitio cuando PostCSS lo procesa directamente. También reemplaza por las reglas recortadas cada `@import` que llega al archivo desde otra hoja de estilos.

En todas las vías, cada ruta relativa que la hoja de estilos nombra en un `@import`, un `url()`, una cadena que enumera un `image-set()`, como en `image-set("./a.png" 1x)`, o el `composes: … from` de un CSS module se reescribe para que siga llegando al mismo archivo desde donde acaba la copia. Un `url(./badge.svg)` junto a `widgets.css` sigue encontrando `badge.svg` desde `static/app.css`. Una URL `data:`, una ruta desde la raíz como `/fonts/a.woff2`, una URL completa como `https://…` y una ruta dentro de un comentario se dejan como están escritas.

### Una hoja de estilos Sass, Less o Stylus

Los plugins de [Vite](./vite.md#una-hoja-de-estilos-sass-less-o-stylus) y de [PostCSS](./postcss.md#una-hoja-de-estilos-sass-less-o-stylus) recortan una hoja de estilos que tu build compila desde Sass, Less o Stylus. Enumera el propio archivo, por su terminación `.scss`, `.sass`, `.less`, `.styl` o `.stylus`:

```js
export default {
  sources: ["./src/styles.scss"],
};
```

El plugin recorta el CSS que tu build compila a partir del archivo, donde el build lo entrega, y lee sus clases de ese CSS cada vez que el archivo se compila. Nunca lee el Sass como CSS, porque sus imports, sus variables y su anidamiento no lo son.

- **Enumera la hoja de estilos que importan tus scripts o tus páginas.** Un parcial que otro archivo usa con `@use` se compila dentro de ese archivo, así que enumerar el parcial no recorta nada. El plugin de Vite avisa de ello después de un build.
- **`frisket build`, `why`, `check` y `build()` no compilan nada**, así que lo rechazan, nombrando las vías que funcionan:

  ```text
  css(./src/styles.scss): the frisket command and build() compile no Sass, Less, or Stylus; list the .css file it compiles to instead, or trim it with the Vite or PostCSS plugin, which trims the CSS your build compiles from it.
  ```

  Para el comando, enumera el archivo `.css` que escribe el preprocesador, o la hoja de estilos compilada del paquete.

- **[`@compose`](./composing.md) dentro de ella** compone las clases de los sources y las suyas, como en un archivo `.css`: las suyas salen del CSS que compiló el build, juntas cuando una regla nombra dos de ellas, y también bajo una variante. En Vite, enumerar el archivo es lo que da a `@compose` sus propias clases, porque una hoja de estilos Sass que no está en la lista no ofrece ninguna ahí. Ninguna otra hoja de estilos puede componer sus clases, porque que el build ya la haya compilado o no depende del orden en que se ejecuta el build.
- **Un CSS module escrito en Sass, Less o Stylus, como `card.module.scss`, se rechaza.** Déjalo fuera de `sources`, y se publica entero.
- **`css(file, { text })` recibe CSS**, así que rechaza uno de estos nombres. Nombra la hoja de estilos que está en memoria con un archivo `.css`.
- **Con [`dropUnreferenced`](#dropunreferenced)**, el propio texto del archivo cuenta como menciones, como el de cualquier hoja de estilos del proyecto. Una propiedad personalizada que otra hoja de estilos de la lista declara y que esta solo lee mediante un nombre que arma Sass, como `var(--#{$prefix}primary)`, se puede eliminar de esa otra hoja de estilos. Nómbrala en `keep`.

Un proyecto Sass que importa el CSS de un paquete puede seguir haciéndolo: con `css("./node_modules/bootstrap/dist/css/bootstrap.css")` en la lista, el [plugin de Vite](./vite.md#cómo-se-reemplaza-un-import) reemplaza `@use "bootstrap/dist/css/bootstrap";` en un archivo `.scss` por la copia recortada.

### CSS modules

Una hoja de estilos cuyo nombre termina en `.module.css` se juzga por los archivos que la importan, porque sus nombres de clase se reescriben en el build y llegan a la página solo a través del objeto que da el import. Enuméralas como cualquier hoja de estilos, normalmente con un glob:

```js
export default {
  sources: ["./src/**/*.module.css"],
};
```

Un archivo importa un módulo cuando tiene un `import` estático de él, por una ruta relativa que llega a él, o por cualquier otro especificador cuyo último segmento es su nombre de archivo, como `@/components/Button.module.css` para `Button.module.css`. Cuenta cada archivo que lee el build, también un componente de Vue, Svelte o Astro. En esos archivos, una clase se muestra mediante:

- una propiedad del objeto importado, como `styles.primary` o `styles["icon-only"]`;
- desestructurarlo, como en `const { primary, ghost: g } = styles`;
- un import con nombre, como `import { primary } from "./Button.module.css"`.

Cada nombre también muestra la clase cuyos guiones escribe en camelCase, así que `styles.iconOnly` conserva `.icon-only`. Una clase que no muestran los archivos que importan el módulo se va, aunque otro archivo la nombre, como `ghost` en el `class="ghost"` de una página.

Cualquier otro uso del objeto conserva todas las clases del módulo: una clave calculada, como `styles[variant]`; el objeto pasado, devuelto, expandido con spread o guardado; `import * as styles`; un `import()` dinámico o un `require()`; una reexportación; o desestructurar con un resto, como `const { primary, ...rest } = styles`. Un módulo que ningún archivo importa se juzga como cualquier hoja de estilos, contra todo el proyecto.

Dentro del módulo:

- `composes: a b` conserva `a` y `b` del mismo módulo cuando se queda la clase que los compone.
- `composes: x from "./other.module.css"` muestra `x` en ese módulo, cuando también está en la lista.
- Una clase dentro de `:global(…)`, como en `:global(.dark) .primary`, se juzga contra todo el proyecto, porque su nombre no se reescribe.
- Los elementos, los ids y los atributos se juzgan como en cualquier hoja de estilos, y [`keep`](#keep) también conserva las clases de un módulo.

La copia recortada del plugin de Vite mantiene la terminación `.module.css`, así que Vite sigue reescribiendo sus nombres de clase y el archivo que la importa recibe el mismo objeto. [`frisket why`](./command.md#por-qué-una-regla-se-quedó-o-se-fue) nombra los archivos que importan un módulo y leen la clase.

### Lo que no hace

- **No escribe ninguna variante.** Una clase bajo una variante se reclama solo cuando la propia hoja de estilos la compila: `md:card` se encuentra cuando la hoja de estilos contiene una regla `.md\:card`, y nunca se inventa a partir de `.card`. Un selector no dice a qué clase pertenece una regla, así que renombrar una clase dentro de él daría a la variante reglas que la clase simple nunca tuvo.
- **Los plugins no la minifican.** Escriben las reglas conservadas como las escribió la hoja de estilos, comentarios y espacios incluidos, para que tu bundler las minifique. El comando minifica toda su salida cuando el proyecto tiene instalado `lightningcss`, como explica [Lo que escribe](./command.md#lo-que-escribe).

## Siguiente

[Cómo se encuentran las clases](./finding-classes.md) explica cómo `frisket` convierte tus archivos en palabras, qué palabras cuentan y qué archivos lee y omite cada vía.
