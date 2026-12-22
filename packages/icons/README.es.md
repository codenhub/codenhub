<!-- source: d0e2d742b1ffbf8d83c3599b2cf7b0eb57bb6700 -->

# @codenhub/icons

Sistema de iconos sin runtime para la web. Escribe `ic-lucide-heart` en tu marcado y el icono llega como una máscara CSS: sin imports, sin componentes y sin librería de iconos en tu bundle. Una sola clase, sin JavaScript dando vueltas solo para dibujar un corazón.

`@codenhub/icons` incluye 15 familias base generadas que suman más de 36,000 iconos, cada una con los avisos de licencia que su material gráfico requiere, para que un proyecto pueda adoptar iconos sin pasarse una tarde revisando licencias a mano. Dos familias de marcas opcionales añaden logotipos: `simple-icons`, con más de 3,000 en un solo color de marca cada uno (como GitHub y npm), y `logos`, con más de 2,000 a todo color (como Google y Slack). Las marcas siguen sujetas a las guías de uso de marca de sus respectivos propietarios.

## Instalación

```sh
pnpm add @codenhub/icons
```

## Uso

Los iconos llegan al proyecto a través de CSS. Con Tailwind CSS v4 basta una línea: todas las familias excepto las de marcas (`simple-icons` y `logos`) se pueden resolver, y Tailwind emite únicamente los iconos que usó tu marcado. Para usar una familia de marcas, declara el plugin por tu cuenta con `families`, como se indica en [Tailwind](docs/es/delivery/tailwind.md).

```css
@import "tailwindcss";
@import "@codenhub/icons/tw";
```

¿Sin Tailwind? Una hoja de estilos por familia no necesita paso de build, el preset de [`frisket`](docs/es/delivery/frisket.md) escribe solo los iconos que usaste desde Vite, PostCSS o un comando, y el [plugin de Vite](docs/es/delivery/vite.md) inserta los iconos como SVG en línea. [Métodos de entrega](docs/es/delivery/index.md) los compara, y todos entienden las mismas clases.

Un icono es un elemento que lleva una clase de icono: un `<i>`, o `.ic` en cualquier elemento que tú controles.

```html
<!-- independiente -->
<i class="ic-lucide-heart" aria-hidden="true"></i>

<!-- icono junto a una etiqueta: un elemento real dentro del control -->
<button class="btn"><i class="ic-lucide-check" aria-hidden="true"></i>Submit</button>

<!-- .ic, para un componente que renderiza su propia etiqueta (solo máscaras CSS) -->
<span class="ic ic-lucide-search" aria-hidden="true"></span>

<!-- grosor de trazo, para familias basadas en trazos -->
<i class="ic-lucide-heart/1.5" aria-hidden="true"></i>

<!-- un tamaño del eje de tamaños -->
<i class="ic-lucide-search ic-lg" aria-hidden="true"></i>

<i class="ic-lucide-loader-circle ic-anim-spin" aria-hidden="true"></i>
```

El tamaño y el color siguen custom properties: define `--ic-size` y `--ic-color` en el icono o en cualquier ancestro. Las clases `ic-xs`–`ic-xl` son atajos que fijan `--ic-size` a un valor en rem; el valor por defecto es `1em`. Los iconos se pintan con el color del texto, salvo los iconos de marca, que llegan con su color de marca hasta que `--ic-color` indique lo contrario: `:root { --ic-color: currentColor; }` vuelve monocromáticos todos los iconos.

## Documentación

- [Introducción a la documentación](docs/es/index.md): qué es el paquete, instalación y la configuración mínima que funciona.
- [Conceptos](docs/es/concepts.md): familias, cómo encontrar nombres de iconos, resolución de nombres, color, grosor de trazo, tamaño y accesibilidad.
- [Métodos de entrega](docs/es/delivery/index.md): CSS simple, Tailwind CSS v4, el preset de `frisket` y SVG en línea.
- [Frameworks](docs/es/frameworks/index.md): configuración para Astro, Next.js y SvelteKit.
- [API de JavaScript](docs/es/javascript-api.md): el registro, los renderizadores y el adaptador para conjuntos de terceros.
- [Licencias](docs/es/licensing.md): modos de atribución y qué debe incluir cada build.
- [Solución de problemas](docs/es/troubleshooting.md): cuando un icono no renderiza nada, sale como un cuadrado sólido o tiene el grosor incorrecto.
- [Referencia de la API](docs/reference/index.md): cada exportación de la raíz y de los puntos de entrada `/frisket`, `/play` y `/vite`, generada a partir del código fuente.

## Requisitos

| Requisito    | Detalles                                                                                                                                                                 |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Node.js      | 26 o posterior, para los plugins en tiempo de build, el preset de `frisket` y los helpers.                                                                               |
| Imports CSS  | Las herramientas del proyecto deben resolver imports de CSS desde paquetes.                                                                                              |
| Navegadores  | Debe soportar `mask-image` en CSS, que usan todos los métodos excepto el SVG en línea. Las máscaras animadas se probaron en Chromium; Firefox y Safari están sin probar. |
| Tailwind CSS | Versión 4 o posterior, y solo para los puntos de entrada `/tw` y `/tailwind`.                                                                                            |
| Opcional     | `frisket` ^0.8.0 para el preset `/frisket`, `vite` >= 5.0.0 para el plugin de Vite.                                                                                      |

## Notas

- No hay familia por defecto, porque nadie se pone de acuerdo en si `close` debería llamarse `x` o `times`: un `ic-heart` sin prefijo solo se resuelve donde indicaste una familia para él, como explica [Nombres](docs/es/concepts.md#nombres).
- El grosor de trazo, como en `ic-lucide-heart/1.5`, necesita un paso de build (Tailwind, `frisket` o SVG en línea); una hoja de estilos de familia simple se renderiza con su [grosor original](docs/es/concepts.md#grosor-de-trazo).
- Una [hoja de estilos de familia simple](docs/es/delivery/plain-css.md) contiene la familia entera, y las 17 juntas suman unos 39 MB, así que importa solo las familias que uses, o deja que Tailwind o `frisket` emitan solo tus iconos.
- Un icono es un elemento real: no existe forma con `::before`, `::after` ni en controles de formulario, y el modo `svg` del plugin de Vite solo reescribe etiquetas `<i>`. Para un icono en `background-image`, usa `getIconMaskUrl` o `getIconCssProps` ([Marcado](docs/es/concepts.md#marcado)).
- `anim` (y los nombres que empiezan por `anim-`), `on-hover`, `trigger` y `xs`–`xl` están [reservados](docs/es/concepts.md#nombres-reservados) para las clases de utilidad, así que ninguna familia ni ningún icono puede usarlos como nombre.
- Con movimiento reducido, las máscaras de Line MD muestran su gráfico estático, mientras que el SVG en línea sigue animado; consulta [Familias animadas](docs/es/concepts.md#familias-animadas).

## Licencia

Este paquete tiene licencia [Apache-2.0](LICENSE).

El material gráfico de iconos generado e incluido proviene de terceros, bajo términos ISC, MIT, Apache-2.0 y CC0. Consulta [NOTICE](NOTICE) para ver la lista completa. Cada hoja de estilos de familia abre con su propio aviso, y los pasos de build emiten los avisos de las familias que el build realmente usó, así que quien consume el paquete no carga con una obligación aparte por ellos; consulta la documentación de las opciones `attribution` que lo controlan. Las familias de marcas `simple-icons` y `logos` no deben ningún aviso de licencia, pero sus signos son marcas registradas de sus propietarios: usar cualquiera está sujeto a las guías de marca de su propietario, algo que ninguna opción de build satisface. Un conjunto de terceros adoptado mediante `adoptIconifySet` no queda cubierto; quien lo consume sigue siendo responsable de sus términos de licencia y de su material de atribución.
