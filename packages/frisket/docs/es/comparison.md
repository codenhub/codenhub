---
title: Comparado con PurgeCSS
description: Lo que rompen frisket y PurgeCSS en proyectos escritos como nueve stacks comunes escriben las clases, lo que cada uno conserva y elimina de Bootstrap, de Bulma y de una hoja de estilos de casos límite, cuánto tarda cada uno y dónde es mejor opción cada uno, con las entradas y los comandos para que lo compruebes tú mismo.
order: 11
source: 960eb3e5a3f2adfd3c1ad8fa06b0c7fb6158267a
---

# Comparado con PurgeCSS

PurgeCSS es el recortador que la mayoría de los proyectos ya usa, así que es contra el que hay que medir `frisket`. Esta página ejecuta ambos sobre las mismas hojas de estilos y los mismos archivos, y enumera lo que conservó cada uno, lo que eliminó cada uno y cuánto tardó cada uno. Una comparación escrita por una de las dos partes merece una ceja levantada, así que todas las entradas y todos los comandos están al [final de la página](#entradas), y puedes volver a ejecutarla con las versiones que tengas.

Medido con `frisket` en la versión con la que se publican estas páginas, PurgeCSS 9.1.0 mediante su propio comando, Bootstrap 5.3.9 y Bulma 1.0.4, en Node.js 26.13.1 y Windows 11. Fuera de [Lo que rompe cada uno](#lo-que-rompe-cada-uno), ninguna de las dos salidas está minificada, así que los tamaños comparan las reglas que conservó cada uno.

## Cómo decide cada uno

La diferencia detrás de casi todas las filas de abajo es qué cuenta como un uso.

- **PurgeCSS** divide cada archivo en palabras, por defecto cada secuencia de letras, dígitos, `-` y `_`, y conserva un selector cuando sus clases, etiquetas e ids están entre las palabras. Una palabra cuenta esté donde esté: un nombre de etiqueta, un id, el nombre o el valor de un atributo, o texto en prosa.
- **`frisket`** lee cada archivo según su lenguaje y cuenta una palabra solo en su papel: un nombre de etiqueta es un elemento, un valor de `class` contiene clases, un nombre de atributo es un atributo, como describe [Cómo se encuentran las clases](./finding-classes.md). El valor de un atributo que puede contener clases, como `class`, un atributo `data-` o el `enter-active-class` de un componente, contiene clases, y el valor de uno que HTML define de otra forma, como `role`, `href` o `type`, no contiene ninguna. El valor de un selector de atributo nunca es obligatorio, ya que un script puede cambiarlo.

Así, PurgeCSS conserva más donde una clase comparte nombre con una etiqueta, un id o un atributo, y `frisket` conserva más donde una hoja de estilos selecciona por el valor de un atributo.

## Lo que rompe cada uno

Nueve proyectos pequeños, cada uno escrito como uno de los stacks escribe las clases, con el HTML que renderizan sus páginas en cada estado al que llegan: un menú mientras se abre y mientras se cierra, un modal abierto, una tabla tal como la construye el navegador. Una regla hace falta cuando uno de sus selectores coincide con un elemento de esas páginas, y se pierde cuando la hoja de estilos recortada ya no contiene ese selector. Cada celda da los selectores necesarios perdidos, sobre los que necesitan las páginas, y el tamaño de la salida, minificada con Lightning CSS en ambos casos. Las dos herramientas se ejecutan con la configuración que da su documentación, PurgeCSS con su extractor por defecto, y el caso de Bootstrap les da a las dos los nombres de la página de [Bootstrap](./frameworks/bootstrap.md), como `keep` y como `safelist`.

| Stack                                                                      | `frisket`                       | PurgeCSS                        |
| -------------------------------------------------------------------------- | ------------------------------- | ------------------------------- |
| `<Transition>` de Vue, por sus clases y por su nombre                      | 0 de 25 perdidos, 790 bytes     | 13 de 25 perdidos, 434 bytes    |
| `<CSSTransition classNames>` de React Transition Group                     | 0 de 5 perdidos, 279 bytes      | 4 de 5 perdidos, 37 bytes       |
| Una tabla escrita sin `<tbody>`                                            | 0 de 4 perdidos, 156 bytes      | 3 de 4 perdidos, 31 bytes       |
| `<Transition enterFrom>` de Headless UI en React                           | 0 de 11 perdidos, 406 bytes     | 0 de 11 perdidos, 405 bytes     |
| `x-transition` y `:class` de Alpine                                        | 0 de 12 perdidos, 477 bytes     | 0 de 12 perdidos, 476 bytes     |
| `wire:loading.class` de Livewire y `@class` de Blade                       | 0 de 6 perdidos, 194 bytes      | 0 de 6 perdidos, 193 bytes      |
| `clsx` con claves abreviadas, en React                                     | 0 de 7 perdidos, 243 bytes      | 0 de 7 perdidos, 242 bytes      |
| Bootstrap 5.3.9 y su script, con la lista `keep` de la página de Bootstrap | 0 de 137 perdidos, 30 976 bytes | 0 de 137 perdidos, 31 746 bytes |
| Bulma 1.0.4 y el script de su documentación                                | 0 de 76 perdidos, 142 869 bytes | 0 de 76 perdidos, 142 871 bytes |

- **Las transiciones con nombre de Vue.** `<Transition name="fade">` hace que Vue añada `fade-enter-active`, `fade-leave-to` y cuatro más mientras un elemento entra o sale, y `v-enter-active` y el resto si no tiene nombre. Ningún archivo escribe esos nombres, así que PurgeCSS elimina las reglas, y el elemento aparece y desaparece de golpe. `frisket` lee el nombre y las conserva. Los dos conservan las clases escritas en `enter-active-class` y sus hermanos.
- **React Transition Group.** `<CSSTransition classNames="alert">` añade `alert-enter`, `alert-enter-active`, `alert-exit` y `alert-exit-active`; PurgeCSS solo conserva `.alert`.
- **Una tabla sin `<tbody>`.** El navegador añade `<tbody>` alrededor de las filas escritas directamente en una `<table>`, y `<colgroup>` alrededor de una `<col>`, así que `tbody tr:nth-child(odd)` las pinta a rayas. PurgeCSS no encuentra ningún `tbody` en el archivo y elimina la regla.

Donde ninguno pierde nada, los tamaños difieren en uno o dos bytes. Donde PurgeCSS es más pequeño, lo es por las reglas que necesitaban las páginas. El caso de Bootstrap también nos dejó en evidencia a nosotros: encontró un nombre que faltaba en la lista de la página de Bootstrap, `h3`, la etiqueta de la cabecera del popover; la página ya lo enumera.

Los proyectos están en [`fixtures/breakage`](https://github.com/codenhub/codenhub/tree/main/packages/frisket/fixtures/breakage), y cada cambio en `frisket` los ejecuta como pruebas que fallan cuando pierde una regla necesaria. `node src/breakage/compare.ts`, ejecutado en `packages/frisket` del repositorio, imprime esta tabla.

## Bootstrap

Una página con una navbar, un menú desplegable, un modal, un collapse, un tooltip, un popover, un offcanvas, un toast, un carrusel, dos encabezados y un botón deshabilitado, contra el `bootstrap.css` completo, de 280 620 bytes.

| Qué                                                               | `frisket`    | PurgeCSS     | Por qué                                                                                                                                                                                                      |
| ----------------------------------------------------------------- | ------------ | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Tamaño de la salida                                               | 28 124 bytes | 29 007 bytes |                                                                                                                                                                                                              |
| `.h1`, `.h5`                                                      | eliminado    | conservado   | La página tiene las etiquetas `<h1>` y `<h5>` y ninguna clase `h1` ni `h5`. Los dos conservan `h1` y `h5`, los elementos.                                                                                    |
| `.btn.disabled`, `.nav-link.disabled`, `.dropdown-item.disabled`  | eliminado    | conservado   | La página tiene un atributo `disabled` y ninguna clase `disabled`.                                                                                                                                           |
| `.nav`                                                            | eliminado    | conservado   | La página tiene una etiqueta `<nav>` y ninguna clase `nav`.                                                                                                                                                  |
| `.alert`                                                          | eliminado    | conservado   | La página tiene `role="alert"` y ninguna clase `alert`.                                                                                                                                                      |
| `.tooltip`, `.popover`                                            | conservado   | conservado   | Los dos leen `data-bs-toggle="tooltip"` como una posible clase. Bootstrap sí añade estas clases en tiempo de ejecución, así que la página las necesita, aunque ninguna de las dos herramientas sabe por qué. |
| `[type=submit]`, `[type=reset]`, `[type=search]` y tres variantes | conservado   | eliminado    | La página tiene un atributo `type`, siempre con el valor `button`. `frisket` nunca exige el valor de un atributo.                                                                                            |
| `.dropdown-menu.show`, `.modal-backdrop`                          | eliminado    | eliminado    | El script de Bootstrap añade `show` y `modal-backdrop`; ningún archivo los nombra. Los dos necesitan que se enumeren, o el desplegable nunca se abre.                                                        |

Todos los demás selectores fueron iguales en las dos salidas. Las clases de tiempo de ejecución de la última fila son las que enumera la página de [Bootstrap](./frameworks/bootstrap.md), para `keep` en `frisket` y los mismos nombres en el `safelist` de PurgeCSS.

## Casos límite

Una hoja de estilos con los selectores en los que difieren los recortadores, y un elemento que usa algunos de ellos:

| Selector                                                     | Lo usa la página     | `frisket`  | PurgeCSS                                                                                                   |
| ------------------------------------------------------------ | -------------------- | ---------- | ---------------------------------------------------------------------------------------------------------- |
| `.sm\:flex`, `.w-1\/2`, `.md\:grid` en `@media`              | sí                   | conservado | eliminado; conservado con un extractor propio, que se muestra en [Entradas](#entradas-de-los-casos-límite) |
| `.card { &:hover { … } }`                                    | sí, `card`           | conservado | conservado                                                                                                 |
| `.card { .title { … } }`                                     | sí, `card` y `title` | conservado | conservado                                                                                                 |
| `.card { .badge { … } }`                                     | ningún `badge`       | eliminado  | eliminado                                                                                                  |
| `.btn:not(.btn)`, que no puede coincidir con ningún elemento | se usa `btn`         | eliminado  | conservado                                                                                                 |
| `.gadget`                                                    | no                   | eliminado  | eliminado                                                                                                  |

El extractor por defecto de PurgeCSS corta una palabra en `:` y en `/`, así que `sm:flex` se lee como `sm` y `flex`, y `w-1/2` como `w-1` y `2`. Un `defaultExtractor` propio que mantiene `:` y `/` dentro de una palabra, que se muestra en [Entradas](#entradas-de-los-casos-límite), conserva las tres reglas. PurgeCSS 7.0.2 también eliminaba la regla anidada `&:hover`; 9.1.0 la conserva.

## Bulma

Una página con el burger de una navbar, un modal y un menú desplegable, y el script de la documentación de Bulma que los abre, contra el `bulma.css` completo, de 763 923 bytes. Los dos leen el script, así que los dos conservan `.is-active`.

| Qué                                                                                                          | `frisket`                              | PurgeCSS                                            |
| ------------------------------------------------------------------------------------------------------------ | -------------------------------------- | --------------------------------------------------- |
| Tamaño de la salida                                                                                          | 156 017 bytes                          | 156 037 bytes                                       |
| Tamaño de la salida, eliminando las propiedades personalizadas, los `@keyframes` y los `@font-face` sin usar | 24 539 bytes, `dropUnreferenced: true` | 24 597 bytes, `--variables --keyframes --font-face` |
| Selectores que solo conservó uno de los dos                                                                  | ninguno                                | `dd`, por el id `dd-menu`                           |

La mayor parte de lo que queda sin la segunda fila son las propiedades personalizadas de Bulma: declara cientos en `:root`, y las dos herramientas las conservan todas salvo que se les diga que eliminen las que nada lee.

## Tiempo

Cada comando se ejecutó 15 veces, alternando entre los dos, contando el proceso entero desde el inicio hasta la salida, incluido el arranque del propio Node.js. Las cifras son las de una máquina; lo que se traslada a otras es la proporción.

| Hoja de estilos | `frisket`, mediana y rango | PurgeCSS, mediana y rango |
| --------------- | -------------------------- | ------------------------- |
| Bootstrap       | 129 ms, de 127 a 148       | 290 ms, de 285 a 312      |
| Bulma           | 171 ms, de 168 a 191       | 345 ms, de 340 a 351      |

`frisket` tardó más o menos la mitad en los dos. Una segunda sesión, ejecutada a partir de las entradas de abajo en una carpeta nueva, dio medianas de 142 y 340 ms para Bootstrap y de 182 y 357 ms para Bulma: las cifras sueltas se mueven una décima parte entre sesiones, y la proporción se mantiene.

## Cuándo PurgeCSS es la mejor opción

Una comparación justa le debe una sección a la otra parte. Esta es la de PurgeCSS:

- **Se conecta a más herramientas.** PurgeCSS publica plugins para PostCSS, webpack, Rollup, Gulp, Grunt y Vue CLI, y desde la 9.1.0 su plugin de webpack funciona con Rspack y su plugin de Rollup con Rolldown y Vite 8. `frisket` tiene un plugin de Vite, un plugin de PostCSS y un comando, y llega a webpack, Rspack y Next.js a través de PostCSS, como muestra [Herramientas de build](./build-tools/index.md).
- **Recorta los CSS modules sin que los enumeres.** Desde la 9.1.0, PurgeCSS conserva las clases de un CSS module que usa el código, cuando su plugin de PostCSS se ejecuta después de `postcss-modules`, como en Vite, o mediante su plugin de webpack. `frisket` solo recorta las hojas de estilos que enumeras, así que el `.module.css` de un componente se publica entero hasta que `sources` lo enumera, como hace `"./src/**/*.module.css"`. Un módulo de la lista se juzga entonces por los archivos que lo importan, como describe [CSS modules](./configuration.md#css-modules).
- **Publica extractores.** Un extractor es una función que le das a PurgeCSS para un tipo de archivo, y publica extractores para HTML, Pug, JSX y TSX. `frisket` lee los lenguajes que enumera [Cómo se encuentran las clases](./finding-classes.md), y acepta un lector propio para cualquier otro mediante [`languages`](./configuration.md#languages), pero no publica ninguno, así que un proyecto de Pug escribe el suyo, como muestra [Un lenguaje propio](./finding-classes.md#un-lenguaje-propio).
- **Su safelist hace más.** El `safelist` de PurgeCSS conserva cualquier selector en el que un patrón coincida en cualquier parte (`greedy`), y `blocklist` elimina selectores aunque se usen. El `keep` de `frisket` acepta nombres, patrones de nombres, llaves que se expanden a nombres, como `.col-{1..12}`, y un nombre seguido de ` *`, como `.prose *`, que conserva todo lo que hay dentro, de forma muy parecida a como lo hace `deep` en PurgeCSS, como describe [Configuración](./configuration.md#keep). Deja fuera los otros dos a propósito: un patrón sobre el selector entero conserva reglas cuyos otros nombres no muestra ningún archivo, y una blocklist elimina reglas que usa una página.
- **Comprueba los valores de los atributos.** PurgeCSS elimina `[type=submit]` cuando ningún archivo escribe `submit`; `frisket` lo conserva siempre que aparece un atributo `type`, a propósito, ya que un script puede cambiar el valor.
- **Funciona con versiones más antiguas de Node.js.** PurgeCSS 9.1.0 funciona en Node.js 22 a partir de la 22.12, mientras que `frisket` necesita Node.js 24 o posterior.
- **Está consolidado.** PurgeCSS se publica desde 2017 y va por su novena versión mayor; `frisket` está por debajo de la 1.0, y sus opciones todavía pueden cambiar entre versiones menores.

## Otras herramientas

UnCSS y DropCSS leen las páginas generadas para decidir qué reglas se quedan. `frisket` recorta a partir de los archivos fuente, y luego [`frisket check`](./command.md#comprobar-las-páginas-generadas) puede probar los selectores eliminados contra el HTML que escribió tu build.

- **UnCSS** carga cada página en jsdom y ejecuta sus scripts antes de mirar la hoja de estilos, así que ve las clases que añade un script mientras se carga la página, algo que no pueden ni PurgeCSS ni `frisket`. Su propia documentación señala que no puede ver lo que añade un script al hacer clic, así que el `.show` de un menú desplegable sigue necesitando su lista `ignore`. Necesita las páginas generadas o sus URLs, así que se ejecuta después de un build en lugar de dentro de uno. Su última versión, la 0.17.3, es de febrero de 2020.
- **prunecss** es un recortador más nuevo, escrito en Rust, que se ejecuta como comando. Lee los archivos como listas de palabras, igual que PurgeCSS, y acepta las opciones de PurgeCSS. Está por debajo de la 1.0 y no se midió aquí.
- **DropCSS** recibe HTML y CSS como cadenas y compara los selectores con el HTML. Como `frisket check`, no ejecuta scripts.
- **Tailwind CSS** no recorta una hoja de estilos: [escanea tus archivos](https://tailwindcss.com/docs/detecting-classes-in-source-files) y genera solo las utilidades que nombran. Un proyecto que solo usa Tailwind no le deja nada que hacer a un recortador. Un proyecto que añade Bootstrap o una hoja de estilos propia junto a Tailwind puede recortarlas con `frisket`, que conserva nombres al estilo de Tailwind como `md:grid` sin ningún extractor.

## Lo que `frisket` no hace

- **Ver lo que añade un script.** Ningún archivo nombra `show` hasta que se ejecuta el script de Bootstrap, así que necesita `keep`, igual que en PurgeCSS. Las páginas de [Frameworks de CSS](./frameworks/index.md) enumeran los nombres para Bootstrap y Bulma.
- **Recortar por estructura.** Una página con un `<ul class="menu">` vacío y un `<li>` dentro de un `<ol>` conserva `.menu > li`. PurgeCSS también lo conserva. La comprobación prueba la estructura solo para los selectores que eliminó el recorte.
- **Cambiar la hoja de estilos después de un build.** Si un CMS escribe la única `<table>` del sitio, la comprobación puede señalar una regla `table` eliminada. Añade `"table"` a `keep` y vuelve a generar para recuperarla.

## Entradas

Cada caso se ejecuta en una carpeta vacía con los paquetes instalados:

```sh
npm install -D frisket purgecss@9.1.0 bootstrap@5.3.9 bulma@1.0.4
```

y un `frisket.config.mjs` que nombra la hoja de estilos, como `css("./node_modules/bootstrap/dist/css/bootstrap.css")` para Bootstrap:

```js
// frisket.config.mjs
export default {
  sources: ["./node_modules/bootstrap/dist/css/bootstrap.css"],
};
```

### Entradas de Bootstrap

`index.html`, la página que leen los dos. Carga el script de Bootstrap, que no se le da a ninguna de las dos herramientas:

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <link rel="stylesheet" href="app.css" />
  </head>
  <body>
    <nav class="navbar navbar-expand-lg bg-body-tertiary">
      <div class="container-fluid">
        <ul class="navbar-nav">
          <li class="nav-item dropdown">
            <a id="nav-toggle" class="nav-link dropdown-toggle" href="#" role="button" data-bs-toggle="dropdown" aria-expanded="false">Menu</a>
            <ul id="nav-menu" class="dropdown-menu">
              <li><a class="dropdown-item" href="#">Action</a></li>
            </ul>
          </li>
        </ul>
      </div>
    </nav>
    <main class="container">
      <h1>Components</h1>
      <h5>Buttons</h5>
      <button type="button" class="btn btn-primary" disabled>Saved</button>
      <div class="dropdown">
        <button id="dd-toggle" class="btn btn-secondary dropdown-toggle" type="button" data-bs-toggle="dropdown" aria-expanded="false">Dropdown</button>
        <ul id="dd-menu" class="dropdown-menu">
          <li><a class="dropdown-item" href="#">Action</a></li>
        </ul>
      </div>

      <button id="modal-open" type="button" class="btn btn-primary" data-bs-toggle="modal" data-bs-target="#dialog">Open modal</button>
      <div class="modal fade" id="dialog" tabindex="-1" aria-hidden="true">
        <div class="modal-dialog">
          <div class="modal-content">
            <div class="modal-body">Hello</div>
          </div>
        </div>
      </div>

      <button id="collapse-toggle" class="btn btn-primary" type="button" data-bs-toggle="collapse" data-bs-target="#more" aria-expanded="false">Toggle</button>
      <div class="collapse" id="more"><div class="card card-body">More</div></div>

      <button id="tip" type="button" class="btn btn-secondary" data-bs-toggle="tooltip" data-bs-title="A tooltip">Hover</button>

      <button id="pop" type="button" class="btn btn-secondary" data-bs-toggle="popover" data-bs-title="Title" data-bs-content="Body">Popover</button>

      <button id="oc-open" class="btn btn-primary" type="button" data-bs-toggle="offcanvas" data-bs-target="#side">Offcanvas</button>
      <div class="offcanvas offcanvas-start" tabindex="-1" id="side">
        <div class="offcanvas-body">Side</div>
      </div>

      <div id="toast" class="toast" role="alert" aria-live="assertive" aria-atomic="true">
        <div class="toast-body">Saved</div>
      </div>

      <div id="slides" class="carousel slide">
        <div class="carousel-inner">
          <div class="carousel-item active">One</div>
          <div class="carousel-item">Two</div>
        </div>
      </div>
    </main>
    <script src="bootstrap.bundle.min.js"></script>
    <script src="init.js"></script>
  </body>
</html>
```

```sh
npx frisket build -c index.html -o frisket.css
npx purgecss --css node_modules/bootstrap/dist/css/bootstrap.css --content index.html --output purgecss.css
```

### Entradas de los casos límite

`edge.css`, nombrado en `frisket.config.mjs` como `css("./edge.css")`:

```css
.sm\:flex {
  display: flex;
}
.w-1\/2 {
  width: 50%;
}
@media (min-width: 768px) {
  .md\:grid {
    display: grid;
  }
}
.card {
  padding: 1rem;
  &:hover {
    color: red;
  }
  .title {
    font-weight: bold;
  }
  .badge {
    color: blue;
  }
}
.btn:not(.btn) {
  color: green;
}
.gadget {
  color: tomato;
}
```

`index.html`:

```html
<div class="sm:flex w-1/2 md:grid card">
  <h2 class="title">Hello</h2>
  <button class="btn">Go</button>
</div>
```

```sh
npx frisket build -c index.html -o frisket.css
npx purgecss --css edge.css --content index.html --output purgecss.css
```

El extractor que conserva los nombres escapados, ejecutado mediante la API de PurgeCSS, ya que su comando no podía cargar un archivo de configuración en Windows:

```js
// purge-extractor.mjs
import { PurgeCSS } from "purgecss";
const [result] = await new PurgeCSS().purge({
  content: ["index.html"],
  css: ["edge.css"],
  defaultExtractor: (content) => content.match(/[\w-/:]+(?<!:)/g) || [],
});
console.log(result.css);
```

### Entradas de Bulma

`index.html`:

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <link rel="stylesheet" href="app.css" />
  </head>
  <body>
    <nav class="navbar" aria-label="main navigation">
      <div class="navbar-brand">
        <a class="navbar-item" href="/">Home</a>
        <a id="burger" role="button" class="navbar-burger" aria-label="menu" aria-expanded="false" data-target="menu">
          <span aria-hidden="true"></span>
          <span aria-hidden="true"></span>
          <span aria-hidden="true"></span>
          <span aria-hidden="true"></span>
        </a>
      </div>
      <div id="menu" class="navbar-menu">
        <div class="navbar-start"><a class="navbar-item">Docs</a></div>
      </div>
    </nav>
    <section class="section">
      <button id="open" class="button js-modal-trigger" data-target="dialog">Open modal</button>
      <div id="dialog" class="modal">
        <div class="modal-background"></div>
        <div class="modal-content"><div class="box">Hello</div></div>
        <button class="modal-close" aria-label="close"></button>
      </div>

      <div id="dd" class="dropdown">
        <div class="dropdown-trigger">
          <button id="dd-toggle" class="button" aria-haspopup="true" aria-controls="dd-menu">Dropdown</button>
        </div>
        <div class="dropdown-menu" id="dd-menu" role="menu">
          <div class="dropdown-content"><a href="#" class="dropdown-item">Item</a></div>
        </div>
      </div>
    </section>
    <script src="app.js"></script>
  </body>
</html>
```

`app.js`, los scripts de la documentación de Bulma, abreviados:

```js
document.addEventListener("DOMContentLoaded", () => {
  document.querySelectorAll(".navbar-burger").forEach((el) => {
    el.addEventListener("click", () => {
      el.classList.toggle("is-active");
      document.getElementById(el.dataset.target).classList.toggle("is-active");
    });
  });
  document.querySelectorAll(".js-modal-trigger").forEach((trigger) => {
    trigger.addEventListener("click", () => {
      document.getElementById(trigger.dataset.target).classList.add("is-active");
      document.documentElement.classList.add("is-clipped");
    });
  });
  document.querySelectorAll(".dropdown-trigger button").forEach((button) => {
    button.addEventListener("click", () => button.closest(".dropdown").classList.toggle("is-active"));
  });
});
```

```sh
npx frisket build -c index.html -c app.js -o frisket.css
npx purgecss --css node_modules/bulma/css/bulma.css --content index.html app.js --output purgecss.css
```

Para el segundo tamaño, `frisket.config.mjs` añade `dropUnreferenced: true`, y PurgeCSS recibe `--variables --keyframes --font-face`.

### Script de tiempos

```js
// time.mjs: node time.mjs <runs> <stylesheet> <content>...
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const [runs, sheet, ...content] = [Number(process.argv[2]), process.argv[3], ...process.argv.slice(4)];
// Las dos herramientas recortan la misma hoja de estilos: frisket la lee de una configuración, PurgeCSS de --css.
writeFileSync("time.config.mjs", `import { css } from "frisket";\nexport default { sources: [css(${JSON.stringify(`./${sheet}`)})] };\n`);
const commands = {
  frisket: ["node_modules/frisket/dist/cli.js", "build", "--config", "time.config.mjs", ...content.flatMap((file) => ["-c", file]), "-o", "frisket.css"],
  purgecss: ["node_modules/purgecss/bin/purgecss.js", "--css", sheet, "--content", ...content, "--output", "purgecss.css"],
};
const times = { frisket: [], purgecss: [] };

for (let run = 0; run < runs; run++) {
  for (const [name, args] of Object.entries(commands)) {
    const start = process.hrtime.bigint();

    if (spawnSync("node", args).status !== 0) throw new Error(`${name} failed`);
    times[name].push(Number(process.hrtime.bigint() - start) / 1e6);
  }
}
for (const [name, list] of Object.entries(times)) {
  list.sort((a, b) => a - b);
  console.log(`${name}: median ${list[Math.floor(list.length / 2)].toFixed(0)} ms, ${list[0].toFixed(0)} to ${list.at(-1).toFixed(0)}`);
}
```

```sh
node time.mjs 15 node_modules/bootstrap/dist/css/bootstrap.css index.html
node time.mjs 15 node_modules/bulma/css/bulma.css index.html app.js
```

## Siguiente

[Frameworks de CSS](./frameworks/index.md) tiene las listas `keep` que pide la fila de Bootstrap de arriba. [Herramientas de build](./build-tools/index.md) muestra dónde se une `frisket` a tu build.
