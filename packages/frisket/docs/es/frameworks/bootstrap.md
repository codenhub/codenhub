---
title: Bootstrap
description: La lista de keep para Bootstrap 5, las clases y los atributos que sus scripts añaden en tiempo de ejecución, para que un menú desplegable, un modal, un collapse, un tooltip, un offcanvas o un carrusel recortados sigan funcionando.
order: 1
source: 560675b81632802128546cc19a2cdc9c997d911f
---

# Bootstrap

Los scripts de Bootstrap añaden una clase o un atributo por cada estado por el que pasa un componente: `.show` en un menú desplegable abierto, `.modal-backdrop` en la capa que oscurece la página, `.collapsing` mientras un panel se desliza. Ninguna plantilla los escribe, así que un Bootstrap recortado pierde sus reglas a menos que `keep` los nombre. Probado con Bootstrap 5.3.9 y su `bootstrap.bundle.min.js`, en Chromium, en una página con un menú desplegable, un menú desplegable en una navbar, un modal, un collapse, un tooltip, un popover, un offcanvas, un toast y un carrusel.

## La lista

```js
// frisket.config.mjs
export default {
  sources: ["./node_modules/bootstrap/dist/css/bootstrap.css"],
  content: ["templates/**/*.html"],
  output: "static/app.css",
  keep: [
    // Estados por los que pasa cada componente.
    ".show",
    ".showing",
    ".hiding",
    ".fade",
    ".active",
    ".collapsing",
    ".collapsed",
    // Capas y modificadores que crean los scripts.
    ".modal-{backdrop,static}",
    ".offcanvas-backdrop",
    ".carousel-item-{next,prev,start,end}",
    ".pointer-event",
    // Tooltips y popovers, construidos a partir de una plantilla dentro del script.
    ".tooltip",
    ".tooltip-{arrow,inner}",
    ".bs-tooltip-auto",
    ".popover",
    ".popover-{arrow,header,body}",
    ".bs-popover-auto",
    // La cabecera de un popover es un <h3>, que una página sin uno propio pierde.
    "h3",
    // Atributos que se ponen en menús desplegables, tooltips y popovers al abrirse.
    "[data-bs-popper]",
    "[data-popper-placement]",
  ],
};
```

Con un plugin, `sources` nombra el archivo que importa tu código, y solo ese. Bootstrap publica su hoja de estilos como `bootstrap.css` y también como el minificado `bootstrap.min.css`. Si enumeras `bootstrap.css` e importas `bootstrap.min.css`, el plugin deja ese import en paz, así que se publica el archivo minificado entero; el [plugin de Vite](../vite.md#cuando-ningún-import-llega-a-una-hoja-de-estilos-de-la-lista) además avisa de que ningún import llegó a `bootstrap.css`. Importa el archivo que enumeras, como `import "bootstrap/dist/css/bootstrap.css"`, y deja que tu bundler lo minifique.

La lista es la misma en todas las vías: el comando, como aquí, el [plugin de Vite](../vite.md) y el [plugin de PostCSS](../postcss.md). Una entrada solo conserva una regla cuando la página ya usa todo lo demás que la regla necesita, así que `.show` conserva `.dropdown-menu.show` en una página con un menú desplegable, y nada del carrusel en una página sin carrusel.

## Lo que cada entrada mantiene funcionando

Los nombres salen del propio código fuente de Bootstrap, `js/src`, y de las dos plantillas a partir de las que sus scripts de tooltip y popover construyen su marcado.

| Entrada                                                                              | La añade                                                                               | Sin ella                                                                                                                                                                          |
| ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.show`                                                                              | Menú desplegable, modal, collapse, offcanvas, toast, tooltip, popover, pestaña, alerta | Un menú desplegable se queda oculto, un panel offcanvas se queda fuera de la pantalla y el diálogo de un modal se queda 50 px por encima de su sitio.                             |
| `.showing`, `.hiding`                                                                | Offcanvas, toast                                                                       | Un panel offcanvas desaparece de golpe en lugar de deslizarse hacia fuera, y un toast se salta su aparición gradual.                                                              |
| `.fade`                                                                              | Fondo del modal, tooltip, popover                                                      | El fondo y el tooltip aparecen de golpe en lugar de hacerlo gradualmente. Tu marcado normalmente ya escribe `fade`.                                                               |
| `.active`                                                                            | Carrusel, pestaña, scrollspy, botón de alternancia                                     | La pestaña, la diapositiva o el enlace que pasa a ser el actual no se marca. El `active` de la primera diapositiva normalmente está en tu marcado.                                |
| `.collapsing`                                                                        | Collapse                                                                               | Un panel que se pliega se abre de golpe en lugar de deslizarse.                                                                                                                   |
| `.collapsed`                                                                         | Collapse, en su disparador                                                             | El último elemento de un acordeón pierde sus esquinas inferiores redondeadas en cuanto lo vuelves a cerrar. Tu marcado normalmente ya escribe `collapsed` en un elemento cerrado. |
| `.modal-backdrop`, `.offcanvas-backdrop`                                             | Modal, offcanvas                                                                       | Nada oscurece la página detrás de un modal o un panel abierto: el fondo es un elemento sin estilos al final de la página.                                                         |
| `.modal-static`                                                                      | Un modal con `data-bs-backdrop="static"`, al hacer clic fuera                          | El diálogo no rebota para mostrar que no se puede cerrar así.                                                                                                                     |
| `.carousel-item-next`, `-prev`, `-start`, `-end`                                     | Carrusel                                                                               | La siguiente diapositiva se queda oculta mientras la actual se va, así que un carrusel cambia sin deslizarse.                                                                     |
| `.pointer-event`                                                                     | Carrusel, en una pantalla táctil                                                       | En una pantalla táctil, el navegador se queda con el deslizamiento lateral en lugar de dejárselo al carrusel.                                                                     |
| `.tooltip`, `.tooltip-arrow`, `.tooltip-inner`, `.bs-tooltip-auto`                   | Tooltip                                                                                | Un tooltip se muestra como texto simple, sin burbuja oscura y sin flecha.                                                                                                         |
| `.popover`, `.popover-arrow`, `.popover-header`, `.popover-body`, `.bs-popover-auto` | Popover                                                                                | Un popover se muestra como texto simple, sin caja, borde ni flecha.                                                                                                               |
| `h3`                                                                                 | Popover, del que es la cabecera                                                        | El título de un popover queda 1 em por debajo del borde superior de su caja y pasa a negrita, en una página sin un `<h3>` propio.                                                 |
| `[data-bs-popper]`                                                                   | Menú desplegable dentro de una navbar                                                  | El menú pierde su separación debajo del botón que lo abre.                                                                                                                        |
| `[data-popper-placement]`                                                            | Tooltip, popover, menú desplegable, a través de Popper                                 | La flecha de un tooltip o de un popover apunta hacia el lado equivocado.                                                                                                          |

El menú desplegable, el menú desplegable de la navbar, el modal, el collapse, el tooltip, el popover, el offcanvas, el toast y el carrusel se abrieron uno a uno en el navegador, con una hoja de estilos generada con la lista y otra generada sin ella. Con la lista, los estilos calculados de cada componente coincidieron con los del `bootstrap.css` sin recortar; sin ella, se vio lo que dice cada fila de "Sin ella" arriba, salvo el toast, que también se muestra y se oculta sin la lista. `.modal-static`, `.pointer-event`, `.collapsed`, las pestañas, el scrollspy y las alertas salen de leer el código fuente, no de la página. `h3` llegó después, del benchmark de roturas de frisket, cuya página no tiene ningún otro `<h3>`.

Dos nombres que añaden los scripts quedan fuera, porque ninguna regla de `bootstrap.css` 5.3.9 los usa: `.modal-open`, que el script del modal todavía pone en `<body>` pero ninguna regla estiliza, y `.hide`, que el script del toast todavía pone para hojas de estilos antiguas. `.dropdown-menu-end` también queda fuera: `bootstrap.css` lo estiliza, pero el script solo lo lee de tu marcado, donde `frisket` ya lo encuentra.

En esa página, la lista conservó unos 11 KB más: `bootstrap.css` ocupa 280 620 bytes, y la copia recortada, sin minificar, 25 319 bytes sin la lista y 36 011 bytes con ella.

## Tus propios scripts

La lista cubre lo que añaden los scripts de Bootstrap. Un script tuyo añade sus propios nombres, como el ejemplo de validación de formularios de la documentación de Bootstrap añade `.was-validated`, o un selector de modo de color pone `data-bs-theme` en `<html>`. Cuando `content` enumera ese script, basta con la cadena `"was-validated"` que contiene. Cuando no lo hace, como con un script servido desde un CDN, añade el nombre, como `".was-validated"` o `"[data-bs-theme]"`, a `keep`.

## Leer el bundle en su lugar

Leer el bundle parece un atajo, y casi lo es. `content` puede nombrar el propio script de Bootstrap, como `"node_modules/bootstrap/dist/js/bootstrap.bundle.min.js"`, para que aparezca cada nombre escrito en él como cadena. En la misma página, eso mantuvo funcionando todos los componentes menos dos: la flecha de un tooltip apuntaba hacia el lado equivocado y un menú desplegable de la navbar perdió su separación, porque el script arma `bs-tooltip-auto` y `data-bs-popper` a partir de partes en tiempo de ejecución. También conservó más, 39 802 bytes, porque cuenta cada nombre de clase que contiene una cadena del bundle, incluidos los de componentes que tus páginas nunca usan. La lista es la opción más pequeña y la completa.

## Librerías de componentes

Una librería de React, Vue o Angular que envuelve Bootstrap escribe sus nombres de clase dentro de su propio código, en `node_modules`. El `<Button variant="primary">` de react-bootstrap renderiza `<button class="btn btn-primary">`, pero tu archivo no contiene ninguno de los dos nombres: la librería los arma a partir de la cadena `"btn"` y tu `variant`, como `` `${prefix}-${variant}` ``. `frisket` no lee ningún archivo de `node_modules` a menos que `content` lo nombre, así que lo único que encuentra es la palabra `primary`, que ninguna regla de `bootstrap.css` usa, y elimina `.btn` y `.btn-primary`. Ninguna advertencia lo dice, porque el código que arma los nombres está en un archivo que nunca leyó. El `<Button color="primary">` de reactstrap, el `<ngb-alert type="success">` de ng-bootstrap y el `<BButton variant="primary">` de bootstrap-vue-next arman sus clases de la misma manera.

Nombra en `keep` cada clase que la librería escribe por ti, con llaves para las variantes y los tamaños que usan tus páginas:

```js
keep: [".btn", ".btn-{primary,secondary,outline-primary}", ".btn-{sm,lg}"],
```

Un nombre que la librería escribe entero, como `"btn"` y `"card-body"` de react-bootstrap, también aparece cuando `content` nombra el archivo de la librería para ese componente, como `"node_modules/react-bootstrap/esm/{Button,CardBody}.js"`; un comodín entra en `node_modules` solo cuando la entrada nombra esa carpeta, como hace esta. Un nombre que la librería junta en tiempo de ejecución, como `btn-primary`, nunca aparece de esa manera, así que `keep` sigue teniendo que nombrarlo. Nombra solo los archivos de los componentes que usas. En una página con un botón de react-bootstrap 2.10.10, `"node_modules/react-bootstrap/esm/*.js"` conservó 70 207 bytes de `bootstrap.css`, minificado, frente a 9210 con la lista de `keep` de arriba, porque cuentan las clases propias de cada componente; imprimió ocho advertencias sobre componentes que la página nunca usa, y aun así eliminó `.btn-primary`.

## El Sass de Bootstrap

Un proyecto que compila Bootstrap desde su Sass, para definir sus variables, enumera su propia hoja de estilos y la recorta con el plugin de [Vite](../vite.md#una-hoja-de-estilos-sass-less-o-stylus) o de [PostCSS](../postcss.md#una-hoja-de-estilos-sass-less-o-stylus):

```js
// frisket.config.mjs
export default {
  sources: ["./src/styles.scss"],
  keep: [".show", ".showing" /* y el resto de la lista de arriba */],
};
```

```scss
// src/styles.scss
$primary: #6f42c1;
@import "bootstrap/scss/bootstrap";
```

El plugin recorta el CSS que tu build compila a partir de `styles.scss`, el de Bootstrap incluido. La lista sigue siendo la misma, porque nombra lo que añaden los scripts de Bootstrap, sea lo que sea lo que compiló el CSS. El comando `frisket` no compila Sass, así que con él enumera en su lugar el archivo `.css` que escribe tu build.

## Siguiente

La página de [Bulma](bulma.md) hace lo mismo para un framework que no publica ningún script. [Configuración](../configuration.md#keep) describe cada forma que admite una entrada de `keep`.
