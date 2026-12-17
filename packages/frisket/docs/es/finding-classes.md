---
title: Cómo se encuentran las clases
description: Cómo lee frisket cada archivo según su lenguaje, y un lenguaje propio, qué palabras cuentan como clases, elementos, ids y atributos, y qué archivos lee y omite cada vía.
order: 2
source: 47a551756dde9eab01e93ee299b9113ef52b5be5
---

# Cómo se encuentran las clases

Una regla se publica cuando una clase que necesita se encuentra en los archivos de tu proyecto. Esta página explica qué significa "se encuentra": cómo se lee cada archivo, qué palabras cuentan y qué archivos se leen siquiera. Cuando falta una regla, o se conserva una que esperabas que desapareciera, la respuesta casi siempre está aquí.

## Cada archivo según su lenguaje

`frisket` lee cada archivo como texto y nunca lo ejecuta. Elige un lector según la extensión del archivo, o según los [`languages`](./configuration.md#languages) que configures, y cada lector cuenta una palabra solo en el rol que cumple: un nombre de etiqueta es un elemento, un nombre de atributo es un atributo, un valor de `id` es un id y un valor de `class` contiene clases. Así, `<table>` conserva `table { … }` pero no `.table`, y la prosa, los comentarios y las palabras clave no conservan nada.

```html
<button class="btn md:btn-lg px-1.5" id="save" data-state="idle">Save</button>
```

Esto muestra el elemento `button`, los nombres de atributo `class`, `id` y `data-state`, el id `save` y las palabras de clase `btn`, `md:btn-lg` y `px-1.5`. `idle`, el valor de `data-state`, también cuenta como palabra de clase, como el valor de cualquier otro atributo más abajo, mientras que `Save`, el texto, no muestra nada.

- **Marcado**: incluye `.html`, `.htm`, `.vue`, `.svelte`, `.astro` y las [plantillas de abajo](#plantillas-html). El `:class` de Vue, el `class:active` de Svelte, el `class:list` de Astro y el `[ngClass]` y el `[class.active]` de Angular también contienen clases, y lo mismo el valor de cualquier otro atributo salvo que HTML lo defina como otra cosa, como `role`, `aria-*`, `href`, `src`, `alt`, `title`, `type` o `style`, así que una prop de un componente, como `enter-active-class` de Vue o `enterFrom` de Headless UI, conserva sus clases. El `x-transition:enter` de Alpine contiene clases, no script. `<Transition name="fade">` y `<TransitionGroup>` de Vue muestran las clases que Vue arma a partir del nombre, como `fade-enter-active` y `fade-leave-to`, o `v-enter-active` sin nombre, y `<CSSTransition classNames="fade">` de React Transition Group muestra `fade-enter`, `fade-enter-active` y las demás, siempre que el nombre esté escrito como texto y no lo ponga el código. Una etiqueta que empieza por mayúscula en un archivo de componente, como `<DataTable>`, es un componente y no nombra ningún elemento. La fila, la celda o la columna de una tabla también muestra lo que el navegador añade a su alrededor, así que `<table><tr>` muestra `tbody` y `<col>` muestra `colgroup`. `<script>` se lee como script y `<style>` se omite.
- **Script**: `.js`, `.mjs`, `.cjs`, `.ts`, `.mts`, `.cts`, `.jsx` y `.tsx`. Una cadena cuenta en todos los roles, porque `"table"` puede ser `createElement("table")` o `classList.add("table")`. Una clave de objeto contiene una clase, como en `clsx({ active: isOn })` o la forma abreviada `clsx({ disabled })`, y lo mismo una propiedad después de un punto, como el `styles.card` de un CSS module. `el.dataset.state` y `el.dataset["state"]` muestran el atributo `data-state`, y unas cuantas propiedades muestran el atributo que ponen: `el.hidden` muestra `hidden`, `el.inert` muestra `inert`, `el.className` y `el.classList` muestran `class`, `el.readOnly` muestra `readonly`, `el.popover` muestra `popover`, y una propiedad ARIA como `el.ariaDisabled` muestra `aria-disabled`. Otras propiedades, como `el.disabled` y `el.checked`, no muestran ningún atributo, porque una hoja de estilos coincide con esos estados mediante `:disabled` y `:checked`. Una etiqueta JSX se lee como marcado, en cualquiera de estos archivos, y el texto entre etiquetas JSX no muestra nada. Los comentarios, las expresiones regulares y los demás identificadores no muestran nada.
- **Markdown**: `.md`, `.markdown` y `.mdx`. Un archivo Markdown muestra cada elemento que Markdown puede renderizar, entre ellos `table`, `pre`, `code` y `blockquote`, porque `| a | b |` nunca escribe `<table>`. El HTML que contiene se lee como marcado, y la prosa no muestra nada.
- **Palabras**: cualquier otro archivo, entre ellos `.json`, `.yaml`, `.pug`, `.haml`, `.py` y `.rb`. Cada palabra cuenta en todos los roles, porque el `table.data` de Pug escribe un elemento y una clase sin marcado. Un lector [propio](#un-lenguaje-propio) puede leer un lenguaje así según sus roles.

### Plantillas HTML

`frisket` lee estos archivos como marcado. Gana la terminación más larga que coincide, así que `base.html.j2` es Jinja y `card.blade.php` es Blade.

| Plantillas                                   | Terminaciones de archivo                        |
| -------------------------------------------- | ----------------------------------------------- |
| Django                                       | `.html`, `.htm`                                 |
| Jinja                                        | `.jinja`, `.jinja2`, `.j2`                      |
| Nunjucks, Handlebars, Liquid, Twig, Mustache | `.njk`, `.hbs`, `.liquid`, `.twig`, `.mustache` |
| PHP y Blade                                  | `.php`, `.blade.php`                            |
| ERB, EJS, JSP                                | `.erb`, `.ejs`, `.jsp`                          |
| Razor                                        | `.cshtml`, `.razor`                             |
| Go                                           | `.gohtml`, `.tmpl`                              |
| HEEx y EEx de Phoenix                        | `.heex`, `.eex`, `.leex`                        |

El código de plantilla puede imprimir cualquier cosa. Sus palabras cuentan en todos los roles, tanto si el código está entre etiquetas, como dentro de una etiqueta o dentro del valor de un atributo. Esto incluye `{{ }}`, `{% %}`, `<% %>`, `<?php ?>`, el `@class([...])` de Blade, el `${…}` de JSP y expresiones de HEEx como `class={["btn", @active && "active"]}`. Cualquier cosa desconocida dentro de una etiqueta también se lee como palabras.

Un componente sigue mostrando sus atributos. En HEEx, `<.input class="field" />` muestra la clase `field`. Solo el componente sabe si va a renderizar un `<input>`.

En este enlace de Razor, la comparación y las comillas dentro de `@(…)` dejan abiertos la etiqueta y su valor de clase. Cuentan tanto `many` como `single`, igual que `link`. La palabra `table` en el texto del enlace no conserva ninguna regla.

```html
<a asp-action="Index" class="@(Model.Count > 1 ? "many" : "single") link">View table</a>
```

Si usabas prosa o comentarios HTML para enumerar las clases que se añaden en tiempo de ejecución, pasa esos nombres a `keep` o escríbelos en una cadena de tu código. Un comentario se escribe para la próxima persona que lea el código, y `frisket` no es esa persona.

### Un lenguaje propio

[`languages`](./configuration.md#languages) asocia una terminación de nombre de archivo a un lenguaje que `frisket` lee, como en `{ ".tpl": "HTML" }`, o a un lector propio. Un lector es una función que recibe el texto y el nombre de un archivo y devuelve las clases, los elementos, los ids y los atributos que muestra. Leída como palabras, una plantilla Pug también conserva las reglas de las palabras de su prosa; un lector construido sobre el propio lexer de Pug cuenta cada palabra solo en su rol.

`frisket` no trae ningún lector de Pug y no necesita ningún paquete de Pug. Este usa `pug-lexer`, que instalas tú:

```js
// frisket.config.mjs
import lex from "pug-lexer";

// `table#main.data(data-state=state)` muestra el elemento `table`, el id `main`, la clase `data` y el atributo `data-state`.
function readPug(text, file) {
  const shown = { classes: [], elements: [], ids: [], attributes: [] };

  for (const token of lex(text, { filename: file })) {
    if (token.type === "tag") {
      shown.elements.push(token.val);
    } else if (token.type === "id") {
      shown.ids.push(token.val);
    } else if (token.type === "class") {
      shown.classes.push(token.val);
    } else if (token.type === "attribute") {
      shown.attributes.push(token.name);
      // El valor de un atributo class es código, como `class=active ? "on" : "off"`, y sus cadenas pueden ser clases.
      if (token.name === "class" && typeof token.val === "string") {
        shown.classes.push(token.val);
      }
    } else if (token.type === "code" || token.type === "interpolated-code") {
      // El código puede armar una clase, como `- const kind = "btn-lg"`.
      shown.classes.push(token.val);
    }
  }

  return shown;
}

export default {
  sources: ["./src/app.css"],
  languages: { ".pug": readPug },
};
```

La prosa de `p Save the table` no muestra nada, y una llamada a un mixin como `+card` no nombra ningún elemento. Una plantilla que el lexer no puede leer hace fallar el build con el mensaje del lexer, nombrando el archivo. Un lector puede ser `async`, como lo sería uno que llama a un compilador en otro proceso.

### Las palabras y sus partes

Cada tramo de texto entre espacios se prueba primero entero, sin las comillas, las comas, los puntos y comas y las llaves que lo rodean, igual que un atributo `class` separa sus clases, así que se encuentran `w-[calc(100%-2rem)]`, `!mt-0`, `@lg:flex` y `café`. Si no, una palabra es un tramo de los caracteres que suele contener un nombre de clase: letras, dígitos, `_`, `-`, `:`, `.` y `/`. Después, cada source dice qué palabras de clase son clases suyas, y cada source recibe solo las palabras que reclamó. Un source `css("./src/widgets.css")` reclama las clases que define `widgets.css`; `@codenhub/styles` reclama sus propias clases y las utilidades que conoce.

Una palabra que ningún source reclama se vuelve a leer por partes:

- **Alrededor de cada dos puntos.** El `active: true` de un hash de Ruby en una vista encuentra `active`.
- **Alrededor de cada punto y cada barra.** Una palabra como `px-1.5` o `w-1/2` se queda entera cuando un source la reclama, así que un punto dentro de una clase nunca se confunde con puntuación.
- **Un punto o una barra en cualquiera de los extremos se quita primero**, porque ninguna clase empieza ni termina con uno.

Como nada se ejecuta, se siguen dos cosas:

- **Una clase ensamblada en tiempo de ejecución nunca se encuentra.** `` `btn-${size}` `` nombra `btn-` y `size`, no `btn-lg`. Escribe cada nombre completo en una cadena en algún lugar de tus archivos, aunque sea en una tabla de consulta: `const sizes = { lg: "btn-lg", sm: "btn-sm" }`, o nómbralos en `keep`. El build te avisa cuando ve un código así, como se explica [más abajo](#nombres-armados-en-tiempo-de-ejecución).
- **Una cadena que solo parece una clase conserva su regla.** Una etiqueta de texto `"card"` conserva `.card` cuando un source la define. El costo son unas cuantas reglas de más, nunca una que falte.

## Nombres armados en tiempo de ejecución

Tarde o temprano, todo proyecto arma un nombre de clase a partir de piezas. `frisket` detecta dónde el código arma un nombre de clase a partir de un comienzo y de algo que solo se conoce en tiempo de ejecución: un template literal, como `` `btn-${size}` ``; una cadena a la que se le suma algo, como `"btn-" + size`; o código de plantilla dentro del valor de un atributo, como `class="btn-{{ size }}"` o el `class="btn-{size}"` de Svelte. El comienzo tiene que tocar el código y terminar en `-`, `_` o `:`, así que `` `card ${extra}` `` no cuenta.

Cuando las clases de una hoja de estilos `css(file)` que empiezan así perdieron sus reglas, porque ningún archivo las escribe completas, el build imprime una advertencia que nombra el archivo, las clases y la entrada de [`keep`](./configuration.md#keep) que las recupera:

```text
frisket: src/Button.tsx builds class names that start with "btn-" at runtime, and no file writes .btn-lg, .btn-sm whole, so their rules were dropped. If the code can build them, add them to keep, as ".btn-{lg,sm}".
```

El comando la imprime en stderr y la devuelve entre los `notices` de `build()`, el plugin de Vite la registra una vez y el plugin de PostCSS la añade una vez a las advertencias de su resultado. Con más de ocho clases, nombra tres, las pone en la entrada de `keep` y da un patrón con el número total, para añadirlo solo cuando el código pueda armar cualquiera de ellas. Con Bootstrap y un componente que escribe `` `btn btn-${variant}` ``:

```text
frisket: src/Button.js builds class names that start with "btn-" at runtime, and no file writes 26 classes, as .btn-check, .btn-close, .btn-close-white whole, so their rules were dropped. If the code builds some of them, add those to keep, as ".btn-{check,close,close-white}"; the pattern /^btn-/ keeps all 26, so add it only if the code can build any of them.
```

Cuando los archivos arman nombres a partir de comienzos que se solapan, como `d-` y `d-md-`, una sola advertencia nombra el comienzo más corto y todas las clases que caen bajo él, en lugar de una advertencia por cada uno. La advertencia deja de aparecer cuando ya no se elimina ninguna de las clases de las que trata, así que conserva el patrón, o cada una de esas clases, no solo los ejemplos que nombra una advertencia larga; si conservas solo las que arma el código, seguirá nombrando el resto, y es seguro ignorarla una vez que las hayas comprobado. `frisket` no puede saber cuáles de las clases arma el código, así que las nombra todas; enumera solo las que puede armar. No dice nada de las clases de un source de paquete, porque un source escribe solo las clases por las que se le pregunta.

Una librería de componentes que arma sus nombres dentro de `node_modules`, como el `<Button variant="primary">` de react-bootstrap, que arma `btn-primary`, no recibe ninguna advertencia, porque `frisket` nunca lee ese código; [Librerías de componentes](./frameworks/bootstrap.md#librerías-de-componentes) muestra qué conservar.

## Clases que añade un framework

Algunos frameworks añaden clases desde su propio código, que está en `node_modules`, en un paquete de Python instalado, en una gema o en una carpeta `vendor`, así que `frisket` nunca ve los nombres y ninguna advertencia lo dice. Nombra en [`keep`](./configuration.md#keep) los que tu hoja de estilos estiliza:

- **Los formularios de Angular** añaden `ng-valid`, `ng-invalid`, `ng-pending`, `ng-pristine`, `ng-dirty`, `ng-touched` y `ng-untouched` a cada control y a su formulario, y `ng-submitted` a un formulario enviado: `".ng-{valid,invalid,pending,pristine,dirty,touched,untouched,submitted}"`.
- **El `<RouterLink>` de Vue Router**, y el `<NuxtLink>` de Nuxt, añaden `router-link-active` a un enlace cuya ruta es la actual o la contiene, y `router-link-exact-active` a un enlace a la propia ruta actual: `".router-link-{active,exact-active}"`. Un enlace que define `active-class` o `exact-active-class` escribe sus propios nombres, y esos se encuentran.
- **Los formularios de Django** ponen `errorlist` en una lista de errores, con `nonfield` al lado para los errores del formulario entero y `nonform` para los de un formset, y `helptext` en el texto de ayuda de un campo: `".errorlist"`, `".nonfield"`, `".nonform"`, `".helptext"`.
- **Rails** envuelve un campo de formulario con errores en `<div class="field_with_errors">`: `".field_with_errors"`.
- **htmx** añade `htmx-request` mientras se ejecuta una petición, y `htmx-swapping`, `htmx-settling` y `htmx-added` mientras intercambia el contenido nuevo: `".htmx-{request,swapping,settling,added}"`. `htmx-indicator` lo escribes tú, así que se encuentra.

El `$users->links()` de Laravel renderiza su paginación a partir de vistas en `vendor/laravel/framework`, que el `.gitignore` de un proyecto Laravel deja fuera, así que sus clases no se leen. Nombra en `content` la vista que usan tus páginas, como `"vendor/laravel/framework/src/Illuminate/Pagination/resources/views/tailwind.blade.php"` para la predeterminada, o `bootstrap-5.blade.php` en la misma carpeta después de `Paginator::useBootstrapFive()`. O ejecuta `php artisan vendor:publish --tag=laravel-pagination`, que copia las vistas a `resources/views/vendor/pagination`, donde se leen como las tuyas.

## Cada vía lee archivos distintos

El comando lee solo lo que nombras, o el proyecto entero cuando no nombras nada. Los plugins leen el proyecto entero y te dejan nombrar más.

### El comando

`frisket build` lee los archivos que nombran sus entradas de `--content` y el `content` de la configuración, salvo los que deja fuera una entrada `!`, y nada más. Una entrada que no coincide con ningún archivo, o un archivo que no puede leer, hace fallar el build, nombrándolo.

Sin ninguna entrada en ninguno de los dos lugares, o solo con entradas `!`, lee en su lugar el proyecto: cada archivo bajo la carpeta en la que se ejecuta, dejando fuera los mismos archivos que dejan fuera [los plugins](#los-plugins), y además su propia salida y su informe. El informe nombra cada selector que eliminó el build, así que leerlo los conservaría todos. Como el plugin de PostCSS, no conoce más salida de build que la suya: ignora la tuya en `.gitignore`, como el `STATIC_ROOT` de Django, o sus clases conservarán sus reglas. Un archivo o una carpeta que no puede leer detiene el build de la misma manera, nombrándolo. Nombra cualquier archivo y el comando lee solo lo que nombraste, así que una configuración que enumera sus plantillas lee los mismos archivos que siempre. `frisket why` y `frisket check` leen lo que lee `build`.

### Los plugins

`frisket/vite` lee cada archivo bajo la raíz de Vite, y `frisket/postcss` cada archivo bajo el directorio de trabajo, los dos de la misma manera. Dejan fuera:

- **Lo que excluye `.gitignore`**, con las propias reglas de git: el `.gitignore` de la raíz, el de cada carpeta por debajo de ella y el de cada carpeta por encima hasta la que contiene `.git`, cada uno relativo a su propia carpeta; gana la última línea que coincide, y un archivo más profundo prevalece sobre uno más alto. La raíz en sí siempre se lee, aunque un `.gitignore` por encima de ella ignore su carpeta. `.git/info/exclude` y tu archivo global de exclusiones no se leen, así que un build escribe la misma hoja de estilos en todas las máquinas. La coincidencia distingue mayúsculas de minúsculas en todas partes.
- **`node_modules` y `.git`**, a cualquier profundidad.
- **Las hojas de estilos**: `.css`, `.less`, `.sass`, `.scss`, `.styl`, `.stylus`, `.pcss`, `.postcss` y `.sss`. Un valor de propiedad también es una palabra, y `border: 1px solid` conservaría una regla `.solid`. El bloque `<style>` de un archivo Vue o Svelte se omite por el mismo motivo. Con [`dropUnreferenced`](./configuration.md#dropunreferenced), los dos también se leen, para las propiedades personalizadas y los nombres de animaciones y fuentes que mencionan, nunca para las clases.
- **Los archivos binarios**: un archivo con un byte NUL en sus primeros 8000 bytes, salvo que empiece con una marca de orden de bytes UTF-16. Solo se leen esos bytes, así que un video en `public/` no cuesta nada.
- **Solo con Vite, la salida del build y la caché**: `build.outDir` (y el de cada entorno en Vite 6 y posteriores), la carpeta de caché de Vite y la del propio plugin. El plugin de PostCSS no tiene forma de conocer la salida de tu build, así que la deja fuera solo cuando lo hace `.gitignore`. Ignora la salida de tu build, o sus clases conservarán sus reglas.

Un enlace a un archivo se lee; un enlace a una carpeta no se sigue, así que un ciclo de enlaces no puede colgar la lectura. Un archivo o una carpeta que el plugin no puede leer detiene el build, nombrándolo, en lugar de publicar una hoja de estilos sin sus clases. El mensaje dice que corrijas sus permisos o lo añadas a `.gitignore`.

`content` añade archivos encima. Un archivo que nombra se lee digan lo que digan las reglas de arriba, incluidos una hoja de estilos o un archivo que excluye `.gitignore`. Una entrada que empieza por `!`, como `!**/*.stories.*`, deja archivos fuera en su lugar, para los archivos que un proyecto incluye en sus commits y que ninguna página usa, como las stories y las pruebas; [Dejar archivos fuera](./configuration.md#dejar-archivos-fuera) tiene las reglas.

## Las copias se omiten

Una copia de un archivo que publica un source nombra todas las clases que tiene ese source, así que leerla las conservaría todas. El `collectstatic` de Django, por ejemplo, copia las hojas de estilos de cada paquete a una carpeta de estáticos a la que es fácil apuntar con `--content`. Todas las vías omiten dos tipos de copia:

- **Un archivo que escribió `frisket build`**, reconocido por el comentario con el que empieza, `/*! frisket */`. Leer la salida del último build conservaría para siempre las clases del último build. El comando tampoco lee nunca su propio `--output`, llegue a él como llegue un glob.
- **Un archivo que un source reconoce como propio**, mediante el `isCopy` del source. `css(file)` reconoce un archivo cuyo texto es exactamente el de la hoja de estilos; `@codenhub/styles` reconoce sus hojas de estilos y sus tablas.

Una copia que un source no reconoce, como una hoja de estilos que editaste después de copiarla, se lee como cualquier otro archivo.

## Siguiente

[El comando](./command.md) pone esto en práctica: `frisket build`, sus opciones y lo que escribe.
