<!-- source: 2b026946bcdb2d625b100b62829cff78e96ff966 -->

# frisket

Un recortador de CSS que no rompe tus páginas. Dale cualquier hoja de estilos, la de Bootstrap, la de Bulma o la tuya, y `frisket` lee los archivos de tu proyecto, encuentra las clases, los elementos, los ids y los atributos que usan, y elimina cada regla que necesita uno que no usan. Lee cada archivo según su lenguaje y juzga nombres escapados como `.md\:grid`, reglas anidadas, `:has()` y selectores que nunca pueden coincidir, y conserva una regla siempre que no puede saberlo. Se ejecuta como comando (`frisket build`), como plugin de Vite (`frisket/vite`) o como plugin de PostCSS (`frisket/postcss`), y `frisket/browser` ejecuta el mismo recorte a partir de texto en una página web.

Un paquete también puede conectarse como _source_, que escribe su CSS bajo demanda, solo para las clases que nombra un proyecto, como hacen `@codenhub/styles` y `@codenhub/icons`. [Comparado con PurgeCSS](docs/comparison.md) muestra lo que cada herramienta conserva y elimina en las mismas hojas de estilos, y [Herramientas de build](docs/build-tools/index.md) tiene la configuración de cada herramienta de build común.

Se llama así por la frasqueta de las imprentas (_frisket_ en inglés), la hoja que se recorta solo donde la página debe imprimirse: la tinta llega solo a esas partes, y a tu hoja de estilos llega solo el CSS que usan tus clases. La misma idea, con muchísimo más parseo.

> [!WARNING] Este paquete es experimental. Solo el plugin de Vite se ejecuta en un proyecto publicado: los sitios de este repositorio hacen el build con él, recortando los sources de `@codenhub/styles` y `@codenhub/icons` y leyendo archivos adicionales mediante `content`. El comando, el plugin de PostCSS y el plugin de Vite recortando una hoja de estilos enumerada con `css(file)` se probaron a mano, en un proyecto nuevo para cada [página de herramienta de build](docs/build-tools/index.md), con la versión que nombra la página. Ningún proyecto publicado usa `build()`, `frisket/browser`, `frisket check`, `@compose` ni las opciones que los sitios nunca configuran, `keep`, `languages`, `dropUnreferenced`, `report`, `pages` y las entradas `!` de `content`: las pruebas las cubren, y las páginas registran una prueba a mano solo de `keep`, en [la comparación](docs/comparison.md), y de `report`, con webpack. Una versión menor todavía puede cambiar cómo se configura todo esto y cómo entrega el CSS. `frisket/source`, la interfaz y los helpers con los que el source de un paquete escribe sus reglas, sigue siendo experimental también después de 1.0.

## Instalación

```sh
pnpm add -D frisket lightningcss
npm install -D frisket lightningcss
```

Instálalo en el proyecto que hace el build, junto a los paquetes que enumera como sources. `lightningcss` es opcional: el comando minifica con él la hoja de estilos que escribe, mientras que el plugin de Vite deja la minificación a Vite, y el plugin de PostCSS a lo que se ejecute después de él, como `cssnano` o un bundler.

## Uso

Nombra una hoja de estilos, los archivos que la usan y dónde escribir la copia recortada:

```sh
npx frisket build node_modules/bootstrap/dist/css/bootstrap.css -c "templates/**/*.html" -o static/app.css
```

```text
/home/me/site/static/app.css 14766 bytes
node_modules/bootstrap/dist/css/bootstrap.css: kept 14751 of 228949 bytes, 93% trimmed
```

`static/app.css` contiene las reglas cuyas clases, elementos, ids y atributos muestran las plantillas; enlázalo desde tu layout en lugar del original. Si omites `-c`, lee en su lugar todos los archivos del proyecto, salvo lo que excluye `.gitignore` y `node_modules`. Para ejecutarlo sin opciones, y dejar de volver a escribirlas, enuméralas en `frisket.config.mjs` en la raíz del proyecto y ejecuta `npx frisket build`:

```js
// frisket.config.mjs
export default {
  stylesheets: ["./node_modules/bootstrap/dist/css/bootstrap.css"],
  content: ["templates/**/*.html"],
  output: "static/app.css",
};
```

Los scripts de Bootstrap y de Bulma añaden clases que ninguna plantilla nombra, y [Frameworks de CSS](docs/frameworks/index.md) las enumera para `keep`. Con un bundler, pasa la misma configuración a `frisket/vite` o a `frisket/postcss`, que leen todos los archivos del proyecto y reemplazan el import de la hoja de estilos por su copia recortada.

El comando se niega a sobrescribir un archivo que no escribió, y todas las vías fallan ante una entrada de `content` que no coincide con ningún archivo, en lugar de publicar una hoja de estilos a la que le faltan sus clases.

## Documentación

La documentación de este paquete está en inglés.

- [Visión general de la documentación](docs/index.md): qué hace `frisket` y el orden de lectura.
- [Configuración](docs/configuration.md): el archivo de configuración, `stylesheets`, `presets`, `content`, `keep` y `css(file)`.
- [Cómo se encuentran las clases](docs/finding-classes.md): cómo se lee cada archivo según su lenguaje y qué archivos lee cada vía.
- [El comando](docs/command.md): `frisket build`, sus opciones y sus errores, con `build()` desde código y `frisket/browser` en una página web.
- [Plugin de Vite](docs/vite.md) y [plugin de PostCSS](docs/postcss.md): configuración, reglas de los imports y actualización en vivo.
- [Herramientas de build](docs/build-tools/index.md): la configuración para Astro, SvelteKit, Nuxt, React Router, Qwik City, Next.js, webpack, Rspack, Rsbuild, Parcel, Angular, `postcss-cli`, Django y Eleventy.
- [Frameworks de CSS](docs/frameworks/index.md): la lista de `keep` para Bootstrap y Bulma, cuyos scripts añaden clases que ninguna plantilla nombra.
- [Comparado con PurgeCSS](docs/comparison.md): lo que cada uno conserva y elimina en las mismas hojas de estilos, cuánto tarda cada uno y dónde PurgeCSS es la mejor opción.
- [Componer clases](docs/composing.md): `@compose`, para una clase propia construida a partir de las clases de tus sources.
- [Escribir un source](docs/writing-a-source.md): la interfaz `Source` y los helpers, para autores de paquetes.
- [Solución de problemas](docs/troubleshooting.md): una regla que falta, una regla que debería haber desaparecido y cada mensaje de error.
- [Referencia de la API](docs/reference/index.md): cada export de `frisket`, `frisket/source`, `frisket/vite`, `frisket/postcss` y `frisket/browser`.
- [Registro de cambios](docs/changelog/index.md): qué cambió en cada versión.

## Requisitos

| Requisito                | Detalles                                                                                                                                            |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node.js                  | 24 o posterior, para el comando y ambos plugins.                                                                                                    |
| Comprobación             | `htmlparser2` ^12.0.0 y `css-select` ^7.0.0, peers opcionales solo para `frisket check`.                                                            |
| Vite                     | `vite` >= 5.0.0, un peer opcional, solo para `frisket/vite`.                                                                                        |
| PostCSS                  | `postcss` >= 8.1.0, un peer opcional, solo para `frisket/postcss`, que va antes de `postcss-import`.                                                |
| Minificador              | `lightningcss` >= 1.0.0, un peer opcional, solo para que el comando minifique su salida.                                                            |
| Archivo de configuración | Un módulo ES: `frisket.config.mjs`, `frisket.config.js` donde `package.json` define `"type": "module"`, `frisket.config.ts` o `frisket.config.mts`. |

## Notas

- Las clases, los elementos, los ids y los atributos se encuentran leyendo cada archivo según su lenguaje, nunca ejecutándolo. Un nombre de clase armado en tiempo de ejecución, como `"btn-" + kind`, nunca se encuentra; escribe el nombre completo en algún lugar que contengan los archivos del proyecto, o nómbralo en `keep`. El build avisa cuando un código así hizo perder reglas a una hoja de estilos, y da la entrada de `keep`.
- Una hoja de estilos que se pasa a `css(file)` se recorta, nunca se amplía: no escribe ninguna variante que la hoja de estilos no compile ya, y juzga una regla anidada con el selector de su padre, como la lee el navegador.
- `frisket` no encuentra sources por su cuenta. Instalar un paquete no hace nada hasta que la configuración enumera su source en `presets`.

## Licencia

Este paquete tiene licencia [Apache-2.0](LICENSE).
