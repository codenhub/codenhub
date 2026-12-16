---
title: Visión general
description: Un recortador de CSS que no rompe tus páginas. Elimina de cualquier hoja de estilos las reglas que ningún archivo usa, como comando o como plugin de Vite o de PostCSS, y permite que los paquetes escriban CSS bajo demanda.
source: 59b5f78ce1f609972c23f4676ad3110cc12a1e36
---

# El recortador de CSS que no rompe tus páginas

Una hoja de estilos que no escribiste se publica con todas sus reglas, porque no puede saber cuáles usan tus páginas. Bootstrap trae la tarjeta, el carrusel y los doce tamaños de botón, tanto si tu sitio muestra un botón como si no muestra ninguno. Recortarla a mano significa leer tus plantillas, adivinar, y volver a adivinar después de cada cambio, y un recortador que adivina mal publica una página cuyo layout o menú se rompe sin avisar.

`frisket` hace la lectura, y lee con cuidado. Dale cualquier hoja de estilos, la de un framework, la de un tercero o la tuya, y lee los archivos de tu proyecto, encuentra las clases, los elementos, los ids y los atributos que usan, y elimina cada regla que necesita uno que no usan. Lee cada archivo según su lenguaje, así que una etiqueta `<nav>` nunca conserva la clase `.nav`, y juzga los selectores en los que los recortadores suelen equivocarse: nombres escapados como `.md\:grid` y `.w-1\/2`, reglas anidadas, `:has()` y selectores que nunca pueden coincidir, como `.btn:not(.btn)`. Cuando no puede saber si una regla se usa, la conserva, porque unos pocos bytes de más cuestan menos que una página rota. Lo que ningún archivo puede mostrar, como la clase que añade el script de Bootstrap cuando se abre un menú desplegable, lo nombras en `keep`, y [Frameworks de CSS](./frameworks/index.md) enumera esos nombres para Bootstrap y Bulma.

Se ejecuta de tres maneras, todas a partir de la misma configuración:

- **Un comando**, `frisket build`, para un proyecto sin bundler, como un sitio Django o Rails. Lee los archivos que nombras y escribe una hoja de estilos.
- **Un plugin de Vite**, `frisket/vite`, que lee todos los archivos del proyecto y cambia cada import de una hoja de estilos que recorta por su copia recortada, y la actualiza en vivo mientras trabajas.
- **Un plugin de PostCSS**, `frisket/postcss`, para un build que ejecuta PostCSS sin Vite.

Cada hoja de estilos que recorta es un _source_, enumerado mediante `css(file)`. Un paquete también puede ser un source propio que escribe su CSS bajo demanda, solo para las clases que nombran tus archivos: `@codenhub/styles` escribe así sus utilidades desde la 0.13.0, y `@codenhub/icons` sus iconos desde la 0.6.0, cada uno mediante el source que exporta desde `/frisket`. [Escribir un source](./writing-a-source.md) muestra cómo puede hacerlo cualquier paquete.

[Comparado con PurgeCSS](./comparison.md) ejecuta `frisket` y PurgeCSS sobre las mismas hojas de estilos y muestra lo que cada uno conservó y eliminó, y [Herramientas de build](./build-tools/index.md) tiene la configuración para la herramienta con la que tu proyecto hace el build.

## Instalación

```sh
pnpm add -D frisket lightningcss
```

`lightningcss` es opcional: [el comando](./command.md#lo-que-escribe) minifica con él la hoja de estilos que escribe, y un proyecto que solo hace el build mediante el plugin de Vite o el de PostCSS, que dejan la minificación al bundler, puede omitirlo. `frisket` es una herramienta de build, así que va en `devDependencies`. Instálalo en el proyecto que hace el build, junto a los paquetes cuyos sources enumera la configuración: el source de un paquete importa sus helpers desde `frisket/source`, así que los dos tienen que resolverse desde tu proyecto.

## Inicio rápido

Supón que tu sitio usa Bootstrap, instalado desde npm, y tiene plantillas de Django en `templates/`. Un solo comando, sin configuración, escribe la parte de Bootstrap que usan tus plantillas:

```sh
npx frisket build node_modules/bootstrap/dist/css/bootstrap.css --content "templates/**/*.html" --output static/app.css
```

Imprime la hoja de estilos que escribió, minificada, y cuánto de Bootstrap conservó el recorte. Para una página con una barra de navegación, una tarjeta y un botón:

```text
/home/me/site/static/app.css 14766 bytes
node_modules/bootstrap/dist/css/bootstrap.css: kept 14751 of 228949 bytes, 93% trimmed
```

`static/app.css` contiene las reglas de la barra de navegación, de la tarjeta y del botón, y cada regla que no necesita ninguna clase, como el reset de `body` de Bootstrap: `frisket` elimina una regla solo cuando falta en tus archivos una clase, un elemento, un id o un atributo que la regla requiere. Enlázala desde tu layout en lugar de Bootstrap, como muestra [Enlazar la hoja de estilos](./command.md#enlazar-la-hoja-de-estilos) para cada tipo de proyecto.

Antes de publicarla, añade [la lista de `keep` de Bootstrap](./frameworks/bootstrap.md): su script añade clases que ninguna plantilla nombra, como `.show` en un menú desplegable abierto. Esa lista va en `frisket.config.mjs`, en la raíz del proyecto, junto con las opciones, así que el comando se ejecuta sin ninguna:

```js
// frisket.config.mjs
export default {
  sources: ["./node_modules/bootstrap/dist/css/bootstrap.css"],
  content: ["templates/**/*.html"],
  output: "static/app.css",
  keep: [".show", ".fade", ".collapsing"], // y el resto de la lista
};
```

```sh
npx frisket build
```

Cualquier hoja de estilos funciona igual, la tuya incluida; Bootstrap solo hace los números más grandes. Con Vite o PostCSS, pasa la misma configuración a [el plugin de Vite](./vite.md) o a [el plugin de PostCSS](../postcss.md), que leen todos los archivos del proyecto y cambian el import de la hoja de estilos por su copia recortada, y [Herramientas de build](./build-tools/index.md) tiene la configuración para cada uno.

## Requisitos

| Requisito    | Detalles                                                                                                                  |
| ------------ | ------------------------------------------------------------------------------------------------------------------------- |
| Node.js      | 24 o posterior, para el comando y ambos plugins. Cada uno falla de inmediato con uno anterior, nombrando ambas versiones. |
| Comprobación | `htmlparser2` ^12.0.0 y `css-select` ^7.0.0, peers opcionales solo para `frisket check`.                                  |
| Vite         | `vite` >= 5.0.0, un peer opcional, solo para `frisket/vite`.                                                              |
| PostCSS      | `postcss` >= 8.1.0, un peer opcional, solo para `frisket/postcss`.                                                        |
| Minificador  | `lightningcss` >= 1.0.0, un peer opcional, solo para que el comando minifique su salida.                                  |

## Orden de lectura

Lee estas páginas en orden la primera vez, y después salta de una a otra, como hace todo el mundo. Cada página se apoya en la anterior:

1. [Configuración](./configuration.md): el archivo de configuración, los `sources` y el `content` que enumera, y `css(file)` para una hoja de estilos propia o de un tercero.
2. [Cómo se encuentran las clases](./finding-classes.md): cómo lee `frisket` cada archivo según su lenguaje, qué palabras cuentan y qué archivos lee y omite cada vía.
3. [El comando](./command.md): `frisket build`, cada opción, lo que escribe y cuándo se niega a escribir.
4. [Plugin de Vite](./vite.md): configuración, cómo se reemplazan los imports, la hoja de estilos propia de un source, la actualización en vivo y `vite build --watch`.
5. [Plugin de PostCSS](../postcss.md): configuración, su lugar antes de `postcss-import` y las reglas de orden de los imports que impone.
6. [Componer clases](../composing.md): `@compose`, para una clase propia construida a partir de las clases que escriben tus sources.
7. [Escribir un source](./writing-a-source.md): la interfaz `Source` y los helpers, para un autor cuyo paquete participa en un build.
8. [Solución de problemas](./troubleshooting.md): una regla que falta, una regla que debería haber desaparecido y cada mensaje de error con su solución.

[Herramientas de build](./build-tools/index.md) tiene una página para cada herramienta de build común, de Astro y Next.js a Django y Eleventy, con la configuración que lee esa herramienta, probada con la versión que nombra.

Cuando necesites la firma exacta de un export, la [referencia de la API](../reference/index.md) (en inglés) enumera cada export de `frisket`, `frisket/source`, `frisket/vite`, `frisket/postcss` y `frisket/browser`.
