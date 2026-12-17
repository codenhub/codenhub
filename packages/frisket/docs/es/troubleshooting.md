---
title: Solución de problemas
description: Una regla que falta, una regla que debería haberse ido, una entrada de content que no coincide con nada, y dónde se explica cada error.
order: 8
source: 277e53bb3cce08dc0440266e969e8fe970aeda29
---

# Solución de problemas

Se publicó algo que no debía, o no se publicó algo que sí debía. Esta página parte del síntoma y retrocede hasta la causa, ya que el síntoma es lo que tienes. La página propia de cada vía enumera sus mensajes de error completos: [el comando](./command.md#errores), [el plugin de Vite](./vite.md#errores) y [el plugin de PostCSS](./postcss.md#errores).

## Una clase no tiene regla

Empieza con [`frisket why .card`](./command.md#por-qué-una-regla-se-quedó-o-se-fue), dándole la misma configuración, las mismas hojas de estilos y el mismo content que a tu build. Muestra quién reclamó la clase y qué le faltó a cada selector eliminado. Si la regla ni siquiera llegó hasta ahí, comprueba, en orden:

1. **¿Se lee el archivo?** El comando solo lee los archivos que nombran `--content` y `content`, o todo el proyecto cuando no nombran ninguno; una carpeta de plantillas que olvidaste le resulta invisible. Los plugins leen la raíz del proyecto, pero se saltan lo que excluye `.gitignore`, `node_modules`, las hojas de estilos y todo lo que está fuera de la raíz. Añade el archivo o su carpeta a `content`. [Cómo se encuentran las clases](./finding-classes.md#cada-vía-lee-archivos-distintos) enumera todas las reglas.
2. **¿El nombre está escrito entero?** Una clase armada en tiempo de ejecución, como `` `btn-${size}` ``, nunca se encuentra, porque `frisket` lee texto y no ejecuta nada. El build lo dice cuando ve código así, como muestra [Cómo se encuentran las clases](./finding-classes.md#nombres-armados-en-tiempo-de-ejecución), y `frisket why .btn-lg` nombra el archivo. Nombra los tamaños en [`keep`](./configuration.md#keep), como `keep: [".btn-{sm,lg}"]`, o escribe cada nombre completo en tus archivos.
3. **¿Está el source en `sources`?** Instalar un paquete no hace nada hasta que la configuración enumera su source.
4. **¿Es una variante que `css(file)` no puede escribir?** `md:card` recibe una regla de una hoja de estilos simple solo cuando esa hoja de estilos compila `.md\:card` por sí misma. [Configuración](./configuration.md#lo-que-no-hace) explica por qué.
5. **¿Está dentro de una regla anidada?** Una regla anidada en otra necesita también las clases de la regla exterior: `.card { .title { … } }` es `.card .title`, así que una plantilla que solo nombra `title` no conserva nada. Eso es también lo que hace el navegador; la regla nunca podría aplicarse.
6. **Con PostCSS, ¿está el import ahí cuando se ejecuta `frisket`?** Si `postcss-import` se ejecuta primero, mete en línea la hoja de estilos completa y `frisket` no encuentra nada que reemplazar. Pon `frisket(config)` primero en `plugins`.
7. **Con Vite, ¿mapea el import tu propio alias?** El plugin avisa una vez al arrancar, `resolve.alias already maps …`, y deja ese import sin recortar. Quita el alias.

## Falta la regla de un elemento, un id o un atributo

Prueba primero [`frisket why table`](./command.md#por-qué-una-regla-se-quedó-o-se-fue), `frisket why "#main"` o `frisket why "[data-state]"`, con las entradas de tu build.

Una regla como `table { … }`, `#main { … }` o `[data-state] { … }` solo se publica cuando un archivo que lee `frisket` muestra el nombre en su papel: una etiqueta `<table>` o una cadena `"table"`, un `id="main"`, un atributo `data-state`. El HTML que solo llega a la página en tiempo de ejecución, desde un CMS, una base de datos o un componente dentro de `node_modules`, nunca se lee, y tampoco un atributo asignado con `setAttribute` con un nombre armado en tiempo de ejecución. Un comentario o un texto en prosa ya no cuentan, como explica [Cómo se encuentran las clases](./finding-classes.md#cada-archivo-según-su-lenguaje). Nómbralo en [`keep`](./configuration.md#keep), como `keep: ["table", "#main", "[data-state]"]`, o escríbelo como cadena junto al código que lo renderiza.

## Una regla falta solo en el sitio generado

Si un CMS o un componente escribe HTML que tus plantillas nunca mencionan, [comprueba las páginas generadas](./command.md#comprobar-las-páginas-generadas). Con `sources` y `content` en tu configuración, ejecuta:

```sh
npm install -D htmlparser2 css-select
npx frisket check --pages "dist/**/*.html"
```

Si enumera `.article table` y dice que conserves `"table"`, abre la página que nombra. Si la tabla debe estar ahí, añade `"table"` a [`keep`](./configuration.md#keep) y vuelve a generar. Si la comprobación pasa pero la regla sigue faltando, mira el HTML en disco. Una tabla que un script inserta después de cargarse la página también necesita `keep`; con Vite, [el servidor de desarrollo la nombra](./vite.md#captar-lo-que-añade-un-script) cuando se ejecuta el script.

## Se publica una regla que nada usa

Empieza con [`frisket why .card`](./command.md#por-qué-una-regla-se-quedó-o-se-fue) con las entradas de tu build. Sigue el archivo y la línea que te da, o revisa la entrada de `keep` que nombra. Para una lista de invitados larga, pregunta por un solo selector, como en `frisket why ".nav .dropdown-menu"`.

`frisket` conserva una regla siempre que no puede demostrar que no se usa. Los motivos habituales:

- **Un archivo muestra el nombre.** Una cadena que resulta ser `"card"` conserva `.card`, la `<table>` de un fixture de pruebas conserva `table { … }`, y cualquier archivo Markdown conserva los elementos que renderiza Markdown, `table` y `pre` entre ellos. Un archivo leído como palabras, como `.json`, `.yaml` o `.py`, muestra cada palabra que contiene. Ese es el precio de leer sin ejecutar: una regla de más, nunca una de menos. Deja fuera el archivo con una entrada `!` en `content`, como `"!**/*.stories.*"` para las stories, o acota tus globs de `--content`.
- **Se vuelve a leer la salida del build.** Con PostCSS, una carpeta de build que `.gitignore` no excluye se lee como cualquier otra, y nombra cada clase que conservó tu último build. Ignórala. El comando nunca lee su propia salida, y se salta cualquier archivo que empieza por `/*! frisket */`.
- **Se lee una copia de la hoja de estilos de un paquete.** Una copia que el source no reconoce, como una que editaste, nombra cada clase que contiene. Deja esa carpeta fuera de `--content`, o déjala fuera con una entrada `!`, como `"!vendor/**"`.
- **La regla no necesita nada que `frisket` compruebe.** `body`, `:root`, `[open]`, `@font-face`, `@keyframes` y `@property` siempre se quedan, ya que toda página tiene un body y una raíz, y el navegador asigna `open` por su cuenta.
- **Una clase dentro de `:not()` o `:where()`.** `.card:not(.flush)` solo necesita `card`. Una regla solo se elimina cuando falta una clase que exige.
- **El import no da con el source.** Importa un paquete por el nombre que reemplaza su source, como `@codenhub/styles`. Una ruta dentro de su carpeta `dist/` no da con él. Con PostCSS, Sass mete en la compilación lo que carga un `@use` antes de que se ejecute el plugin, así que enumera tu propio archivo Sass, o escribe ahí un `@import` de CSS simple con `.css`, como explica [el plugin de PostCSS](./postcss.md#qué-imports-reemplaza). Para `css(file)`, comprueba que el import llega a ese mismo archivo. Si PostCSS procesa el archivo directamente, pasa su ruta como `from` para que el plugin pueda reconocerlo.

## Una hoja de estilos de la lista se publica entera con Vite

```text
frisket/vite: no import reached node_modules/bootstrap/dist/css/bootstrap.css, so nothing was trimmed for it; import the file sources lists, as an import of another copy of it, such as a .min.css, ships whole.
```

El plugin recorta el archivo que enumera `sources` y nada más. Un import de `bootstrap.min.css` con `bootstrap.css` en la lista llega a otro archivo, que se publica entero. Importa el archivo que enumeras, y deja que Vite lo minifique. Si nada importa la hoja de estilos, nunca formó parte del build: quítala de `sources`. [El plugin de Vite](./vite.md#cuando-ningún-import-llega-a-una-hoja-de-estilos-de-la-lista) tiene el resto. Con PostCSS, el mismo import se publica entero sin ningún aviso, así que comprueba qué archivo importa la hoja de estilos.

```text
frisket/vite: no import reached src/scss/_buttons.scss, so nothing was trimmed for it; list the stylesheet a script or page imports, which Sass, Less, or Stylus compiles the files it uses into.
```

Un parcial de Sass se compila dentro de la hoja de estilos que lo usa con `@use`, y solo esa hoja de estilos llega a Vite. Enumera, en lugar del parcial, la hoja de estilos que importa tu script o tu página, como `src/styles.scss`.

## Un build dice que no se recortó nada

```text
frisket/vite: no import reached a .css file of the project, so nothing was trimmed; import the stylesheet to trim, or list a package's in sources.
```

Sin `sources`, los plugins recortan las hojas de estilos de tu proyecto a las que llega un import, y este build no llegó a ninguna. Mira cómo llega la hoja de estilos:

- **Viene de un paquete,** como la de Bootstrap. La hoja de estilos de un paquete solo se recorta una vez enumerada: añádela a `sources` por su ruta, como `"./node_modules/bootstrap/dist/css/bootstrap.css"`.
- **Está en `public/`,** que Vite copia tal cual, sin ningún import. Muévela junto a tus scripts e impórtala, como `import "./app.css";`.
- **Es Sass, Less o Stylus.** Sin `sources`, solo se recorta un archivo `.css`. Enumera tu hoja de estilos, como `sources: [css("./src/app.scss")]`, y el plugin recorta el CSS al que se compila, como describe [Una hoja de estilos Sass, Less o Stylus](./configuration.md#una-hoja-de-estilos-sass-less-o-stylus).

PostCSS nunca se entera de que un build terminó, así que dice `the project holds no .css file outside node_modules, so nothing was trimmed; list the stylesheet to trim in sources.` solo cuando la carpeta en la que se ejecuta no contiene ningún archivo `.css`, sin contar `node_modules` ni lo que excluye `.gitignore`. Ejecuta el build desde la raíz del proyecto, o enumera la hoja de estilos.

## Una hoja de estilos de sources se rechaza o no se puede leer

```text
css(./src/app.scss): the frisket command and build() compile no Sass, Less, or Stylus; list the .css file it compiles to instead, or trim it with the Vite or PostCSS plugin, which trims the CSS your build compiles from it.
```

El comando y `build()` leen una hoja de estilos tal como está en disco, y un archivo Sass, Less o Stylus no es CSS hasta que tu build lo compila. Enumera el archivo `.css` al que se compila, o la hoja de estilos compilada del paquete. O conserva el archivo y ejecuta el plugin de [Vite](./vite.md#una-hoja-de-estilos-sass-less-o-stylus) o de [PostCSS](./postcss.md#una-hoja-de-estilos-sass-less-o-stylus), que recorta el CSS que tu build compila a partir de él.

```text
css(./src/card.module.scss): frisket trims a CSS module only as a .module.css file; leave this one out of sources, and it ships whole.
```

El paso que compila un CSS module escrito en Sass, Less o Stylus también renombra sus clases, antes de que ningún plugin las vea. Déjalo fuera de `sources`.

```text
css(./src/app.scss): text is CSS, so it names a .css file; the CSS of a Sass, Less, or Stylus file is the one its build compiles.
```

`css(file, { text })` recibe CSS. Nombra la hoja de estilos que tienes en memoria con un archivo `.css`, como `css("./src/app.css", { text })`.

```text
cannot read bootstrap/dist/css/bootstrap.css; a package's stylesheet is listed by its path, as "./node_modules/bootstrap/dist/css/bootstrap.css": ENOENT: …
```

Una ruta en `sources` se lee desde el directorio de trabajo, no se resuelve como nombre de paquete. Escríbela desde la raíz del proyecto, empezando por `./node_modules/`.

## Una configuración no enumera ningún source

```text
frisket.config.mjs lists no sources, and no page of the project links one of its stylesheets; name the stylesheet to build, as in frisket build src/app.css --bundle, which trims each stylesheet it imports too.
```

El comando no encontró ninguna hoja de estilos que recortar: falta el `sources` de la configuración o está vacío, no se nombró ninguna después de `build`, y ninguna página que leyó enlaza un archivo `.css` del proyecto con una ruta escrita tal cual. Un enlace escrito con código de plantilla, como `{% static 'app.css' %}` de Django, no nombra ningún archivo que el comando pueda encontrar, ni tampoco lo hace una página que no lee, fuera de `content`. Nombra la hoja de estilos que enlaza tu layout, y añade `--bundle` para recortar también las hojas de estilos de tu proyecto que importa. La hoja de estilos de un paquete solo se recorta una vez enumerada en `sources`, como explica [Sin sources](./configuration.md#sin-sources). `build()` y `frisket/browser` fallan en su lugar con `build() lists no sources`, ya que nada les nombra una hoja de estilos: pasa `sources`.

## El comando no genera lo que enlaza una página

```text
the stylesheets the project's pages link need a folder to be written to; name it, as in frisket build -o dist.
```

Sin ninguna hoja de estilos nombrada y sin `sources`, el comando genera cada hoja de estilos que enlazan tus páginas, cada una en su propio archivo, así que `-o` nombra la carpeta que las contiene, como `-o dist`, en lugar de un archivo. Pon esa carpeta como `output` en la configuración para dejar de pasarla.

```text
--report names one file, and the project's pages link 2 stylesheets; name the stylesheet to build, as in frisket build src/app.css --bundle.
```

Un informe cubre una hoja de estilos, y tus páginas enlazan varias. Nombra después de `build` la hoja de estilos sobre la que informar, o da a cada una su propia configuración, con su propio `report`, en [una lista de configuraciones](./configuration.md#varias-hojas-de-estilos).

```text
the project's pages link css/app.css, which lies inside the output folder css; name another folder with -o.
```

El comando escribe cada hoja de estilos que enlazan tus páginas dentro de la carpeta de salida, en su ruta del proyecto, así que pasa por alto una hoja de estilos que ya está dentro de esa carpeta: escribirla reemplazaría el archivo que lee. Aquí todas las hojas de estilos que enlazan tus páginas están dentro de la carpeta de salida, como `css/app.css` con `-o css` o `-o .`. Nombra una carpeta que no contenga ninguna, como `-o dist`.

## Un plugin rechaza el archivo de configuración

`frisket()`, sin configuración, carga `frisket.config.js`, `.mjs`, `.ts` o `.mts` desde la carpeta en la que se ejecuta el build. Falla, nombrando el archivo:

- **`exports a list of configs, which only the frisket command builds`.** Un plugin recorta un solo conjunto de hojas de estilos, así que recibe una sola configuración. Pásale la que le corresponde, como `frisket(configs[0])`, o exporta un solo objeto. [Varias hojas de estilos](./configuration.md#varias-hojas-de-estilos) explica la lista.
- **`cannot load frisket.config.mjs: it awaits at its top level, so pass its config to the plugin instead`.** El plugin de Vite carga el archivo de inmediato, como hace `require`, algo que rechaza un archivo con un `await` en el nivel superior. Importa la configuración en `vite.config.mjs` y pásala, como `frisket(config)`.
- **`no frisket.config.js, … in /home/me/app`.** El build se ejecuta desde otra carpeta, o el archivo todavía no está escrito. Ejecútalo desde la raíz del proyecto, o pasa la configuración.

## Una clave de la configuración es desconocida

```text
frisket: frisket.config.mjs: unknown key "keeps"; did you mean "keep"?
```

Todas las vías, el comando, `build()` y los dos plugins, se detienen ante una clave que la configuración no contiene, en lugar de ignorarla: un `keep` mal escrito no conservaría nada, y un `dropUnreferenced` mal escrito no eliminaría nada, los dos sin decir ni una palabra. Cambia el nombre de la clave al que sugiere el mensaje. Sugiere una que solo difiere en mayúsculas y minúsculas, como `Content`, o en una o dos letras, como `dropUnrefrenced`. Cuando ninguna se parece, el mensaje enumera en su lugar todas las claves que contiene una configuración.

`guard` no es una de ellas, y el mensaje dice adónde va en su lugar: es la opción propia del plugin de Vite y va en su segundo argumento, como `frisket(config, { guard: false })`, ya que el comando y el plugin de PostCSS no la usan para nada.

## Se rechaza una entrada de keep

```text
frisket: frisket.config.mjs: keep holds "table td", which is not one element, class, id, attribute, or custom property name; …
```

Una entrada de [`keep`](./configuration.md#keep) es un nombre que un archivo podría mostrar: un elemento, una clase, un id, un atributo sin valor o una propiedad personalizada, como `"table"`, `".prose"`, `"#app"`, `"[data-theme]"` o `"--brand"`. Un selector completo como `"table td"` nombra dos, así que escribe cada uno como su propia entrada, o `".prose *"` para conservar todo lo que hay dentro de `.prose`.

[`--keep`](./command.md#opciones) acepta las mismas entradas, y su mensaje empieza por `--keep: keep holds`. Rechaza un patrón:

```text
frisket: --keep "/^modal-/" is a pattern, which the command line cannot give; …
```

La shell le pasa texto a `frisket`, que `keep` leería como un nombre. Nombra en su lugar cada clase, con llaves para varias, como `--keep ".modal-{open,backdrop}"`, o pon el patrón en el `keep` de la configuración, como `keep: [/^modal-/]`.

## Una entrada de content no coincide con ningún archivo

Todas las vías fallan en lugar de generar sin los archivos que nombraste, y el mensaje nombra la entrada. Cuando `frisket` puede saber por qué, lo dice en lugar del genérico "check the path":

- **`is a folder … not a file; name the files in it, as in "templates/**/*"`.** Una entrada nombra archivos, no carpetas. Añade un glob para los archivos que contiene.
- **`a * or ** does not enter node_modules, so name the folder to read one`.** Un comodín nunca se mete en `node_modules`, así que las páginas de demo de una dependencia no pueden conservar clases. Nombra la carpeta en la entrada: `"node_modules/@acme/ui/dist/**/*.js"`.
- **`a [ in a glob starts a set of characters, so write [[] for a bracket in a name`.** El archivo de una ruta como `src/routes/[slug]/page.svelte` se lee como un glob. Escribe `src/routes/[[]slug]/page.svelte`, o nombra el archivo exactamente, ya que una ruta literal que existe se lee tal cual.
- **`matches only files a ! entry leaves out`.** Una entrada `!` deja fuera todos los archivos que nombra la entrada, así que no lee nada. Quita la entrada, o acota la entrada `!`.
- **`is a folder, and leaves out no file`**, para una entrada `!`. Un glob nombra archivos, así que `!stories` no coincide con ninguno de los archivos de dentro de la carpeta. Escribe `!stories/**`.
- **`check the path, or run from the project root`**, del comando, y **`check the path, which is read from the Vite root`** o **`… the working directory`**, de los plugins. La entrada es relativa a esa carpeta, así que la misma entrada funciona desde una carpeta y no desde otra. Ejecuta desde la raíz del proyecto, o corrige la ruta.

Con Vite, una entrada que coincidía al arrancar y más tarde no coincide con nada, porque se eliminó su último archivo, no detiene el servidor; no lee nada hasta que aparece un archivo.

## Un bloque nunca se cierra

```text
frisket: src/widgets.css:4: a block opened here is never closed; frisket closed it at the end of the file.
```

Busca la `{` de apertura en la línea 4 de `src/widgets.css`. Añade la `}` correspondiente donde debería terminar el bloque. Si el bloque es una consulta `@media`, por ejemplo, puede que las reglas que lo siguen ahora solo se apliquen cuando la consulta coincide.

El build continúa. Por cada bloque abierto en una [hoja de estilos de `css(file)`](./configuration.md#una-hoja-de-estilos-propia-cssfile), el comando imprime un aviso en stderr y [`build()`](./command.md#desde-código-build) lo devuelve en `notices`. Vite registra una advertencia y PostCSS lo incluye en `result.warnings()`. La línea se refiere al archivo original, aunque la regla se recorte.

## Una hoja de estilos anida demasiados niveles

```text
frisket: src/widgets.css:1002: nests more than 1000 levels deep
```

frisket lee una hoja de estilos de hasta 1000 niveles de profundidad. Cada bloque cuenta un nivel, sea una regla, una at-rule como `@media` o una regla anidada en otra. Los selectores anidados unos en los paréntesis de otros, como en `:is(:not(.a))`, cuentan aparte, hasta 1000 en un mismo selector. Una hoja de estilos escrita por una persona queda muy por debajo de ambos límites, así que busca en la línea 1002 de `src/widgets.css` lo que una herramienta generó ahí, como una regla anidada en sí misma una y otra vez, o muchos bloques abiertos y nunca cerrados.

El build se detiene y no escribe nada. Los plugins de Vite y PostCSS fallan con el mismo mensaje, tras `frisket/vite:` o `frisket/postcss:`. Cuando el source de un paquete escribe CSS que anida demasiados niveles, el mensaje nombra el source en lugar de un archivo, como en `@acme/ui:1: nests more than 1000 levels deep`; infórmalo al paquete.

## Un selector anidado es demasiado largo

```text
frisket: src/widgets.css:18: a nested selector, with its parents written in, passes 1,000,000 characters
```

frisket juzga una regla anidada por su selector con los de sus padres escritos dentro: cada `&` representa los selectores del padre, y un selector sin `&` va detrás de ellos. Cada lista de selectores anidada en otra multiplica la longitud de los selectores que tiene debajo. `.a,.b{` anidado en sí mismo 20 niveles ocupa 149 bytes, y sus selectores superan 1 000 000 caracteres en el nivel 18. Pasada esa longitud, recortar la hoja tardaría minutos o se quedaría sin memoria, así que frisket se detiene.

Solo una hoja de estilos hostil o generada llega a este límite. Busca en la línea 18 de `src/widgets.css`, la de la regla cuyo selector lo supera, una lista de selectores anidada en sí misma una y otra vez. La línea es la del archivo tal como lo escribiste, antes de que `@compose` lo expanda. Escribe esas reglas sin anidar la lista en sí misma, o elimínalas si las generó una herramienta.

El build se detiene y no escribe nada, como con [una hoja de estilos que anida demasiados niveles](#una-hoja-de-estilos-anida-demasiados-niveles). Los plugins de Vite y PostCSS fallan con el mismo mensaje, tras `frisket/vite:` o `frisket/postcss:`. Cuando el source de un paquete escribe ese CSS, el mensaje nombra el source en lugar de un archivo, como en `@acme/ui:18: a nested selector, with its parents written in, passes 1,000,000 characters`; infórmalo al paquete.

## A un comentario keep le falta el inicio o el final

```text
frisket: src/widgets.css:12: /* frisket keep start */ has no end; frisket kept every rule after it to the end of its block.
frisket: src/widgets.css:30: /* frisket keep end */ has no start; frisket ignored it.
```

El inicio y el final de un [comentario keep](./configuration.md#conservar-una-regla-desde-su-hoja-de-estilos) solo se emparejan en el mismo nivel: un inicio dentro de un bloque `@media` o de una regla termina en el primer final dentro de ese mismo bloque. Añade el `/* frisket keep end */` que falta donde terminan las reglas conservadas, o quita el final que quedó de una edición anterior. Hasta entonces, un inicio conserva cada regla que lo sigue hasta el final de su bloque, la forma segura de equivocarse, y un final no hace nada.

El build continúa, y el aviso te llega como en el caso de [un bloque que nunca se cierra](#un-bloque-nunca-se-cierra): en stderr desde el comando, en `notices` desde `build()`, como advertencia de Vite o en `result.warnings()` de PostCSS.

## `@compose` rechaza una variante

```text
frisket/vite: src/app.css:4: no source gives the variant "sm" in "sm:primary"
frisket/vite: src/app.css:4: @compose takes one variant per class, not "md:hover:btn"
```

Una clase dentro de `@compose` acepta las variantes que tus sources enumeran en su tabla `variants`, una por clase. Para el primer mensaje, comprueba cómo está escrito, y que el source que enumera `sm` está en `sources`: una hoja de estilos de [`css(file)`](./configuration.md#una-hoja-de-estilos-propia-cssfile) no enumera ninguna. Para el segundo, compón `hover:btn` en una clase propia y compón esa bajo `md`. [Componer clases](./composing.md#errores) enumera todos los errores de `@compose`.

## El comando no escribe la salida

`holds something this command did not write` significa que el archivo de `--output` no empieza con la cabecera que escriben `frisket build` o `chs build`, y no está vacío. El comando no reemplaza un archivo del que no puede saber si es un build, así que una ruta mal escrita nunca borra una plantilla. Si es un build antiguo, como la salida de `chi build`, que no tiene cabecera, bórralo o muévelo una vez.

## Un import se ignora o se rechaza con PostCSS

`follows @import …, which frisket replaces with rules` y `has conditions (…), which frisket cannot keep` son el plugin protegiéndote de la propia regla de CSS por la que un `@import` después de una regla se ignora en silencio. [Plugin de PostCSS](./postcss.md#las-reglas-de-orden-de-los-imports) muestra cada uno con su solución: sube el otro import, y quita la condición del import de un paquete.

`which frisket cannot write around the @import "…"` significa que una hoja de estilos de la lista que importas con una condición, como `layer(vendor)`, empieza con un `@import` propio, que caería dentro de `@layer vendor { … }`, donde los navegadores lo ignoran. Con el comando, enumera también ese archivo en `sources`, para que sus reglas vayan ahí en su lugar. Con PostCSS, importa la hoja de estilos tal cual, o importa tú mismo el archivo que importa, encima de ella, con la misma condición.

## Un bundle se detiene en un import

`names no file frisket can find to bundle` significa que, con [`bundle`](./configuration.md#bundle) activado, un `@import` no llega a nada en disco, y el comando no escribe una hoja de estilos cuyo import daría un 404. Comprueba la ruta, que es relativa a la hoja de estilos que contiene el import, o instala el paquete que nombra. Un import de una URL, como `https://…`, o de una ruta desde la raíz de tu sitio, como `/print.css`, nunca se busca, así que no es el que falla.

`would follow the rules of src/base.css in the output … import src/fonts.css before src/base.css` significa que un archivo que incorpora el bundle contiene un `@import` de una URL, y los archivos importados antes que él traen primero sus reglas, así que el navegador se lo saltaría. Importa primero el archivo que lo contiene, o mueve el `@import` de la URL al principio de tu primera hoja de estilos. Con una condición en el import exterior, como `@import "./fonts.css" print`, el import de la URL caería dentro de `@media print { … }`, donde los navegadores también lo ignoran: importa ese archivo tal cual.

`names a file outside its package` significa que, con [`bundle`](./configuration.md#bundle) activado, una hoja de estilos en `node_modules` importa un archivo fuera de su propio paquete, y `resolves to …, outside the package` significa que el `style`, el `exports` o el `main` de un paquete lleva fuera del paquete. El bundle escribiría ese archivo en tu hoja de estilos, así que el comando se detiene y no escribe nada. Infórmalo al paquete. `is not a .css file; the bundle imports only CSS` significa que un `@import` llega a un archivo que no termina en `.css`, que el bundle no incorpora. Importa la hoja de estilos misma.

## Se rechaza una copia en assets/

`cannot copy src/img/dot.png to static/assets/dot-1a2b3c4d.png: a file there holds other bytes` significa que, con [`bundle`](./configuration.md#bundle) activado, un archivo que nombra un `url()` se copiaría encima de un archivo distinto que ya está en `assets/` junto a la salida. Una copia se nombra por sus bytes, así que una copia antigua nunca choca con una nueva: el archivo que está ahí lo escribió otra cosa, o se editó después de que el build lo copiara. El comando nunca lo reemplaza, ya que puede ser tuyo, y no escribe nada. Mueve o renombra ese archivo, o bórralo si sabes que es una copia antigua.

`url() names src/img/missing.png, which is no file, so the bundle leaves it as written` es un aviso, no un fallo: la ruta se reescribe para llegar al mismo sitio desde la salida, y no se copia nada. Eso es lo correcto cuando tu servidor sirve la ruta desde otro sitio, como una carpeta que reúne `collectstatic` de Django; si no, corrige la ruta en la hoja de estilos.

`node_modules/kit/kit.css: url(../../.env) names a file outside its package node_modules/kit` significa que, con `bundle` activado, una hoja de estilos en `node_modules` nombra en un `url()` un archivo fuera de su propio paquete, que el bundle copiaría adonde tu sitio lo sirve. El comando se detiene y no escribe nada. Tus propias hojas de estilos pueden nombrar cualquier archivo, y las de un paquete solo los suyos, así que infórmalo al paquete.

`src/app.css: @compose btn from node_modules/kit/kit.css: url(../../.env) names a file outside its package node_modules/kit` significa lo mismo para una regla que `@compose` copia de la hoja de estilos de un paquete a la tuya. Tu hoja de estilos puede nombrar cualquier archivo, así que el `url()` se juzga desde el archivo del paquete donde se escribió, y solo en una regla que el recorte conserva. El comando se detiene y no escribe nada. Deja de componer esa clase desde el paquete, o infórmalo al paquete.

## Un error nombra un archivo que frisket no puede leer

`cannot read "…" (EACCES); fix its permissions or add it to .gitignore.` Los plugins leen todo el proyecto, y también el comando cuando ningún `content` nombra sus archivos, así que un archivo ilegible en cualquier parte de él, como un volumen de base de datos o un socket que dejó atrás un contenedor, detiene el build en lugar de dejar fuera sus clases en silencio. Corrige sus permisos, o añádelo a `.gitignore` para que no se lea. Para un archivo de `content`, el consejo es quitarlo de `content`, y para un `.gitignore` ilegible, que se lee antes de que se aplique ninguna regla, eliminar el archivo.

## Node.js es demasiado antiguo

`needs Node.js 24 or newer; this is Node.js …` viene tanto del comando como de los dos plugins, antes de que se ejecute nada más. Vite 5 todavía funciona con Node.js 18, así que un proyecto puede cumplir el mínimo de Vite y no llegar al de `frisket`. Actualiza Node.js.

## Si nada de esto funciona

Escribe un [informe](./configuration.md#report), como `frisket build --report frisket-report.json`: enumera cada selector eliminado y los nombres que le faltan, así que buscar en él el selector de la regla te dice qué nombre mostrar en un archivo o añadir a `keep`. O genera con `frisket build --no-minify` y lee la salida: contiene exactamente lo que se conservó, una declaración por línea, lo que muestra si se encontró una clase. La [referencia de la API](../reference/index.md) (en inglés) tiene la firma exacta de cada export.
