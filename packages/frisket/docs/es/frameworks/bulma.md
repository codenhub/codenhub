---
title: Bulma
description: La lista de keep para Bulma 1, las clases is-active e is-clipped que añaden los scripts de un proyecto para abrir el menú de una navbar, un modal o un menú desplegable, y cuándo no hace falta ninguna lista.
order: 2
source: 9f85d9a2fa2a35c4670e583818e9e04881d4a30e
---

# Bulma

Bulma no publica JavaScript. En su lugar, su documentación da scripts cortos para copiar: uno alterna `.is-active` en la hamburguesa de la navbar y en su menú, otro añade `.is-active` a un modal, y un menú desplegable que abres con un clic recibe `.is-active` de la misma manera. Que un Bulma recortado conserve esas reglas depende de una sola cosa: de que `frisket` lea el script que añade la clase. Probado con Bulma 1.0.4, en Chromium, en una página con una hamburguesa de navbar, un modal y un menú desplegable, manejados por los scripts de la documentación de Bulma.

## Cuando `content` enumera tu script

Entonces no necesitas ninguna lista. El script escribe `classList.toggle("is-active")`, la cadena `"is-active"` muestra la clase, y `.navbar-menu.is-active`, `.modal.is-active` y `.dropdown.is-active .dropdown-menu` se quedan:

```js
// frisket.config.mjs
export default {
  sources: ["./node_modules/bulma/css/bulma.css"],
  content: ["templates/**/*.html", "src/**/*.js"],
  output: "static/app.css",
};
```

Este es el caso habitual, ya que los scripts son tuyos: la documentación de Bulma te los entrega para que los pegues en tu propio archivo. Por una vez, copiar y pegar es el método documentado.

## Cuando no lo hace

Un script que `frisket` no lee no muestra nada: uno servido desde un CDN, una extensión de Bulma dentro de `node_modules` o un archivo fuera de `content`. Nombra en `keep` lo que añade:

```js
// frisket.config.mjs
export default {
  sources: ["./node_modules/bulma/css/bulma.css"],
  content: ["templates/**/*.html"],
  output: "static/app.css",
  keep: [".is-{active,clipped}"],
};
```

| Entrada       | La añade                                                                                                                                   | Sin ella                                                                                                                                                                       |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `.is-active`  | El script de la hamburguesa de la navbar, en la hamburguesa y en su menú; el script del modal; un menú desplegable que se abre con un clic | En una pantalla de menos de 1024 px, la hamburguesa nunca se convierte en una cruz y su menú nunca aparece; un modal nunca se abre; un menú desplegable nunca muestra su menú. |
| `.is-clipped` | Tu script del modal, en `<html>`, como sugiere la documentación de Bulma para que la página no se desplace detrás de un modal              | La página detrás de un modal abierto conserva su barra de desplazamiento y se desplaza.                                                                                        |

Con la lista, y también con el script en `content` en lugar de la lista, la hamburguesa, el modal y el menú desplegable mostraron cada uno los estilos calculados del `bulma.css` sin recortar; sin ninguna de las dos cosas, cada uno se quedó cerrado. `bulma.css` ocupa 763 923 bytes; la copia recortada para esa página, sin minificar, fue de 153 457 bytes sin la lista y de 154 766 bytes con ella.

Otras clases de estado, como `.is-loading` en un botón que espera una petición, también las añaden scripts tuyos. Siguen la misma regla: con el script que añade una de ellas enumerado en `content`, la clase no necesita nada; con ese script servido desde otro sitio, la clase va en `keep`.

## Sus propiedades personalizadas

La mayor parte de un Bulma recortado son propiedades personalizadas. Bulma 1 declara cientos de tokens `--bulma-*` en `:root`, y `:root` siempre se queda, así que se publican tanto si una regla conservada los lee como si no. Añade [`dropUnreferenced`](../configuration.md#dropunreferenced) para eliminar los que nada lee:

```js
// frisket.config.mjs
export default {
  sources: ["./node_modules/bulma/css/bulma.css"],
  content: ["templates/**/*.html", "src/**/*.js"],
  output: "static/app.css",
  dropUnreferenced: true,
};
```

En la página de la navbar, el modal y el menú desplegable, con su script en `content`, la salida del comando pasó de 155 979 bytes a 24 501 bytes con `--no-minify`, y de 142 883 bytes a 21 022 bytes minificada. Un token que lee una regla conservada se queda, y también cada token que ese token lee a su vez. Un token que solo lee o pone un script que el build no ve, como uno servido desde un CDN, se va: nómbralo en `keep`, como `"--bulma-primary-h"`.

## Un selector de tema

Bulma 1 sigue por su cuenta el ajuste claro u oscuro del sistema, a través de `prefers-color-scheme`, lo que no necesita conservar nada. Un selector que fuerza un tema pone `data-theme="dark"` o la clase `theme-dark` en `<html>`. Cuando ese selector es un script que `frisket` no lee, conserva lo que pone, como `"[data-theme]"`, o `".theme-dark"` y `".theme-light"`.

## El Sass de Bulma

Bulma 1 también publica su Sass, para definir sus variables con `@use … with`. Enumera tu propia hoja de estilos y recórtala con el plugin de [Vite](../vite.md#una-hoja-de-estilos-sass-less-o-stylus) o de [PostCSS](../postcss.md#una-hoja-de-estilos-sass-less-o-stylus):

```js
// frisket.config.mjs
export default {
  sources: ["./src/styles.scss"],
  content: ["templates/**/*.html", "src/**/*.js"],
};
```

```scss
// src/styles.scss
@use "bulma/sass" with (
  $primary: #8a4d76
);
```

El plugin recorta el CSS que tu build compila a partir de `styles.scss`, el de Bulma incluido, y todo lo anterior vale para él: el script en `content`, `keep` y `dropUnreferenced`. El comando `frisket` no compila Sass, así que con él enumera en su lugar el archivo `.css` que escribe tu build.

## Siguiente

La página de [Bootstrap](bootstrap.md) tiene la lista para un framework cuyos propios scripts añaden los nombres. [Configuración](../configuration.md#keep) describe cada forma que admite una entrada de `keep`.
