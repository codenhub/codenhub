---
title: Plugin de PostCSS
description: Configuración, su lugar antes de postcss-import, una hoja de estilos Sass, Less o Stylus, las reglas de orden de los imports que impone y lo que lee en cada ejecución.
order: 5
source: 5a55426b79b047536dc54ad4125d54bfc5c4eb15
---

# Plugin de PostCSS

`frisket/postcss` es para un build que ejecuta PostCSS pero no Vite, como `postcss-cli`, un `postcss-loader` de webpack o un framework que lee `postcss.config.mjs`. Recorta una hoja de estilos que enumeras con `css(file)` cuando PostCSS procesa ese archivo. También pone las reglas recortadas donde estaba un `@import` que reemplaza un source, así que la salida es CSS simple, se ejecute o no después de él una herramienta que pone los imports en línea.

## Configuración

```js
// postcss.config.mjs
import frisket from "frisket/postcss";
import postcssImport from "postcss-import";

import config from "./frisket.config.mjs";

export default {
  plugins: [frisket(config), postcssImport()],
};
```

`frisket(config)` recibe el mismo objeto que exporta un [archivo de configuración](./configuration.md). `postcss` 8.1.0 o posterior tiene que estar instalado en el proyecto, con Node.js 24 o posterior.

**Va antes de `postcss-import`.** `postcss-import` pone en línea cada `@import` que puede resolver, así que después de que se ejecuta no queda ningún import que `frisket` pueda reemplazar, y se publica la hoja de estilos completa. `postcss-import` en sí es opcional: sin él, los imports que `frisket` no reemplaza se quedan como reglas `@import` para que las cargue el navegador o la siguiente herramienta.

Si tu JavaScript importa `./app.css`, enumera `css("./src/app.css")` en `sources` y conserva ese import. El plugin recorta `src/app.css` en el sitio. Con la API de PostCSS, pasa la ruta del archivo como `from` para que el plugin sepa qué archivo tiene.

Sin `sources`, el plugin enumera cada archivo `.css` del proyecto fuera de `node_modules` cuando arranca, y recorta cada uno que procesa o al que llega un import, como explica [Sin sources](./configuration.md#sin-sources). El CSS compilado desde un archivo Sass, Less o Stylus no es uno de ellos: pasa entero hasta que enumeras ese archivo, como muestra [Una hoja de estilos Sass, Less o Stylus](#una-hoja-de-estilos-sass-less-o-stylus). Cuando el proyecto no contiene ningún archivo `.css`, el plugin añade una advertencia a `result.warnings()`:

```text
the project holds no .css file outside node_modules, so nothing was trimmed; list the stylesheet to trim in sources.
```

La hoja de estilos puede importar a su vez otro archivo de la lista.

```css
/* src/app.css */
@import "./vendor/widgets.css";

.page {
  max-width: 60rem;
}
```

Con `css("./src/vendor/widgets.css")` entre los sources, el `@import` se convierte en las reglas de `widgets.css` que usan tus archivos. Enumera los dos archivos y el plugin recorta cada uno una sola vez, y conserva `.page` solo si tus archivos lo usan o `keep` lo nombra.

### Un framework que toma los plugins por su nombre

Next.js y Angular toman un plugin de PostCSS por su nombre, con opciones que leen de JSON o que pasan tal cual, así que ahí no se puede escribir una configuración que contenga sources. Nombra el plugin con opciones vacías, y carga el [archivo de configuración](./configuration.md#el-archivo-de-configuración) que lee el comando, desde el directorio de trabajo, la primera vez que se ejecuta:

```js
// postcss.config.mjs, en Next.js
export default {
  plugins: { "frisket/postcss": {} },
};
```

`frisket()` sin argumentos hace lo mismo en cualquier lugar. Un archivo de configuración que falta hace fallar la hoja de estilos, nombrando los archivos que buscó, y lo mismo pasa con uno que exporta una [lista de configuraciones](./configuration.md#varias-hojas-de-estilos), que solo genera el comando. `require("frisket/postcss")` devuelve el propio plugin, como lo llaman `postcss-load-config` y el build con webpack de Next.js, así que funciona tanto si el host lo importa como si lo carga con `require`: JavaScript nunca llegó a decidirse por una sola forma de cargar un módulo.

### Una hoja de estilos Sass, Less o Stylus

Un build que compila Sass, Less o Stylus ejecuta PostCSS sobre el CSS compilado y nombra el archivo fuente como el que se procesa, como hacen el `postcss-loader` de webpack, Next.js y Angular. Turbopack, el bundler por defecto de Next.js, lo nombra con un `.css` de regalo, como `app/globals.scss.css`, y el plugin toma ese nombre como el del archivo Sass. Enumera ese archivo, y el plugin recorta su CSS compilado en el sitio, como recorta un archivo `.css` de la lista:

```js
// frisket.config.mjs
export default {
  sources: ["./src/styles.scss"],
};
```

Sus clases se leen del CSS que entrega cada ejecución, nunca del Sass. Lo mismo pasa con las clases que el [`@compose`](./composing.md#las-clases-propias-de-tu-hoja-de-estilos) de una hoja de estilos Sass toma de ella misma, la enumeres o no. No reemplaza ningún `@import`, ya que el preprocesador ya ha compilado dentro lo que usa el archivo. Con la API de PostCSS, pasa la ruta del archivo Sass como `from`. [Configuración](./configuration.md#una-hoja-de-estilos-sass-less-o-stylus) enumera lo que se cumple en todas las vías.

## Qué imports reemplaza

- **El import de un paquete**, por su nombre exacto: `@import "@codenhub/styles";` se reemplaza y `@import "@codenhub/styles/tw";` no, salvo que el source también lo enumere. Cuentan tanto `@import "…"` como `@import url("…")`, y también el `~` de webpack, como en `@import "~@codenhub/styles"`, el `npm:` de Parcel, como en `@import "npm:@codenhub/styles"`, y el `pkg:` de Sass, como en `@import "pkg:@codenhub/styles"`.
- **El import de una hoja de estilos**, por el archivo al que llega desde la hoja de estilos que lo importa, lo escriba como lo escriba. Con `"./node_modules/bootstrap/dist/css/bootstrap.css"` en `sources`, se reemplaza cada uno de estos:

  ```css
  @import "bootstrap/dist/css/bootstrap.css";
  @import "bootstrap/dist/css/bootstrap"; /* se añade .css a una ruta que no lo tiene */
  @import url("bootstrap/dist/css/bootstrap.css");
  @import "~bootstrap/dist/css/bootstrap.css";
  @import "npm:bootstrap/dist/css/bootstrap.css"; /* el prefijo de Parcel */
  @import "bootstrap"; /* la hoja de estilos propia del paquete */
  ```

  Un paquete se encuentra como lo encuentra Node.js, en el `node_modules` más cercano por encima de la hoja de estilos que lo importa, y también a través de un enlace de pnpm. Su nombre a secas llega al archivo que dan sus `exports` bajo la condición `style`, y si no, su campo `style`, como lo leen `postcss-import` y el `css-loader` de webpack. Una ruta relativa o absoluta, como `./vendor/widgets.css` o `../vendor/widgets`, llega a su archivo de la misma manera, añadiendo `.css` cuando no hay ningún archivo en esa ruta. Cualquier otro archivo se deja como está, aunque se llame `widgets.css` y esté en otro lugar, o sea `bootstrap.min.css` junto al `bootstrap.css` de la lista.

- **Desde Sass, enumera el archivo Sass, o importa CSS simple.** Sass compila dentro, antes de que se ejecute PostCSS, una hoja de estilos que carga con `@use`, `@forward` o un `@import` sin `.css`, incluida una URL `pkg:` de Sass como `@use "pkg:bootstrap/dist/css/bootstrap"`, así que no queda ningún import que reemplazar: con solo `bootstrap.css` en la lista, la hoja de estilos entera se publica sin ningún aviso. Enumera en su lugar tu propio archivo Sass, como `css("./src/styles.scss")`, y el plugin recorta todo lo que se compiló dentro de él, las reglas de Bootstrap con las tuyas, como describe [Una hoja de estilos Sass, Less o Stylus](#una-hoja-de-estilos-sass-less-o-stylus). Para seguir enumerando `bootstrap.css`, escribe un `@import` con `.css`, que Sass deja tal como está escrito para el plugin: `@import "bootstrap/dist/css/bootstrap.css"`, o `@import "pkg:bootstrap/dist/css/bootstrap.css"`, que llega al archivo al que llegaría el importador de paquetes de Sass.

El import de una hoja de estilos de la lista puede llevar condiciones, y las reglas recortadas caen dentro de los bloques que nombran, como las aplica un navegador al archivo que importa. `@import "./vendor/widgets.css" layer(vendor) print;` se convierte en `@media print { @layer vendor { … } }`: `@media` por fuera, después `@supports` y después `@layer`, anidados como los anida `postcss-import`. Una capa que declara la hoja de estilos cae dentro de `vendor`, como `vendor.base`, que es también lo que hace tu navegador con el import nativo.

Las reglas recortadas mantienen sus rutas relativas de `@import` y `url()` llegando a los mismos archivos, reescritas desde la carpeta de la hoja de estilos que importa. Para eso PostCSS tiene que saber qué archivo está procesando, algo que le dice cualquier bundler; con la API de PostCSS, pasa `from`.

Cuando activas los source maps en PostCSS, por ejemplo con `map: { inline: false }` en `process()`, las reglas y las declaraciones de `css("./src/widgets.css")` apuntan a sus líneas y columnas originales en `src/widgets.css`. Una regla producida por `@compose` apunta a la regla que la pidió. PostCSS decide si el mapa incluye la hoja de estilos original. Los sources que generan CSS desde código no tienen una hoja de estilos original que mapear.

A diferencia [del comando](./command.md) y del [plugin de Vite](./vite.md), este plugin no dice cuánto conservó de cada hoja de estilos: PostCSS solo le da a un plugin advertencias para expresarse, que herramientas como Next.js muestran como problemas que hay que arreglar, y una hoja de estilos más pequeña no es ningún problema. Para ver las cifras, ejecuta el comando con la misma configuración. Solo lee los archivos que nombras y necesita un archivo que escribir, así que nombra los archivos en los que vive tu marcado y una salida fuera de los archivos del proyecto:

```sh
npx frisket build -c "src/**/*.{html,js,jsx,ts,tsx}" -o node_modules/.cache/frisket/figures.css
```

El comando minifica con Lightning CSS cuando está instalado, así que sus cifras son los tamaños minificados, cercanos a lo que publica tu build pero no iguales.

El CSS de un source con una hoja de estilos propia, como `@codenhub/icons`, se añade al final de cada hoja de estilos que hace el import al que sigue ese source, que ahí es `@codenhub/icons`. Impórtalo desde una sola hoja de estilos, y su CSS llega una sola vez.

Una hoja de estilos que no está en la lista y no importa nada que algún source reemplace o siga no necesita recorrer el proyecto. Tu hoja de estilos global se puede recortar mientras el CSS module de un componente se queda entero; enumera también el módulo, y conserva las clases que leen los archivos que lo importan, como explica [CSS modules](./configuration.md#css-modules).

## Las reglas de orden de los imports

Un import reemplazado se convierte en reglas, y CSS ignora un `@import` que va después de una regla, tanto en los navegadores como en `postcss-import`. Por eso el plugin detiene el build en lugar de dejar que un import desaparezca sin avisar. Estos casos fallan:

**Un `@import` después de uno reemplazado.**

```css
@import "@codenhub/styles";
@import "./theme.css";
```

```text
frisket/postcss: @import "./theme.css" follows @import "@codenhub/styles", which frisket replaces with rules, and an @import after a rule is ignored; move it above @import "@codenhub/styles".
```

Sube el otro import por encima del reemplazado. Para `@codenhub/styles` y `@codenhub/icons` eso no cambia nada: sus reglas están en capas de cascada, así que su lugar en el archivo no cambia qué regla gana. Dos imports reemplazados pueden ir uno detrás de otro, y cualquier import puede ir antes que ellos.

Esto también se aplica al import al que sigue un source, ya que sigue siendo un `@import`. Un proyecto con los dos paquetes importa primero `@codenhub/icons`:

```css
@import "@codenhub/icons";
@import "@codenhub/styles";
```

**El import de un paquete con condiciones.**

```css
@import "@codenhub/styles" layer(vendor);
```

```text
frisket/postcss: @import "@codenhub/styles" has conditions (layer(vendor)), which frisket cannot keep; import it plainly.
```

El source de un paquete ordena sus propias capas, y envolver sus reglas en `layer(vendor)` las anidaría bajo las tuyas y cambiaría qué regla gana, así que el plugin se niega. Quita la condición. Una hoja de estilos de la lista sí acepta sus condiciones, como arriba.

**Condiciones alrededor de una hoja de estilos que conserva un `@import`.**

```css
@import "./vendor/widgets.css" layer(vendor); /* y widgets.css empieza con @import "./reset.css"; */
```

```text
frisket/postcss: @import "./vendor/widgets.css" has conditions (layer(vendor)), which frisket cannot write around the @import "./vendor/reset.css" it holds; import it plainly.
```

Un `@import` dentro de `@layer vendor { … }` se ignora, así que el plugin se niega en lugar de eliminar `reset.css` sin avisar. Importa `widgets.css` tal cual, o importa tú mismo `reset.css` encima, con las mismas condiciones.

Cada error apunta a la línea del import, igual que PostCSS informa de un error de sintaxis.

## Qué lee, y cuándo

El plugin lee cada archivo bajo el directorio de trabajo, según las reglas de [Cómo se encuentran las clases](./finding-classes.md#los-plugins), y los archivos que nombra `content`, cada entrada leída de forma relativa al directorio de trabajo. Ejecuta tu build desde la raíz del proyecto: para el plugin, el proyecto es el directorio de trabajo.

En cada ejecución, y por cada hoja de estilos que el plugin modifica, vuelve a enumerar los archivos del proyecto, pero solo lee los que cambiaron desde la última vez que los leyó, por su tamaño y su fecha de modificación, y los archivos creados desde entonces. Un archivo cambiado en los dos segundos anteriores a que el plugin lo leyera se vuelve a leer en la siguiente ejecución, ya que el reloj de un sistema de archivos puede no reflejar una segunda edición tan rápida. Cuando una hoja de estilos de `css(file)` cambia las clases que define, el plugin vuelve a leer todos los archivos, ya que ellas deciden qué palabras son clases; un cambio que las deja como estaban, como un color nuevo, no vuelve a leer ningún archivo.

No tiene una carpeta de salida del build que dejar fuera, como sí la tiene el plugin de Vite. Si la salida de tu build está dentro del proyecto y no en `.gitignore`, sus clases se leen y sus reglas se conservan. Añádela a `.gitignore`.

Para que un bundler en modo watch vuelva a procesar la hoja de estilos cuando cambia una plantilla, el plugin le informa, como dependencias de directorio, de la carpeta de cada entrada de `content` y de cada carpeta del nivel superior del proyecto que contiene un archivo que leyó, como `src`. Cualquier otro archivo que leyó, como `index.html` en el nivel superior o un `.gitignore` por encima del proyecto, es una dependencia de archivo. Un bundler que respeta los mensajes de dependencias de PostCSS, como hacen el `postcss-loader` de webpack y Vite, vuelve a generar por su cuenta.

Nunca informa de la propia carpeta del proyecto, que contiene la salida del build y `node_modules`: un bundler que la vigilara volvería a generar cada vez que escribe su propia salida, y Angular le pasaría a esbuild cada archivo que contiene. Así, un archivo creado en el nivel superior del proyecto, o en una carpeta nueva de ese nivel, se lee en el siguiente build en lugar de iniciar uno. Una carpeta que lee el plugin se vigila, así que mantén la salida del build en `.gitignore`, y fuera de una entrada de `content` como `**/*.html`, que lee lo que `.gitignore` excluye.

Para el archivo que está procesando PostCSS, el plugin recorta las reglas que recibe, incluidos los cambios que hizo un plugin anterior. Las hojas de estilos importadas las vuelve a leer del disco en cada ejecución.

Si una hoja de estilos de `css(file)` termina con [un bloque sin cerrar](./troubleshooting.md#un-bloque-nunca-se-cierra), el plugin añade una advertencia a `result.warnings()` y continúa.

## Errores

La configuración se comprueba cuando se llama a `frisket(config)`, con los mismos mensajes que el [plugin de Vite](./vite.md#errores), empezando por `frisket/postcss:`: un Node.js anterior a 24, una clave que la configuración no contiene, como `frisket/postcss: the configuration: unknown key "keeps"; did you mean "keep"?`, una entrada que no es un source, un source sin `delivery`, un `content` que no es un array de cadenas no vacías, o una entrada de `keep` que no es un solo nombre.

Los demás detienen el procesamiento de la hoja de estilos:

- sin `config`, ningún archivo de configuración en el directorio de trabajo, como `frisket/postcss: no frisket.config.js, frisket.config.mjs, frisket.config.ts, or frisket.config.mts in /home/me/app; write one that lists the sources, or pass frisket({ sources: [...] }).`;
- sin `config`, un archivo de configuración que no pasa una de las comprobaciones de arriba, nombrado por el archivo, como `frisket/postcss: frisket.config.mjs: unknown key "keeps"; did you mean "keep"?`;
- sin `config`, un archivo de configuración que exporta una lista, como `frisket/postcss: frisket.config.mjs exports a list of configs, which only the frisket command builds, each as its own output; a plugin takes one config, so export one object, or pass frisket({ sources: [...] }).`;
- los dos errores de orden de los imports de arriba;
- una hoja de estilos de `css(file)` que no se puede leer, como `frisket/postcss: cannot read ./app/global.scss: ENOENT: …`. El plugin comprueba cada archivo de la lista en su primera ejecución, también uno Sass, Less o Stylus, así que una errata en `sources` detiene el build aunque ninguna hoja de estilos importe el archivo, como en las demás vías. Después de un fallo lo vuelve a comprobar en la siguiente ejecución, así que crear el archivo no requiere reiniciar. `css(file, { text })` no lee ningún archivo, así que no se comprueba. Una ruta que empieza por un nombre en lugar de `./`, `../` o `/` añade una pista cuando `node_modules` contiene ese archivo, como `frisket/postcss: cannot read bootstrap/dist/css/bootstrap.css; a package's stylesheet is listed by its path, as "./node_modules/bootstrap/dist/css/bootstrap.css": ENOENT: …`, ya que un nombre de paquete en `css()` se lee como una carpeta del proyecto;
- `frisket/postcss: cannot write the report /home/me/app/dist/frisket.json: …`, seguido del motivo, cuando `report` nombra un archivo que no puede escribir;
- `frisket/postcss: content "../shared/**/*.htm" matches no file in /home/me/app; check the path, which is read from the working directory.`, o una causa más probable, como en [Solución de problemas](./troubleshooting.md#una-entrada-de-content-no-coincide-con-ningún-archivo);
- `frisket/postcss: cannot read "src/secret.txt" (EACCES); fix its permissions or add it to .gitignore.`;
- un `@compose` que no se puede expandir, como `frisket/postcss: src/app.css:4: no source composes "btn"`, que enumera [Componer clases](./composing.md#errores);
- una hoja de estilos anidada más de 1000 niveles, como `frisket/postcss: src/app.css:1002: nests more than 1000 levels deep`, que explica [Solución de problemas](./troubleshooting.md#una-hoja-de-estilos-anida-demasiados-niveles);
- un selector anidado de más de 1 000 000 caracteres con los de sus padres escritos dentro, como `frisket/postcss: src/app.css:18: a nested selector, with its parents written in, passes 1,000,000 characters`, que explica [Solución de problemas](./troubleshooting.md#un-selector-anidado-es-demasiado-largo);
- un source que falla, nombrado en el mensaje.

## Siguiente

[Componer clases](./composing.md) construye una clase propia a partir de las clases de tus sources. [Escribir un source](./writing-a-source.md) es para un autor cuyo paquete debería participar en un build.
