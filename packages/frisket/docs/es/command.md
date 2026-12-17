---
title: El comando
description: Genera una hoja de estilos recortada con frisket build, averigua con frisket why por qué una regla se quedó o se fue, y prueba con frisket check lo que eliminó el recorte contra tu HTML generado.
order: 3
source: 1c1ceb6e38b8ec7fecf8a24d85b533d4f4bfcd54
---

# El comando

`frisket build` es para un proyecto sin un bundler al que conectarse: un sitio Django, Rails o estático simple que sirve una hoja de estilos desde una carpeta. Lee los archivos que nombras, o todo el proyecto cuando no nombras ninguno, pide su CSS a los sources de tu [configuración](./configuration.md) y escribe una hoja de estilos. Ejecútalo antes de desplegar, o desde un script de `package.json`.

```sh
npx frisket build --content "templates/**/*.html" --output static/app.css
```

Una hoja de estilos nombrada en la línea de comandos también es un source, recortado después de los de la configuración, como lo sería `css(file)`. Con una nombrada, la configuración es opcional:

```sh
npx frisket build node_modules/bootstrap/dist/css/bootstrap.css -c "templates/**/*.html" -o static/app.css
```

Sin `sources` en la configuración, o sin configuración, añade `--bundle` y las hojas de estilos de tu proyecto que importa también se recortan, cada una donde estaba su import, mientras que la de un paquete se escribe entera ([Sin sources](./configuration.md#sin-sources)):

```sh
npx frisket build src/app.css --bundle -o static/app.css
```

Si tampoco se nombra ninguna hoja de estilos, el comando busca en tus páginas: cada `<link rel="stylesheet">` cuyo `href` es la ruta, escrita tal cual, de un archivo `.css` de tu proyecto. Genera por separado cada una que encuentra, en la carpeta que nombra `-o`, en su ruta dentro del proyecto, para que una página servida desde esa carpeta la encuentre con el mismo `href`:

```sh
npx frisket build --bundle -o dist
```

Con `index.html` enlazando `css/site.css`, eso escribe `dist/css/site.css`. Una página es un archivo que el comando lee como marcado: HTML, las [plantillas](./finding-classes.md#plantillas-html), Vue, Svelte y Astro. Un `href` que empieza por `/` se lee desde la carpeta en la que se ejecuta el comando, y su query, como `?v=3`, se descarta. Uno con un esquema, como `https:`, o con código de plantilla, como `{% static 'app.css' %}` de Django, no nombra ningún archivo, así que, en su lugar, nombra esa hoja de estilos. La hoja de estilos de un paquete se pasa por alto, como sin sources, y también una que está dentro de la carpeta de salida. Cuando ninguna página enlaza una, el comando se detiene y pide la hoja de estilos en lugar de adivinar, y cuando todas las que enlazan están dentro de la carpeta de salida, se detiene y lo dice.

Un argumento se toma por una hoja de estilos solo cuando termina en `.css`, así que un glob de `--content` que tu shell expandió sigue fallando, como muestra [Errores](#errores).

`--content` también es opcional. Sin ninguno, y sin `content` en la configuración, el comando lee todos los archivos de la carpeta en la que se ejecuta, como hacen los plugins, menos lo que excluye `.gitignore`, `node_modules`, las hojas de estilos, los binarios y su propia salida e informe. [Cómo se encuentran las clases](./finding-classes.md#el-comando) tiene las reglas. Nombra los archivos cuando el proyecto contiene páginas a las que esta hoja de estilos nunca sirve:

```sh
npx frisket build node_modules/bootstrap/dist/css/bootstrap.css -o static/app.css
```

Ambas opciones pueden vivir en la [configuración](./configuration.md#output), como `content` y `output`, lo que deja el comando a secas:

```json
{
  "scripts": {
    "build:css": "frisket build"
  }
}
```

Dentro de un script, `frisket` ya está en el path; fuera de uno, `npx frisket` ejecuta la copia instalada en el proyecto. Ejecútalo desde la raíz del proyecto: el archivo de configuración, cada hoja de estilos pasada como argumento, cada entrada de `--content`, `--output` y cada ruta de `css(file)` se leen desde la carpeta en la que se ejecuta.

Si todo va bien, imprime en una línea la ruta completa y el tamaño de la salida, `/home/me/site/static/app.css 4127 bytes`, y sale con `0`. Con un [informe](./configuration.md#report), una segunda línea da su ruta y lo que se eliminó: `/home/me/site/frisket-report.json: Dropped 812 selectors and 34 custom properties.`

Después, cada hoja de estilos simple recibe una línea que dice cuánto conservó de ella el recorte, nombrada desde la carpeta en la que se ejecuta el comando: `assets/site.css: kept 5210 of 48900 bytes, 89% trimmed`. Ambos tamaños son los de la hoja de estilos tal como la escribe la salida: con sus rutas relativas reescritas, cada [`@compose`](./composing.md) expandido, y minificada, o dispuesta como la dispone `--no-minify`. El primero es lo que conservó el recorte, y el segundo la hoja de estilos entera, así que el porcentaje es lo que eliminó el recorte, no lo que ahorró el minificador, y nunca baja de `0%`. El source de un paquete no imprime esa línea, ya que genera su CSS y no tiene un original con el que comparar.

Una hoja de estilos nombrada en la línea de comandos y además enumerada en la configuración se recorta una sola vez, en su lugar dentro de la configuración, escriba cada una su ruta como la escriba.

## Por qué una regla se quedó o se fue

Tu sitio no tiene ni un solo menú desplegable. ¿Qué hace esa regla de desplegable en el equipaje? Pregunta por la clase, con las mismas entradas que le diste a `build`:

```sh
npx frisket why .dropdown-menu bootstrap.css -c "templates/**/*.html"
```

```text
.dropdown-menu found in templates/demo.html:14
Claimed by bootstrap.css
bootstrap.css: .dropdown-menu kept
  .dropdown-menu from templates/demo.html:14
bootstrap.css: .nav .dropdown-menu dropped (missing .nav)
```

Ahí está el polizón. Acota el glob si la demo no forma parte del sitio. Para preguntar solo por el segundo selector, ponlo entre comillas para que la shell lo entregue de una pieza:

```sh
npx frisket why ".nav .dropdown-menu" bootstrap.css -c "templates/**/*.html"
```

Escribe un nombre como lo escribe un selector. `table` pregunta por el elemento, `.table` por la clase, `"#main"` por el id y `"[data-state]"` por el atributo. Escapa la puntuación como en CSS, como en `'.md\:flex'`: sin escapar, `.md:flex` es la clase `md` con una pseudoclase `:flex`, y `.btn:hover` pregunta por ese selector completo. Cuando un selector así no coincide con nada, `why` imprime cómo preguntar por la clase en su lugar. Una palabra suelta es el elemento, así que cuando `card` no aparece como elemento en ninguna hoja de estilos pero `.card` sí, `why` dice `card appears in no stylesheet, as an element; .card does, so ask about it, as in frisket why .card.`

Para un nombre, verás hasta tres archivos con la línea donde cada uno lo muestra por primera vez, y luego cuántos archivos más lo hicieron, o la entrada de [`keep`](./configuration.md#keep) que lo aportó, o `not found`. Un archivo cuenta solo donde muestra el nombre en ese papel, así que `id="btn"` no cuenta para `.btn`. Un archivo leído con un lector propio, mediante [`languages`](./configuration.md#languages), aparece sin línea, ya que un lector puede fallar en parte de un archivo. Después viene cada selector que lo nombra, `:not()` incluido, con lo que le pasó:

- `kept`, seguido de cada nombre que necesitaba y de dónde salió. `kept by styles` significa que el source conservó la clase por sí mismo, como `@codenhub/styles` conserva las clases que asigna un script de fuera de tu proyecto. Un nombre que va detrás de otro que nombra una entrada de `keep` como `".prose *"` muestra esa entrada, como en `td from keep ".prose *"`. Una regla que conservó un [comentario keep](./configuration.md#conservar-una-regla-desde-su-hoja-de-estilos) muestra en su lugar ese comentario y su línea, como en `kept by /* frisket keep */ at src/widgets.css:12`. Una clase de un [CSS module](./configuration.md#css-modules) muestra los archivos que importan el módulo y leen la clase, como en `.primary read in src/Button.jsx`, con `(the whole object)` después de un archivo que usa el objeto de una forma que conserva todas las clases; las líneas propias del nombre empiezan con `.primary read from src/Button.module.css in src/Button.jsx`.
- `dropped (missing .nav)`, con los nombres que ningún archivo mostró, tal como los enumera el [informe](./configuration.md#report).
- `dropped (can never match)`, para un selector como `.btn:not(.btn)`.

Un selector completo coincide con los espacios en blanco normalizados, e imprime solo sus reglas.

`why` comprueba cada hoja de estilos y el CSS que realmente escribió cada source de paquete. No puede mostrar una regla que el paquete nunca envió. Lee la misma configuración, las mismas hojas de estilos y el mismo content que `build`, incluidos `--config` y los globs `-c` adicionales, y deja la salida fuera de los archivos que lee, como hace `build`. No escribe ningún archivo, ni siquiera con `output` y `report` en la configuración, e ignora `--report` y `--no-minify`. Sea cual sea la respuesta, sale con `0`.

Con un archivo de configuración que exporta [una lista de configuraciones](./configuration.md#varias-hojas-de-estilos), `why` responde por cada configuración, bajo su etiqueta, con cada línea sangrada:

```text
frisket.config.mjs, config 1:
  .b not found
  Claimed by src/site.css
  src/site.css: .b dropped (missing .b)
frisket.config.mjs, config 2:
  .b not found
  .b appears in no stylesheet.
```

## Opciones

| Opción                   | Qué hace                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `-c`, `--content <glob>` | Un archivo o glob que leer en busca de clases, añadido al `content` de la configuración. Repítelo para más: `-c "templates/**/*.html" -c "app/**/*.py"`. Uno que empieza por `!` deja archivos fuera, como `-c '!**/*.test.*'` ([Dejar archivos fuera](./configuration.md#dejar-archivos-fuera)). Sin ninguno aquí ni en la configuración, el comando lee el proyecto.                                                                               |
| `--keep <name>`          | Un nombre que conservar aunque ningún archivo lo muestre, añadido al [`keep`](./configuration.md#keep) de la configuración y escrito como se escribe una entrada allí: `table`, `.show`, `#app`, `[data-theme]` o `--brand`, con `" *"` detrás o con llaves para varios, como `--keep ".col-{1..12}"`. Repítelo para más: `--keep .show --keep .fade`. Una expresión regular va en la configuración, ya que la shell solo le pasa texto a `frisket`. |
| `--pages <glob>`         | HTML generado que comprobar, para cada configuración que no nombra `pages`. `check` necesita uno de los dos; `build` lo rechaza. Repítelo para más globs.                                                                                                                                                                                                                                                                                            |
| `-o`, `--output <file>`  | La hoja de estilos que escribir, en lugar del `output` de la configuración, o la carpeta donde escribir las hojas de estilos que enlazan tus páginas. `build` requiere uno de los dos. Las carpetas padre que falten se crean.                                                                                                                                                                                                                       |
| `--bundle`               | Escribe en su lugar cada archivo al que llega un `@import`, como hace el [`bundle`](./configuration.md#bundle) de la configuración, para todas las configuraciones.                                                                                                                                                                                                                                                                                  |
| `--config <file>`        | El archivo de configuración que leer. Por defecto, el primero de `frisket.config.js`, `.mjs`, `.ts` y `.mts` en la carpeta actual.                                                                                                                                                                                                                                                                                                                   |
| `--report <file>`        | Escribe también lo que se eliminó, y por qué, como JSON, en lugar del [`report`](./configuration.md#report) de la configuración.                                                                                                                                                                                                                                                                                                                     |
| `--no-minify`            | Escribe una declaración por línea, para leer la salida, en lugar de minificarla.                                                                                                                                                                                                                                                                                                                                                                     |
| `--watch`                | Vuelve a generar cada vez que cambia un archivo que leyó, hasta `Ctrl+C`. Ver [Vigilar los cambios](#vigilar-los-cambios).                                                                                                                                                                                                                                                                                                                           |
| `--help`                 | Imprime el uso y sale.                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `--version`              | Imprime la versión instalada de `frisket` y sale.                                                                                                                                                                                                                                                                                                                                                                                                    |

**Pon cada glob entre comillas.** Sin comillas, tu shell expande `templates/**/*.html` en una lista de archivos antes de que `frisket` lo vea, y el comando se detiene en el segundo con `unexpected argument`. Con comillas, `frisket` lo expande por sí mismo, igual en cualquier shell y sistema.

Un valor que empieza por un guion necesita `=`: `--output=-draft.css`, o `--keep=--brand` para una propiedad personalizada. Sin él, `frisket` lee `-draft.css` como una opción y dice que falta el valor.

Con un archivo de configuración que exporta [una lista de configuraciones](./configuration.md#varias-hojas-de-estilos), `build` escribe por turnos la hoja de estilos de cada configuración, e imprime sus líneas antes que las de la siguiente. `-c`, `--keep`, `--bundle`, `--no-minify` y `--watch` se aplican a todas las configuraciones. `--output`, `--report` y una hoja de estilos nombrada después de `build` se rechazan, ya que ninguno dice a qué configuración corresponde.

Vuelve a ejecutar `build` cuando cambien tus plantillas, o ejecútalo con [`--watch`](#vigilar-los-cambios) durante el desarrollo.

## Comprobar las páginas generadas

Tu CMS escribe `<aside class="note">` en un artículo. Ninguna plantilla nombra `note`, así que el recorte elimina `.note` y `.note:hover`. Para detectarlo antes de desplegar, instala una vez los dos peers opcionales:

```sh
npm install -D htmlparser2 css-select
```

Cuando tu sitio haya escrito su HTML, dale a `check` las mismas hojas de estilos, la misma configuración y las mismas entradas `-c` que a `build`, y las páginas generadas por separado:

```sh
npx frisket check app.css -c "templates/**/*.html" --pages "dist/**/*.html"
```

```text
.note (app.css) matches dist/post.html (2 pages). Add to keep: [".note"]
.note:hover (app.css) matches dist/post.html (2 pages). Add to keep: [".note"]
Checked 3 pages: 2 removed selectors match an element.
To keep every selector above, add to keep: [".note"]
```

Cada línea nombra la primera página y cuenta una vez cada página que coincide. Un selector que una hoja de estilos repite, como en cada una de sus media queries, aparece una sola vez. La última línea reúne en una sola lista `keep` cada nombre que necesitan las coincidencias, para copiarla en la configuración cuando cada coincidencia sea una que quieres conservar. Repite `--pages` para otra carpeta. Cada glob debe coincidir con un archivo. Deja las páginas generadas fuera de `content`, o su marcado conservará precisamente las reglas que quieres comprobar.

`check` recorta en memoria y no escribe nada, ni siquiera con `output` y `report` en la configuración, y rechaza `--output`, `--report`, `--watch` y `--no-minify`. Con una página o una coincidencia, la última línea dice `1 page` y `1 removed selector matches`. Sale con `1` si algún selector eliminado coincide, para que CI pueda detener el despliegue, y con `0` si ninguno lo hace. Aquí, añade `keep: [".note"]` a la [configuración](./configuration.md#keep) y vuelve a generar. Las [`pages`](./configuration.md#pages) de una configuración ocupan para ella el lugar de `--pages`. Con un archivo de configuración que exporta [una lista de configuraciones](./configuration.md#varias-hojas-de-estilos), `check` prueba los selectores eliminados de cada configuración contra sus propias `pages`, o contra `--pages` cuando no nombra ninguna, imprime las líneas de cada configuración bajo su etiqueta, como hace `why`, y sale con `1` si alguna configuración tiene una coincidencia.

`check` lee archivos, no URLs. Para un sitio cuyo servidor renderiza cada página, como Django o Rails, guarda primero las páginas que quieres comprobar, como con `curl -o dist/post.html http://localhost:8000/blog/post/`, y dale a `check` la carpeta en la que las guardaste.

Prueba los selectores del [informe](./configuration.md#report), con el anidamiento resuelto. Comprueba hijos, valores de atributos, `:not()`, `:has()`, `:nth-child()` y otras estructuras, y atributos de formulario como `:disabled`. Ignora condiciones como `@media`, los pseudoelementos, los estados que un visitante puede cambiar, como `:hover` y `:checked`, y las pseudoclases que no conoce, siempre en la dirección que deja coincidir al selector: `.note:not(:hover)` se comprueba como `.note`. Un selector que no puede leer cuenta como coincidencia y dice por qué. Una coincidencia es un motivo para mirar la página. Una comprobación limpia cubre solo el HTML que le diste. No ejecuta scripts y no puede probar una clase para la que el source de un paquete nunca escribió una regla.

## Lo que escribe

La salida contiene, en orden:

1. **El comentario de cabecera `/*! frisket */`.** Marca el archivo como uno que escribió este comando, para que un build posterior pueda reemplazarlo y para que ninguna vía lo vuelva a leer en busca de clases. El `!` impide que un minificador lo elimine.
2. **El CSS de cada source**, en el orden en que los enumera `sources`. Un source que una hoja de estilos de la lista importa se escribe una vez, donde estaba ese `@import`, como lo colocan los plugins: una hoja de estilos de la lista, recortada, dentro de los bloques que nombran las condiciones de su import, como `@layer vendor { … }` para `@import "./vendor.css" layer(vendor)`, y el source de un paquete tal como escribe su CSS. Así, `@import "./vendor.css"` o `@import "bootstrap"` en tu `app.css`, con o sin el `~` de webpack, el `npm:` de Parcel o el `pkg:` de Sass antes del nombre del paquete, no carga una segunda copia sin recortar, y `@import "@codenhub/styles"` no se publica para que un navegador vaya a buscarlo a `/@codenhub/styles` y encuentre un 404. Con [`bundle`](./configuration.md#bundle), cualquier otro `@import` que llega a un archivo sigue el mismo camino, y el archivo se escribe entero cuando `sources` no lo enumera, así que solo queda el import de una URL.

No escribe nada más, ni un orden de capas de cascada propio, así que recortar una hoja de estilos deja sus capas tal como las ordenó. Un source de paquete que escribe en capas declara su orden en su propio CSS, como hacen `@codenhub/styles` y `@codenhub/icons`.

Con [`bundle`](./configuration.md#bundle), también copia cada archivo que una regla conservada nombra en un `url()` o un `image-set()`, una fuente o un icono, a `assets/` junto a la salida, y apunta la ruta a la copia: `url(../node_modules/kit/icons.svg#home)` pasa a ser `url(./assets/icons-1a2b3c4d.svg#home)`, con un nombre según lo que contiene el archivo, así que un archivo que cambia recibe un nombre nuevo. Las copias van primero, así que una que falla deja en su sitio la última hoja de estilos. Una copia nunca reemplaza un archivo de allí que contiene otros bytes, y un `url()` que no llega a ningún archivo se queda como está escrito, con una línea en stderr. Una ruta dentro de un comentario no se copia ni se reescribe.

La hoja de estilos de un paquete, una que está en `node_modules`, solo puede nombrar en un `@import` o un `url()` archivos de su propio paquete, un `@import` de un paquete por su nombre solo llega a un archivo de ese paquete, y el bundle solo importa archivos `.css`. Una regla que [`@compose`](./composing.md) copia de la hoja de estilos de un paquete a la tuya mantiene ese límite: cada `url()` en ella solo puede nombrar archivos de ese paquete. Cualquier otra cosa hace fallar el build antes de que escriba nada, y el error nombra la hoja de estilos y el `@import` o el `url()`, y, para una regla copiada, también la hoja de estilos del paquete.

El comando minifica todo el archivo con [Lightning CSS](https://lightningcss.dev) cuando tu proyecto lo tiene instalado:

```sh
npm install -D lightningcss
```

`frisket` lo declara como peer opcional en lugar de como dependencia, para que un proyecto que hace el build con Vite o PostCSS, que minifican por su cuenta, nunca instale su binario nativo. Sin él, el comando escribe el CSS de cada source tal como lo devuelve el source, minificado en el caso de `@codenhub/styles` y `@codenhub/icons` y tal como está escrito en el de una hoja de estilos de `css(file)`, lo avisa en stderr en cada build y aun así sale con `0`:

```text
frisket: the stylesheet is not minified, since lightningcss is not installed; add it to the project's dev dependencies to minify it.
```

Una hoja de estilos que Lightning CSS no puede parsear hace fallar el build con su error. Para ver qué se conservó, usa `--no-minify`. Deja fuera Lightning CSS y escribe una declaración por línea, como en `color: red;`. Conserva el espacio tras los dos puntos de una propiedad personalizada porque ese espacio puede ser el valor. También sangra los bloques dentro de las at-rules, para que puedas leer cada paso de una animación.

```css
@keyframes fade {
  to {
    opacity: 0;
  }
}
```

Las rutas relativas de una hoja de estilos de `css(file)` se reescriben para llegar a los mismos archivos desde la salida, como explica [Configuración](./configuration.md#adónde-va-su-css).

Si un bloque de esa hoja de estilos [sigue abierto al final del archivo](./troubleshooting.md#un-bloque-nunca-se-cierra), el comando lo cierra ahí e imprime en stderr el archivo y la línea de la llave de apertura. Este aviso también aparece con `--no-minify`.

El archivo se escribe en un archivo temporal junto a la salida y después se renombra sobre ella, así que un build que falla a medias, por ejemplo con el disco lleno, deja entera la hoja de estilos anterior en lugar de una truncada que tu despliegue publicaría. Fuera de Windows, el archivo nuevo conserva los permisos del anterior.

## Vigilar los cambios

`frisket build --watch` genera y luego vuelve a generar cada vez que cambia un archivo que leyó el build: un archivo de `content`, una hoja de estilos de `css(file)` o una nombrada en la línea de comandos, un archivo que el [bundle](./configuration.md#bundle) incorporó o copió, o un archivo nuevo que coincide con un glob de `content`. Ejecútalo durante el desarrollo junto al servidor propio de tu framework, en una segunda terminal:

```sh
frisket build --watch
```

Para arrancar ambos desde un solo script de npm en cualquier sistema, usa un ejecutor como [`concurrently`](https://www.npmjs.com/package/concurrently); el `&` de una shell los ejecuta uno tras otro en el `cmd.exe` de Windows:

```json
{
  "scripts": {
    "dev": "concurrently \"frisket build --watch\" \"python manage.py runserver\""
  }
}
```

- Imprime la línea de la salida después de cada build, y antes espera un momento a que los cambios se asienten, así que guardar varios archivos genera una sola vez.
- Un build que falla imprime su error y sigue vigilando, y deja en su sitio la última hoja de estilos que escribió. Corrige el archivo y vuelve a generar. Solo un fallo en el primer build lo hace salir, con `1`.
- Carga la configuración una vez. Cuando cambia el archivo de configuración, imprime `frisket: frisket.config.mjs changed; restart the command to use it.` y sigue generando con la configuración que cargó.
- Nunca vuelve a generar por su propia salida, su informe o las copias que el bundle escribe en `assets/`, aunque estén dentro de una carpeta que vigila.
- Con [una lista de configuraciones](./configuration.md#varias-hojas-de-estilos), cada configuración vigila sus propias carpetas, y un cambio vuelve a generar solo las configuraciones que leen esa carpeta, una a una.
- Con las hojas de estilos que enlazan tus páginas, vuelve a generar las que encontró el primer build, cada una en su propio archivo. Un enlace que añades mientras vigila se sigue cuando lo vuelves a arrancar.
- `Ctrl+C` lo termina, con `0`.

Vigila la carpeta desde la que empieza cada entrada de `content`, como `templates` para `templates/**/*.html`, con todas las carpetas que contiene, y con `bundle` la carpeta de cada archivo que el último build empaquetó o copió, incluida la de un paquete en `node_modules`, así que un archivo que empiezas a importar se vigila desde el build que llega a él. Una entrada desde la raíz del proyecto, como `**/*.html`, vigila todo el proyecto, `node_modules` incluido; nombra en su lugar las carpetas donde viven tus plantillas. Sin `content`, vigila la carpeta en la que se ejecuta y vuelve a generar solo por un archivo que lee el build, así que un cambio en `node_modules` o en una carpeta que excluye `.gitignore` no genera nada.

## Enlazar la hoja de estilos

El comando escribe la hoja de estilos y deja tus páginas en paz: enlázala una vez, desde el layout que extienden todas las páginas, con la ruta en la que la sirve tu servidor. Escríbela donde tu framework ya sirve archivos estáticos, para que la etiqueta propia del framework la encuentre y le añada su huella para invalidar la caché:

| Proyecto                     | `output`                    | El enlace                                                   |
| ---------------------------- | --------------------------- | ----------------------------------------------------------- |
| HTML simple                  | `static/app.css`            | `<link rel="stylesheet" href="/static/app.css">`            |
| Django                       | `static/app.css`            | `<link rel="stylesheet" href="{% static 'app.css' %}">`     |
| Rails, Propshaft o Sprockets | `app/assets/builds/app.css` | `<%= stylesheet_link_tag "app" %>`                          |
| Laravel                      | `public/css/app.css`        | `<link rel="stylesheet" href="{{ asset('css/app.css') }}">` |

Django encuentra `static/app.css` cuando `static` está en `STATICFILES_DIRS` o es la propia carpeta `static` de una app, y la plantilla necesita `{% load static %}`. El layout que contiene el enlace es una plantilla como cualquier otra, así que enuméralo también en `content`.

El comando no escribe el enlace en tus páginas por sí mismo. No puede saber qué etiqueta quiere la plantilla de un framework, y nunca cambia un archivo que no escribió. Tus plantillas siguen siendo tuyas.

## Cuando se niega a sobrescribir

Tarde o temprano, a toda herramienta de build le pasan la ruta de salida equivocada. La salida se reemplaza entera, así que el comando solo reemplaza un archivo que no contiene nada que perder:

- un archivo que escribió él, que empieza por `/*! frisket */`;
- un archivo que escribió `chs build` de `@codenhub/styles`, que empieza por el comentario de cabecera propio de ese paquete, para que un proyecto que viene de `chs` conserve su ruta de salida;
- un archivo vacío, o uno que solo contiene espacios en blanco.

Cualquier otro se rechaza con `--output static/app.css holds something this command did not write; move it or name another file.` Eso protege una plantilla o una hoja de estilos escrita a mano que se nombró como salida por error. La salida antigua de `chi build` de `@codenhub/icons` no lleva comentario de cabecera, así que también se rechaza: bórrala o muévela una vez, y a partir de entonces la ruta es de `frisket build`.

También se rechaza una carpeta, una tubería, un socket o un dispositivo en la ruta de salida, igual que una salida que además es uno de los archivos de `--content`.

## Desde código: `build()`

`build(config, options)`, exportada desde `frisket`, ejecuta el mismo build desde un script propio, o desde un plugin para una herramienta para la que `frisket` no tiene ninguno, y devuelve la hoja de estilos en lugar de escribirla, junto con lo que eliminó:

```js
import { writeFile } from "node:fs/promises";
import { build } from "frisket";

import config from "./frisket.config.mjs";

const { css, report } = await build(config, { content: ["templates/**/*.html"], output: "static/app.css" });

await writeFile("static/app.css", css);
console.log(report.summary);
```

Recibe la configuración que lee el comando, comprobada de la misma manera, y opciones en lugar de las del comando:

| Opción    | Qué hace                                                                                                                                                                                                                                                                                              |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `content` | Archivos o globs que leer en busca de clases, añadidos al `content` de la configuración, como hace `--content`. A diferencia del comando, `build()` nunca lee el proyecto por su cuenta: sin `content` ni `files`, falla.                                                                             |
| `files`   | Archivos en memoria, como `[{ path: "page.html", text: "<b class=\"btn\">" }]`, que se leen en busca de clases junto a `content`. Cada `path` decide cómo se lee su `text`, como lo hace la extensión de un archivo. Con `files`, se puede omitir `content`.                                          |
| `cwd`     | La carpeta desde la que se leen `content`, `files`, `output` y cada ruta de `sources` de la configuración. Por defecto, el directorio de trabajo. Una ruta de `css(file)` se sigue leyendo desde el directorio de trabajo.                                                                            |
| `output`  | Dónde vas a escribir la hoja de estilos. Nunca se lee en busca de clases, y las rutas relativas de una hoja de estilos de `css(file)` se reescriben para llegar a sus archivos desde allí. Sin ella, se usa el `output` de la configuración, y sin ninguno de los dos, se quedan como están escritas. |
| `minify`  | `false` dispone la hoja de estilos con una declaración por línea, como hace `--no-minify`. `true`, el valor por defecto, la minifica con Lightning CSS cuando está instalado.                                                                                                                         |

Devuelve un objeto con tres campos:

- **`css`**: la hoja de estilos que escribiría el comando. Empieza con el mismo comentario de cabecera, así que ninguna vía la vuelve a leer en busca de clases, la escribas donde la escribas.
- **`report`**: lo que eliminó el build y por qué, con la forma del archivo de [informe](./configuration.md#report), nombre o no la configuración un `report`.
- **`notices`**: las líneas que el comando imprimiría en stderr sin fallar, como las de un bloque sin cerrar o la falta de `lightningcss`, para que tu script decida adónde van. Vacío cuando no hay nada que decir.

Con `files`, y cada hoja de estilos dada como `css(file, { text })` como muestra [Configuración](./configuration.md#una-hoja-de-estilos-propia-cssfile), un build no lee nada del disco:

```js
import { build, css } from "frisket";

const { css: trimmed } = await build({ sources: [css("widgets.css", { text: ".card{padding:1rem}.unused{margin:0}" })] }, { files: [{ path: "page.html", text: '<div class="card"></div>' }] });
// trimmed contiene .card{padding:1rem} tras el comentario de cabecera.
```

`build()` no escribe ningún archivo, así que nunca rechaza ninguno: comprobar qué sobrescribe le corresponde al script. Con [`bundle`](./configuration.md#bundle) tampoco copia ningún archivo de `url()`, y cada `url()` llega al archivo mismo desde `output`. Falla como el comando, lanzando el error que imprime el comando, ante una entrada de `content` que no coincide con ningún archivo o una que no puede leer. Un `output` que termina en `/` o `\`, dado o en la configuración, nombra una carpeta, como `-o static/` en el comando, así que lanza `build(): output static/ is a folder, not a file; name the stylesheet's file, as static/app.css.`

### En el navegador: `frisket/browser`

`frisket/browser` exporta `build()` y `css()` para una página que recorta CSS sin Node.js, como un playground. Es el mismo build, solo a partir de texto:

```js
import { build, css } from "frisket/browser";

const { css: trimmed, report } = await build({ sources: [css("widgets.css", { text: stylesheet })] }, { files: [{ path: "page.html", text: markup }] });
```

- **Solo recibe texto.** `files` es obligatorio y `content` no es una opción; `css(file)` necesita su `text`. Una configuración cuyo `content` nombra archivos, una con `bundle: true`, o un source dado como nombre de archivo, falla, ya que no hay ningún archivo que leer. Cada ruta sigue nombrando su archivo en cada mensaje, y `output` sigue reescribiendo las rutas relativas de una hoja de estilos, leídas como rutas POSIX, como `dist/app.css`. Un `output` que termina en `/` o `\` lanza un error, como en `build()`.
- **No minifica.** La hoja de estilos sale como la dispone `minify: false`, una declaración por línea, y `minify` no es una opción: un minificador añadiría megabytes a la página, y un playground muestra lo que se conservó, que se lee mejor sin minificar.
- **Un source se ejecuta en el navegador cuando su propio código lo hace.** El source de un paquete que lee sus archivos con Node.js falla ahí con su propio error.
- **Devuelve lo mismo que `build()`**: `css`, `report` y `notices`.

## Errores

Cada fallo imprime una línea en la salida de error estándar, que empieza por `frisket:`, no escribe nada y sale con `1`. Cada mensaje dice qué hacer; aquí está cada uno con su causa.

**La línea de comandos**

- `missing command; run "frisket build --content <glob> --output <file>".` — indica `build`, `why` o `check`.
- `unknown command "watch"; use "build", "why" or "check".`
- `missing query; run "frisket why .card".` — indica un nombre o pon un selector completo entre comillas.
- `the query ".btn[" is not a name or a selector; write one name, as in .card, or quote a whole selector, as in ".nav .dropdown-menu".` — queda abierto un corchete, un paréntesis o unas comillas, o la consulta contiene `{`, `}` o `;`.
- `--watch works only with build; run "frisket why" again after a change.`
- `missing --pages`, `--pages "dist/**/*.html" matches no file …` o `pages "dist/**/*.html" matches no file …` — genera primero el sitio y nombra el HTML que escribió, con `--pages` o en las `pages` de la configuración.
- `frisket check needs htmlparser2 and css-select` — ejecuta `npm install -D htmlparser2 css-select` en el proyecto.
- `--output is for frisket build; check writes nothing.` — quita la opción del comando `check`. `--pages is for frisket check` es el mismo error al revés.
- `unexpected argument "templates/about.html"; quote each --content glob …` — un glob sin comillas que tu shell expandió. Ponlo entre comillas. Un argumento que termina en `.css` se lee, en cambio, como hoja de estilos.
- `unknown option "--minify"; run "frisket --help" for the options.`
- `option "--output" is missing its value; run "frisket --help" for the options.` — la opción es la última, o le sigue otra opción. Cuando el propio valor empieza por un guion, el mensaje dice que escribas `--output=<value>`.
- `--output is given more than once; name one stylesheet to write.` y lo mismo para `--config`.
- `--keep "/^modal-/" is a pattern, which the command line cannot give; …` — nombra cada clase, con llaves para varias, como `--keep ".modal-{open,backdrop}"`, o pon el patrón en el `keep` de la configuración. Una entrada que no es un solo nombre falla como en el `keep` de la configuración, más abajo, empezando por `--keep: keep holds`.
- `missing --output; name the stylesheet to write, as in --output static/app.css, or set output in the config.` — ni la línea de comandos ni la configuración nombran una. Un `--output` de espacios cuenta como ausente.
- `--output - would write a file named -; …` — el comando no escribe en la salida estándar. Nombra un archivo.
- `this command needs Node.js 24 or newer; this is Node.js 22.11.0.` — actualiza Node.js.

**La configuración**

- `no frisket.config.js, frisket.config.mjs, frisket.config.ts, or frisket.config.mts in /home/me/site; write one that lists the sources, name it with --config, or name a stylesheet, as in frisket build app.css.` — lo ejecutaste desde otra carpeta, o todavía no has escrito una.
- `--config build/frisket.mjs names no file in /home/me/site.`
- `cannot load frisket.config.mjs: …` — Node.js no pudo importarla, seguido del motivo de Node.js: un error de sintaxis, un import que no puede resolver, o sintaxis de módulos ES en un archivo `.js` de un proyecto sin `"type": "module"`. Para lo último, cámbiale el nombre a `.mjs`.
- `frisket.config.mjs exports no default object; export default { sources: [...] }, or a list of them.`
- `frisket.config.mjs exports an empty list; export default [{ sources: [...], output: "..." }, ...], one config for each stylesheet to write.`
- `frisket.config.mjs, config 2 is no object; export default [{ sources: [...], output: "..." }, ...].`
- `frisket.config.mjs, config 2 has no output; each config of a list writes its own stylesheet, so name it, as in output: "dist/admin.css".`
- `frisket.config.mjs, config 1 and config 2 both write static/site.css, as their output; give each its own output, or list their stylesheets in one config to write them as one.` — y `… as their report; give each file its own name.` para un `report` compartido.
- `frisket.config.mjs exports a list of configs, so --output names no one config's file; set output in each config instead.` — y lo mismo para `--report`. Una hoja de estilos nombrada en la línea de comandos da `… so extra.css belongs to no one config; list it in the sources of the config it is for.`
- Cualquier otro mensaje de una configuración de una lista empieza con su etiqueta, como `frisket.config.mjs, config 2: cannot read ./src/admin.css: ENOENT: …`.
- `frisket.config.mjs: unknown key "keeps"; did you mean "keep"?` — una clave que la configuración no contiene, normalmente mal escrita. Cámbiale el nombre. Cuando no hay ninguna clave parecida, el mensaje enumera en su lugar las claves que contiene una configuración, como `… unknown key "minify"; a config holds sources, content, keep, languages, dropUnreferenced, report, output, bundle, and pages.`
- `frisket.config.mjs lists no sources, and no page of the project links one of its stylesheets; name the stylesheet to build, as in frisket build src/app.css --bundle, which trims each stylesheet it imports too.` — nada nombra una hoja de estilos: ni la configuración, ni la línea de comandos, ni el enlace de una página. Sin configuración, empieza por `no stylesheet is named`.
- `the stylesheets the project's pages link need a folder to be written to; name it, as in frisket build -o dist.` y `--report names one file, and the project's pages link 2 stylesheets; name the stylesheet to build, as in frisket build src/app.css --bundle.` — las hojas de estilos que enlazan tus páginas se escriben cada una en su propio archivo, así que `-o` nombra una carpeta, y un informe, que nombra un solo archivo, necesita una sola hoja de estilos. Una configuración de una lista, que no toma ninguna de la línea de comandos, da `frisket.config.mjs, config 2 lists no sources; export default [{ sources: [...], output: "..." }, ...], as in sources: ["./app.css"].`
- `the project's pages link css/app.css, which lies inside the output folder css; name another folder with -o.` — todas las hojas de estilos que enlazan tus páginas están dentro de la carpeta que nombra `-o`, y escribir una allí reemplazaría el archivo que lee. Nombra una carpeta que no contenga ninguna, como `-o dist`.
- `frisket.config.mjs: source 2 is not a source; it needs a name, isClass, and css.` — normalmente la función de source de un paquete enumerada sin llamarla, como `styles` donde se quería `styles()`.
- `frisket.config.mjs: source 1, @acme/badges, has no delivery; give it { replaces: ["…"] } or { module: "…", after: "…" }.` — un source escrito sin [`delivery`](./writing-a-source.md#delivery).
- `frisket.config.mjs: content is not a list of paths or globs.` y `frisket.config.mjs: content holds an empty entry; remove it or name a path or glob.`
- `frisket.config.mjs: keep holds "table td", which is not one element, class, id, attribute, or custom property name; …` — una entrada es un selector completo, o un atributo con un valor. Escribe cada nombre por separado, como `"table"` o `"[data-theme]"`.
- `frisket.config.mjs: output is not a file to write; name a stylesheet, as in output: "static/app.css".` — `output` no es una cadena, está vacío o es `-`.
- `frisket.config.mjs: bundle is not true or false; …` — como `bundle: "yes"`. Escribe `bundle: true`.

**Los archivos**

- `missing --content; name the files to read, …, or list them as content in the config.` — una entrada de `--content` está vacía, como cuando `-c "$TEMPLATES"` expande una variable no definida, o, desde [`build()`](#desde-código-build), ni `content` ni `files` nombran un archivo.
- `cannot read "data/db" (EACCES); fix its permissions or add it to .gitignore.` — sin `content`, el comando lee todo el proyecto, y un archivo o una carpeta dentro de él no se puede leer, como un volumen de base de datos que dejó atrás un contenedor. Para un `.gitignore` ilegible, el consejo es eliminarlo.
- `--content "templates/**/*.htm" matches no file in /home/me/site; check the path, or run from the project root.` — y, cuando puede saberlo, una causa más probable en su lugar: la entrada es una carpeta (nombra los archivos que contiene, como `"templates/**/*"`), un comodín que solo coincidiría dentro de `node_modules` (nombra esa carpeta en la entrada), o un `[` en un nombre de archivo, que un glob lee como el inicio de un conjunto (escribe `[[]` para él).
- `--content "static/**/*" matches only --output static/app.css, which is never read for classes; name the files to read.`
- Un archivo que el comando no puede leer falla con el motivo de Node.js, como `EACCES: permission denied, open '…'`. Corrige sus permisos, o acota el glob que llega a él.

**La salida**

- `--output static/app.css holds something this command did not write; move it or name another file.` — ver [Cuando se niega a sobrescribir](#cuando-se-niega-a-sobrescribir).
- `--output static is a folder, not a file; name a stylesheet to write.` — o una tubería, un socket o un dispositivo. Un valor que termina en `/` o `\`, como `-o static/`, nombra una carpeta aunque todavía no exista. Cuando nombras una hoja de estilos, o la configuración lista una, `-o` nombra el archivo que se escribe.
- `--output templates/home.html is also a --content file; name a stylesheet to write.`
- `cannot read --output static/app.css to check it is a stylesheet this command wrote: …`
- `cannot write --report app/views/show.html: it holds something other than a report frisket wrote; name another file, or delete it first.` — el informe nombra un archivo que no escribió un build. La comprobación se hace antes del build, así que no se escribe nada.
- `cannot write --output static/app.css: permission denied (EACCES); check that you can write to it and to its folder, or name another file.` — o, con el disco lleno, `free some space, or name a file on another disk.`
- `cannot copy src/img/dot.png to static/assets/dot-1a2b3c4d.png: a file there holds other bytes; move it, or delete it.` — con [`bundle`](./configuration.md#bundle), un archivo que nombra un `url()` caería sobre un archivo distinto en `assets/`. Ver [Se rechaza una copia en assets/](./troubleshooting.md#se-rechaza-una-copia-en-assets). No se escribe nada.
- `cannot copy src/img/dot.png to static/assets/dot-1a2b3c4d.png: permission denied (EACCES).` — no se pudo escribir la copia. Comprueba que puedes escribir en `assets/`.

**Un source**

- Una hoja de estilos de `css(file)` que no se puede leer falla con `cannot read ./src/widgets.css: ENOENT: …`. Corrige la ruta. Una ruta que empieza por el nombre de un paquete, como `bootstrap/dist/css/bootstrap.css`, añade, cuando `node_modules` contiene ese archivo, `a package's stylesheet is listed by its path, as "./node_modules/bootstrap/dist/css/bootstrap.css"`.
- `css(./src/app.scss): the frisket command and build() compile no Sass, Less, or Stylus; list the .css file it compiles to instead, or trim it with the Vite or PostCSS plugin, which trims the CSS your build compiles from it.` — un archivo Sass, Less o Stylus en `sources`, que solo recortan los plugins. Nombrado después de `build`, como en `frisket build src/app.scss`, falla igual, empezando por `src/app.scss:`. Enumera el archivo `.css` al que se compila, como explica [Configuración](./configuration.md#una-hoja-de-estilos-sass-less-o-stylus).
- El source de un paquete que falla mientras escribe su CSS aparece nombrado primero, como en `@acme/ui: …`. Corrige la opción que nombra el mensaje, o infórmalo a su paquete.
- El source de un paquete que rechaza sus opciones falla antes, mientras se carga la configuración, así que su mensaje sigue a `cannot load frisket.config.mjs:`, como en `cannot load frisket.config.mjs: unknown aesthetic "glas"; choose from …`.
- `@acme/ui: its CSS is undefined, not a string.` — un source devolvió algo distinto de texto CSS, lo que es un bug de ese source; infórmalo a su paquete.
- `./src/app.css: @import "./other.css" would follow the rules of ./src/vendor.css in the output, where browsers ignore it; list ./src/app.css before ./src/vendor.css in sources.` — un navegador ignora un `@import` que va después de una regla, así que el comando se detiene en lugar de escribir uno que el navegador se saltaría. Enumera primero la hoja de estilos que importa, o enumera también en `sources` el archivo que importa.
- `./src/app.css: @import "./other.css" follows @import "./vendor.css", which frisket replaces with rules, …` y `@import "@codenhub/styles" has conditions (layer(base)), which frisket cannot keep; import it plainly.` — un import que reemplaza un source se convierte en sus reglas, como en el [plugin de PostCSS](./postcss.md), así que se aplican las mismas dos reglas. Una hoja de estilos de la lista toma las condiciones de su import, escritas como los bloques que nombran, como `@layer base { … }`; el source de un paquete ordena sus propias capas, que esos bloques anidarían.
- `./src/app.css: @import "./vendor.css" has conditions (layer(base)), which frisket cannot write around the @import "./reset.css" in ./src/vendor.css; list that file in sources too, or import "./vendor.css" plainly.` — los navegadores ignoran un `@import` dentro del bloque que escribe una condición. Enumerar `reset.css` escribe ahí sus reglas en su lugar.
- `./src/app.css: @import "./bsae.css" names no file frisket can find to bundle; fix the path, or install the package it names.` — con `bundle`, un import debe llegar a un archivo para escribirse en su lugar. Corrige la errata de la ruta, o instala el paquete, como `npm install normalize.css`.
- `src/fonts.css: @import "https://fonts.googleapis.com/css2?family=Inter" would follow the rules of src/base.css in the output, where browsers ignore it; import src/fonts.css before src/base.css.` — con `bundle`, las reglas de cada archivo caen donde estaba su import, así que el import de una URL en un archivo importado más tarde cae después de ellas. Importa primero ese archivo, o mueve el `@import` de la URL al principio de la primera hoja de estilos. Un error de condiciones que nombra un import así dice que importes tal cual el archivo exterior, ya que una URL no se puede enumerar en `sources`.
- `./src/app.css:4: no source composes "btn"` — un `@compose` en una hoja de estilos de `css(file)` que el comando no puede expandir. [Componer clases](./composing.md#errores) enumera cada mensaje.
- `./src/app.css:1002: nests more than 1000 levels deep` — una hoja de estilos anidada más de 1000 niveles, o un selector con más de 1000 paréntesis, que generó una herramienta. Ver [Una hoja de estilos anida demasiados niveles](./troubleshooting.md#una-hoja-de-estilos-anida-demasiados-niveles). No se escribe nada.
- `./src/app.css:18: a nested selector, with its parents written in, passes 1,000,000 characters` — listas de selectores anidadas unas en otras, que generó una herramienta, multiplican la longitud de los selectores que tienen debajo. Ver [Un selector anidado es demasiado largo](./troubleshooting.md#un-selector-anidado-es-demasiado-largo). No se escribe nada.

**Minificar**

- `lightningcss cannot minify the stylesheet: …` — seguido del motivo de Lightning CSS, normalmente un source que devolvió CSS que no puede parsear. Genera con `--no-minify` para leer lo que devolvieron los sources.
- `cannot load lightningcss: …` — el paquete está instalado pero no se puede cargar, como cuando falta su binario nativo para esta plataforma. Reinstálalo, o elimínalo para escribir la hoja de estilos sin minificar.

## Siguiente

[Plugin de Vite](./vite.md) cubre el mismo build dentro de Vite, donde el proyecto se lee por ti y la hoja de estilos se actualiza mientras trabajas. Si no usas Vite, salta a [Plugin de PostCSS](./postcss.md) o a [Escribir un source](./writing-a-source.md).
