<!-- source: 11bd8e07e0cb440e8aea40b8045b7ae52c549052 -->

# frisket

Un recortador de CSS para un sitio que publica una hoja de estilos que no escribió, como la de Bootstrap o la de Bulma, o un sitio cuya propia hoja de estilos ha crecido más de la cuenta. Lee los archivos de tu proyecto como los escribe cada lenguaje y elimina cada regla que necesita una clase, un elemento, un id o un atributo que ninguno de ellos usa, y conserva cualquier regla de la que no puede estar seguro.

En [veinticinco proyectos pequeños](docs/comparison.md#what-each-breaks), cada uno escrito como una pila escribe sus clases, `frisket` 0.8.1 conserva los 399 selectores que necesitan sus páginas. PurgeCSS 9.1.0 pierde 86, entre ellos las clases de transición de Vue y de Nuxt, las de React Transition Group, la clase que un router pone en el enlace actual y la que un framework pone en los errores de un formulario, el `<tbody>` que un navegador añade a una tabla, el marcado que construye un script o un renderizador de Markdown y las reglas de elemento escritas para lo que renderizan `<Link>`, el `{{ form }}` de Django y otros componentes y plantillas. Se ejecuta como comando (`frisket build`), que también puede empaquetar los imports y los recursos de una hoja de estilos, como plugin de Vite (`frisket/vite`), como plugin de PostCSS (`frisket/postcss`) y desde código (`build()` y `frisket/browser`). Un paquete puede darle un _preset_, a partir del cual genera solo las clases que nombra un proyecto. `frisket why` explica cada regla que conservó o eliminó, y `frisket check` prueba un recorte contra las páginas que generó tu sitio.

Se llama así por la frasqueta de las imprentas (_frisket_ en inglés), la hoja que se recorta solo donde la página debe imprimirse: la tinta llega solo a esas partes, y a tu hoja de estilos llega solo el CSS que usan tus clases. La misma idea, con muchísimo más parseo.

> [!WARNING]
>
> `frisket` es experimental: está por debajo de 1.0, y los únicos proyectos que se publican con él son los sitios de este repositorio. Una versión menor todavía puede cambiar sus opciones y sus valores por defecto, los mensajes que imprime y el CSS que escribe, y `frisket/preset`, sobre el que se construyen los presets, sigue siendo experimental también después de 1.0.

## Instalación

```sh
pnpm add -D frisket lightningcss
npm install -D frisket lightningcss
```

Instálalo en el proyecto que hace el build, junto a los paquetes cuyos presets enumera. `lightningcss` es opcional: el comando minifica con él la hoja de estilos que escribe, mientras que el plugin de Vite deja la minificación a Vite, y el plugin de PostCSS a lo que se ejecute después de él, como `cssnano` o un bundler.

## Uso

Nombra una hoja de estilos y dónde escribir la copia recortada. Para la página de una tienda con una barra de navegación, un menú desplegable y una tarjeta, con Bootstrap 5.3.9:

```sh
npx frisket build node_modules/bootstrap/dist/css/bootstrap.css -o static/app.css
```

```text
/home/me/shop/static/app.css 10095 bytes
node_modules/bootstrap/dist/css/bootstrap.css: kept 12245 of 280620 bytes, 95% trimmed
```

Lee todos los archivos del proyecto, salvo las hojas de estilos, los archivos binarios, su propia salida, lo que excluye `.gitignore` y `node_modules`. `static/app.css` contiene las reglas cuyas clases, elementos, ids y atributos muestran esos archivos; enlázalo desde tu layout en lugar del original. El script de Bootstrap añade `.show` a un menú desplegable abierto, que ningún archivo nombra, así que nómbralo en `keep`. Para ejecutarlo sin opciones, enuméralas en `frisket.config.mjs` en la raíz del proyecto y ejecuta `npx frisket build`:

```js
// frisket.config.mjs
export default {
  stylesheets: ["./node_modules/bootstrap/dist/css/bootstrap.css"],
  output: "static/app.css",
  keep: [".show"],
};
```

[Frameworks de CSS](docs/frameworks/index.md) enumera cada clase que añaden los scripts de Bootstrap y de Bulma. Con un bundler, pasa la misma configuración a `frisket/vite` o a `frisket/postcss`, que reemplazan el import de la hoja de estilos por su copia recortada.

El comando se niega a sobrescribir un archivo que no escribió, y todas las vías fallan ante una entrada de `content` que no coincide con ningún archivo, en lugar de publicar una hoja de estilos a la que le faltan sus clases.

## Documentación

La documentación de este paquete está en inglés.

- [Visión general de la documentación](docs/index.md): qué hace `frisket`, la evidencia y el orden de lectura.
- [Primeros pasos](docs/getting-started.md): una tienda, recortada con el comando, con Vite y con PostCSS.
- [Cómo decide frisket](docs/finding-classes.md): qué lee en cada lenguaje, cuándo se conserva una regla, `keep` y `dropUnreferenced`.
- [Configuración](docs/configuration.md): cada clave, su valor por defecto y las vías que la leen.
- [El comando](docs/command.md): `frisket build`, sus opciones y sus errores.
- [Why y check](docs/why-and-check.md): por qué una regla se quedó o se fue, y un recorte probado contra las páginas generadas.
- [Plugin de Vite](docs/vite.md) y [plugin de PostCSS](docs/postcss.md): configuración, reglas de los imports y actualización en vivo.
- [`build()` y `frisket/browser`](docs/api.md): el mismo build desde un script o en una página web.
- [Herramientas de build](docs/build-tools/index.md): la configuración para Astro, SvelteKit, Nuxt, React Router, Qwik City, Next.js, webpack, Rspack, Rsbuild, Parcel, Angular, `postcss-cli`, Django, Eleventy y WordPress.
- [Frameworks de CSS](docs/frameworks/index.md): la lista de `keep` para Bootstrap y Bulma, cuyos scripts añaden clases que ninguna plantilla nombra.
- [Comparado con PurgeCSS](docs/comparison.md): lo que cada uno conserva y elimina en las mismas hojas de estilos, cuánto tarda cada uno y dónde PurgeCSS es la mejor opción.
- [Migrar desde PurgeCSS](docs/moving-from-purgecss.md): en qué se convierte cada opción de PurgeCSS y qué no tiene equivalente.
- [Componer clases](docs/composing.md): `@compose`, para una clase propia construida a partir de las clases que escriben tus presets y tus hojas de estilos.
- [Escribir un preset](docs/writing-a-preset.md): el tipo `Preset` y los helpers, para autores de paquetes.
- [Solución de problemas](docs/troubleshooting.md): una regla que falta, una regla que debería haber desaparecido y cada mensaje de error.
- [Actualizar desde 0.7](docs/upgrading.md): cada cambio que puede romper un proyecto de 0.7.
- [Referencia de la API](docs/reference/index.md): cada export de `frisket`, `frisket/preset`, `frisket/vite`, `frisket/postcss` y `frisket/browser`.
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
- Una hoja de estilos de `stylesheets` se recorta, nunca se amplía: no escribe ninguna variante que la hoja de estilos no compile ya, y juzga una regla anidada con el selector de su padre, como la lee el navegador.
- `frisket` no encuentra presets por su cuenta. Instalar un paquete no hace nada hasta que la configuración enumera su preset en `presets`.

## Licencia

Este paquete tiene licencia [Apache-2.0](LICENSE).
