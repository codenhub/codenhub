---
title: SVG en línea
description: El plugin de Vite, que reescribe las etiquetas de icono a SVG en línea en tiempo de build y sirve un módulo por icono.
order: 4
source: eee4b61a45c7edc6f8f164cae92766b0a52f0750
---

# SVG en línea

Cuando prefieres distribuir los iconos como elementos `<svg>` en lugar de máscaras CSS, el plugin de Vite reescribe cada etiqueta `<i class="ic-...">` a un `<svg>` en línea en tiempo de build, y sirve cualquier icono suelto como un módulo propio. No escribe reglas de máscara: para eso, usa la [fuente de frisket](frisket.md).

```ts
// vite.config.ts
import lucide from "@codenhub/icons/data/lucide";
import viteIcons from "@codenhub/icons/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [viteIcons({ mode: "svg", defaultPrefix: "lucide", families: [lucide] })],
});
```

```css
@import "@codenhub/icons";
```

| Opción          | Propósito                                                                                    |
| --------------- | -------------------------------------------------------------------------------------------- |
| `mode`          | `"svg"`, obligatorio. Es el único modo; cualquier otro valor, o ninguno, falla de inmediato. |
| `families`      | Familias contra las que resolver. No se incluye ninguna por defecto.                         |
| `defaultPrefix` | Familia contra la que se resuelve un nombre sin calificar. No hay valor por defecto.         |
| `prefix`        | Prefijo de clase. Por defecto `ic`.                                                          |
| `strokeWidth`   | Valor por defecto para familias de trazos cuyas clases no llevan modificador.                |
| `colorOverride` | `false` omite los estilos de `--ic-color`. Consulta [CSP](#content-security-policy).         |
| `attribution`   | `auto`, `file` u `off`. Consulta [Licencias](../licensing.md).                               |
| `registry`      | Un `IconRegistry` preparado, en lugar de `families`.                                         |

Mantén `@import "@codenhub/icons";` en una hoja de estilos: las reglas base dimensionan y colorean el `<svg>` en línea igual que lo hacen con un `<i>`.

El plugin sirve `virtual:icons.css` como un módulo vacío, así que un layout que lo importa para la [fuente de frisket](frisket.md#dónde-queda-el-css) sigue compilando. Usa el plugin en lugar de la fuente de frisket, no junto a ella: ambos responden a `virtual:icons.css`, y gana el módulo vacío del plugin.

## Qué reescribe

El plugin reescribe etiquetas `<i>` y nada más: una clase de icono en otro elemento — o `.ic` en un `<span>` — no renderiza nada, porque no hay ninguna hoja de estilos que aporte su máscara. El plugin avisa en tiempo de build cuando encuentra una clase de icono en un elemento que no va a reescribir, nombrando la clase y el archivo.

El material gráfico SVG animado conserva su animación SMIL, incluso cuando se solicita movimiento reducido: CSS no puede detener SMIL. El respaldo estático de Line MD, y el hecho de que `ic-on-hover` mantenga el gráfico en reposo, aplican únicamente a las máscaras CSS; las clases de movimiento de glifo funcionan en ambos casos. El helper opcional `@codenhub/icons/play` reinicia un SVG en línea con `setCurrentTime(0)`; omite los reinicios bajo movimiento reducido pero no detiene una animación SMIL ya en curso. Consulta [Familias animadas](../concepts.md#familias-animadas) para ver los tiempos y los límites en navegadores.

Cambiar un proyecto existente desde máscaras CSS implica algo más que un cambio de configuración, porque el elemento que llega al navegador cambia de `<i>` a `<svg>`. Revisa dos detalles que tu antiguo `<i>` resolvía en silencio:

- **Tamaño.** El `<svg>` renderizado lleva una caja de `1em` como atributo de presentación, así que un icono se renderiza al tamaño del texto sin necesidad de hoja de estilos. CSS sigue ganando sobre eso: mantén `@import "@codenhub/icons"` en una hoja de estilos y las reglas base dimensionan el `<svg>` en línea a partir de `--ic-size` exactamente igual que dimensionan un `<i>`, de modo que tanto fijar `--ic-size` en un ancestro como las clases `ic-xs`–`ic-xl` funcionan. Sin ese import, un icono queda fijo en `1em`.
- **`hidden`.** `[hidden] { display: none }` es una regla de user-agent para elementos HTML, y un icono en línea vive en el espacio de nombres SVG, así que el atributo deja de ocultarlo. Un script que alterna un icono necesita una regla explícita `[hidden] { display: none }`, y una guarda escrita como `instanceof HTMLElement` deja de coincidir — un elemento SVG no lo es.

Una limitación es propia de los logotipos. Alrededor de 400 iconos de `logos` dibujan con gradientes, máscaras o rutas de recorte (`clip-path`), a los que hacen referencia por `id`. Los IDs de cada logo llevan su nombre como prefijo, así que dos logos distintos nunca colisionan, pero dos copias del mismo logo los comparten, y el navegador dibuja ambas copias desde la primera. Si esa primera copia está dentro de un elemento oculto con `display: none`, como en un menú móvil colapsado, todas las copias posteriores se renderizan en blanco (observado en Chromium). Coloca una copia visible antes de la oculta, oculta con `visibility: hidden` en su lugar o usa máscaras CSS para un logotipo que aparece más de una vez, ya que allí cada imagen de máscara es un documento propio. Lo mismo aplica a `renderSvg` y a [un módulo por icono](#un-módulo-por-icono).

La reescritura cubre `.html`, `.js`, `.jsx`, `.ts`, `.tsx`, `.vue`, `.svelte` y `.astro`. Un archivo `.astro` se reescribe en ambas mitades, su frontmatter escapado como JavaScript y su plantilla dejada como marcado; los archivos `.vue` y `.svelte` se dividen igual, con la plantilla leída como marcado y `<script>` como JavaScript. Un icono escrito como elemento JSX recibe los nombres de atributo de React, como `strokeWidth`, y un objeto `style` cuando el proyecto usa `@vitejs/plugin-react` o `@vitejs/plugin-react-swc`; Solid, Preact y Vue JSX reciben los nombres HTML, que pasan directo al DOM.

Escribe cada clase de icono completa como una cadena literal para que el plugin pueda detectarla: una clase armada en tiempo de ejecución, como `` `ic-${name}` ``, es invisible en tiempo de build y, sin hoja de estilos a la que recurrir, el elemento no renderiza nada. Siempre que el nombre del icono venga de estado o datos en tiempo de ejecución, usa [un módulo por icono](#un-módulo-por-icono).

## Content Security Policy

`--ic-color` llega a un icono de marca o a un logo multicolor a través de un atributo `style` en el marcado en línea, que una Content Security Policy bloquea salvo que permita `style-src-attr 'unsafe-inline'`. Bajo esa política el icono sigue mostrando sus propios colores, gracias a los atributos de presentación junto a cada `style`, pero el navegador informa cada atributo bloqueado como una infracción.

Define `colorOverride: false` para omitir esos atributos `style`:

```ts
viteIcons({ mode: "svg", families: [simpleIcons, logos], colorOverride: false });
```

Los iconos de marca y los logos multicolor se muestran entonces siempre en sus propios colores, y `--ic-color` ya no los recolorea; los iconos sin colores propios lo siguen respetando. Una regla de hoja de estilos todavía puede repintar un icono de marca, cuyo color va en un `<g color="#hex">` alrededor de su cuerpo: `.nav g[color] { color: inherit; }` pinta los iconos de marca de `.nav` en el color del texto. Unos 40 iconos de `logos` y `line-md` llevan atributos `style` en su propio dibujo, como `mix-blend-mode` o `transform-origin`, y los conservan; la misma política descarta esas declaraciones. `renderSvg` acepta la misma opción.

## Atribución

El SVG en línea no tiene hoja de estilos que lleve un comentario de licencia, así que con `attribution: "auto"`, el valor por defecto, o `"file"`, el build emite los avisos de las familias que usó como el asset `icons-attribution.txt`. Con `"off"` no emite nada, y avisa cuando una familia que usó requiere un aviso. [Licencias](../licensing.md) explica qué requiere cada familia.

## Un módulo por icono

Cuando un icono se elige de forma dinámica en tiempo de ejecución, importa un módulo virtual para ese icono en lugar de distribuir una familia entera:

```ts
const { svg } = await import("virtual:@codenhub/icons/lucide/heart");
element.innerHTML = svg;
```

El módulo exporta el marcado renderizado tanto como `svg` como en su exportación por defecto, junto con el objeto de icono resuelto como `icon`. El `<svg>` lleva la clase calificada del icono (como `ic-lucide-heart` bajo el `prefix` configurado) igual que una etiqueta reescrita, así que las reglas base lo dimensionan y colorean mediante `--ic-size`, `--ic-color` y las clases `ic-xs`–`ic-xl`. No lleva atributo `aria-hidden`: añádelo tú mismo para un icono decorativo, o dale a un icono con significado `role="img"` y una etiqueta. Cada import se convierte en su propio módulo, permitiendo al bundler hacer code-split y tree-shaking hasta iconos individuales. Una ruta sin calificar como `virtual:@codenhub/icons/close` se resuelve mediante tu prefijo por defecto configurado igual que cualquier otro nombre corto, y un icono desconocido hace fallar el build de forma explícita en lugar de enviar un elemento en blanco.

## Ver también

- [Métodos de entrega](index.md) — cómo se comparan los métodos.
- [frisket](frisket.md) — máscaras CSS solo para los iconos que usas.
- [Frameworks](../frameworks/index.md) — lo siguiente en el orden de lectura.
- [API de JavaScript](../javascript-api.md) — preparar un `registry` a mano.
