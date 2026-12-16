---
title: Escribir un source
description: La interfaz Source, cómo llama frisket a cada miembro, cómo funciona delivery y los helpers de CSS con los que el source de un paquete escribe sus reglas.
order: 7
source: 723c2ac2acf460a0cc46bee9909572d34edb94e0
---

# Escribir un source

Esta página es para quien mantiene un paquete cuyo CSS debería participar en un build de `frisket`. Un proyecto que solo usa sources puede saltársela.

La mayoría de los paquetes no necesitan ningún source. Si tu paquete publica una hoja de estilos simple, un proyecto la recorta con `css("node_modules/your-package/dist/style.css")` o con una copia de ella, y tú no escribes nada, que es el source más fácil de mantener. Un source es para reglas que una hoja de estilos no puede enumerar de antemano: `@codenhub/icons` construye la regla de un icono a partir de sus datos SVG, y una clase como `ic-heart/1.5` nombra un grosor de trazo que ninguna hoja de estilos podría enumerar. `@codenhub/styles` coloca cada utilidad entre sus propias reglas en un orden fijo, lo que necesita datos que una hoja de estilos no contiene.

## La forma de un source

Un source es un objeto simple. Tu paquete exporta una función que recibe sus opciones y devuelve uno, como hace `icons({ families: [lucide] })`, y el proyecto enumera el resultado en `sources`.

```js
// @acme/badges/frisket.js
import { classSelector } from "frisket/source";

const COLORS = { new: "gold", hot: "tomato", sale: "seagreen" };

export default function badges() {
  return {
    name: "@acme/badges",
    delivery: { replaces: ["@acme/badges"] },
    isClass(word) {
      return word.startsWith("badge-") && Object.hasOwn(COLORS, word.slice(6));
    },
    css(found) {
      return [...found]
        .toSorted()
        .map((name) => `${classSelector(name)}{background:${COLORS[name.slice(6)]}}`)
        .join("");
    },
  };
}
```

Un proyecto con `<span class="badge-hot">` en una plantilla y `@import "@acme/badges";` en su hoja de estilos recibe ahora ahí `.badge-hot{background:tomato}`, y nada para `new` ni `sale`.

`name`, `delivery`, `isClass` y `css` son obligatorios. `frisket` comprueba que cada source tenga un `name` de tipo cadena, un `delivery` con una de las dos formas de abajo y las funciones `isClass` y `css`, y que `css` devuelva una cadena. Todo lo demás es tuyo: `frisket` no conoce ninguna opción, clase ni archivo de tu paquete, y no le pasa nada a tu función.

## Cada miembro y cuándo se llama

### `name`

Una cadena que nombra el source en los mensajes, normalmente el nombre del paquete. Cada error que lanza tu source le llega a quien usa el proyecto con ella delante, como `@acme/badges: …`, para que sepa cuál de sus sources falló.

### `delivery`

Adónde va tu CSS. Tiene una de dos formas, y los plugins de [Vite](./vite.md) y [PostCSS](./postcss.md) implementan las dos para cada source:

- **`{ replaces: [...] }`**: tu CSS ocupa el lugar de cada import de la lista. En Vite, cada import se resuelve a un archivo que contiene tu CSS para él; con PostCSS, cada `@import` se convierte en tus reglas. El import de un paquete se reconoce por su nombre exacto, así que enumera cada punto de entrada que quieras recortar, como `["@acme/badges", "@acme/badges/dark"]`. Una entrada que nombra un archivo que existe, como `./src/x.css`, resuelto desde el directorio de trabajo, se reconoce en cambio por el archivo al que llega un import, que es como funciona `css(file)`.
- **`{ module, after }`**: tu CSS es una hoja de estilos propia, junto a un import que se queda. Vite la sirve como el módulo virtual `module`, como `virtual:badges.css`, y la enlaza desde cada página; a un nombre sin `.css` se le añade, ya que Vite trata un módulo como CSS por su extensión. PostCSS la añade al final de cada hoja de estilos que importa `after`, como `@acme/badges`, que el proyecto sigue importando y que tú sigues publicando como tus reglas base.

`frisket build` escribe cualquiera de los dos tipos en su único archivo de salida, en el lugar del source dentro de `sources`.

### `isClass(word)`

Si `word` es una de tus clases. Se llama de forma síncrona, una vez por cada palabra distinta del proyecto, y la respuesta se recuerda, así que puede leer tus datos la primera vez que se llama y guardarlos.

Una palabra llega entera, con la variante incluida: `badge-hot`, `md:badge-hot`, `hover:badge-hot` o `badge-hot/50`. Reclama exactamente las formas para las que escribes reglas. Una palabra que no reclamas, y que ningún otro source reclama, se vuelve a leer por sus partes alrededor de cada `:`, `.` y `/`, como explica [Cómo se encuentran las clases](./finding-classes.md#las-palabras-y-sus-partes), así que dejar `md:badge-hot` sin reclamar sigue encontrando `badge-hot`.

Reclama con precisión. Un source que reclama cada palabra que empieza por `b` recibe `button`, `body` y `break`, y escribe reglas que nadie pidió.

### `isCopy(text)` (opcional)

Si `text`, el contenido de un archivo del proyecto, es una copia de un archivo que publica tu paquete. Devuelve `true`, o una promesa de `true`, y `frisket` se salta ese archivo por completo. Una copia de tu hoja de estilos completa nombra todas las clases que tienes, así que leerla, digamos desde una carpeta de `collectstatic`, las conservaría todas.

Se le pregunta por cada archivo que lee `frisket`, antes de leerlo en busca de palabras, hasta que un source dice que sí, así que haz que sea barato: compara la longitud o un banner inicial antes de comparar el texto entero.

### `css(found, entry)`

El CSS para `found`, el conjunto de clases que tu source reclamó en el proyecto. Puede devolver una cadena o una promesa de una.

- Para un source `{ replaces }`, los plugins lo llaman una vez por cada import de `replaces`, con ese import como `entry`, para que cada punto de entrada reciba su propio CSS recortado. `frisket build` lo llama sin `entry`, y espera el CSS de todo lo que el source escribe en una sola hoja de estilos.
- Para un source `{ module, after }`, se llama sin `entry`.
- `found` puede estar vacío. Devuelve lo que necesita un proyecto vacío, que pueden ser tus reglas base, o `""`.

El plugin de Vite solo lo vuelve a llamar cuando cambian las clases que reclamó tu source, así que devuelve el mismo CSS para el mismo conjunto: nada de marcas de tiempo ni ids aleatorios. Lanza un `Error` con un mensaje que diga qué corregir; `frisket` le añade tu `name` delante.

### `compose(name)` (opcional)

Las reglas de `name`, una de tus clases, para un proyecto que escribe `@compose name` en su hoja de estilos, como describe [Componer clases](./composing.md). Devuelve una cadena o una promesa de una, o `undefined` para una clase que no ofreces, y `frisket` le pregunta al siguiente source.

Escribe cada regla de la clase con `&` donde la clase es el sujeto, dentro de la `@layer` a la que pertenece si tus reglas usan capas, y `frisket` pone en su lugar la clase del proyecto. Para los badges de arriba:

```js
compose(name) {
  return this.isClass(name) ? `&{background:${COLORS[name.slice(6)]}}` : undefined;
},
```

Con `.hot-deal { @compose badge-hot; }` en la hoja de estilos de un proyecto, el proyecto recibe `.hot-deal{background:tomato}`. `frisket` reemplaza `&` solo en los selectores, y solo comprueba que la respuesta sea una cadena. Devuelve todas las reglas que tiene la clase, sus estados y media queries incluidos, y nada de otra clase: tú sabes qué reglas son propias de la clase, algo que un selector por sí solo no dice. `name` nunca contiene una variante: para `@compose md:badge-hot`, `frisket` pide `badge-hot` y envuelve tus reglas como dice tu tabla [`variants`](#variants-opcional), igual que hace con una clase compuesta escrita bajo una variante.

Se llama una vez por cada clase que compone una hoja de estilos, cada vez que se genera la hoja de estilos. Si lo omites, el `@compose` de tus clases en un proyecto falla, nombrando la clase.

A cada clase se le pregunta por separado, aunque una regla componga varias de las tuyas, así que dale a cada clase reglas que la nombren solo a ella. Una regla que necesita dos de tus clases en un mismo elemento, como `.badge.hot`, le llega a un proyecto que compone ambas como `&.hot` para una y `.badge&` para la otra, con lo que no coincide un elemento que solo tiene la clase que compone. Las clases de una hoja de estilos de [`css(file)`](./composing.md#una-hoja-de-estilos-simple) son distintas: `frisket` lee el archivo entero, así que las clases que una regla compone a partir de él se componen juntas.

### `variants` (opcional)

Las variantes que acepta la clase compuesta de un proyecto, como `md:btn-save`: el CSS de cada variante por nombre, con `$s` para el selector y `$b` para el cuerpo, la tabla que recibe `writeCandidate` en [Capas y variantes](#capas-y-variantes). Dala cuando tus clases acepten variantes, para que una clase compuesta a partir de ellas acepte las mismas:

```js
variants: {
  md: "@media (width >= 48rem){$s{$b}}",
  hover: "$s:hover{$b}",
},
```

`frisket` escribe una forma solo donde la nombra un archivo del proyecto, después de la hoja de estilos del proyecto, en el orden de tu tabla, así que una variante posterior sobrescribe a una anterior. Ese orden es el de las propiedades tal como las enumera JavaScript, que pone un nombre que es un número entero, como `2`, antes que todos los demás: dale a esa variante una letra, como `x2`, para mantenerla en su sitio. Un nombre vacío, o que contiene dos puntos o un espacio, falla, ya que no se puede escribir ninguna clase bajo él.

Cuando dos sources dan a una variante CSS distinto, una clase escrita bajo ella falla, nombrando a los dos, así que da el mismo CSS que los demás paquetes que un proyecto usa junto al tuyo.

## Empaquetar un source

Exporta la función desde su propio punto de entrada, como `@acme/badges/frisket`, para que un proyecto que nunca genera con `frisket` nunca la cargue. Después declara `frisket` como dependencia peer opcional, con el rango contra el que probaste:

```json
{
  "exports": { "./frisket": "./dist/frisket.js" },
  "peerDependencies": { "frisket": "^0.8.0" },
  "peerDependenciesMeta": { "frisket": { "optional": true } }
}
```

Como peer, `frisket` es la copia que instaló el proyecto, así que tu source y el build comparten un mismo conjunto de helpers. Opcional significa que un proyecto que usa tus hojas de estilos sin `frisket` no instala nada más, y un gestor de paquetes avisa cuando el `frisket` del proyecto queda fuera de tu rango. La interfaz de source y los helpers son experimentales, así que una versión menor puede cambiarlos, incluso después de la 1.0: limita el rango a la siguiente versión menor.

## Los helpers

`frisket/source` exporta las piezas que usa el propio `frisket`, para que un source escriba reglas como lo hace cualquier otro source, y el tipo `Source`. Cada una aparece en la [referencia de la API](../reference/source.md) (en inglés) con su firma completa. La configuración de un proyecto nunca las necesita, y por eso viven aparte del propio `frisket`.

### Leer y recortar CSS

- **`parse(css)`** lee CSS en un árbol de objetos `Node`, y **`serialize(nodes)`** lo vuelve a escribir byte a byte. **`format(nodes)`** escribe una declaración por línea y sangra los bloques dentro de las at-rules, como hace [`frisket build --no-minify`](./command.md#lo-que-escribe). El parser lee cualquier hoja de estilos, minificada o escrita a mano: cada bloque es una regla, una at-rule de agrupación que contiene reglas (`@media`, `@supports`, `@layer`, `@container`, `@scope`, `@starting-style`), o una at-rule que se conserva entera, como `@keyframes`. Una regla anidada se queda en el cuerpo de su padre, donde `purge` y `classesOf` la leen por separado.
- **`purge(nodes, used)`** devuelve el árbol sin las reglas que no pueden coincidir con `used`, incluidas las anidadas, según las reglas que enumera [Configuración](./configuration.md#una-hoja-de-estilos-propia-cssfile) para `css(file)`. `used` es un `ClassSet`: un `Set`, o cualquier objeto con un método `has(name)`.
- **`canMatch(selector, used)`** dice si un selector puede coincidir, y responde que no para uno que excluye lo que exige, como `.btn:not(.btn)`, y **`classesOf(nodes)`** recoge cada nombre de clase que leen los selectores de un árbol.
- **`classSelector(name)`** escribe el selector de una clase escapado, como `.\32 xl\:flex` para `2xl:flex`. Construye con él cada selector a partir de un nombre de clase, ya que una clase puede contener `:`, `.` o `/`.
- **`splitTop(text, separator)`** divide en cada separador que está fuera de corchetes, cadenas y comentarios, como una lista de selectores en sus comas.
- **`findClasses(text, known)`** produce cada clase de `known` que nombra `text`, según las reglas de palabras con las que `frisket` lee los archivos. Un script de build puede usarla para encontrar clases de la misma manera fuera de un build.

### Capas y variantes

`frisket` no tiene ningún orden de capas ni ninguna tabla de variantes: en qué capas escribe un source, y qué significa `md:` o `dark:`, le toca decirlo al source. Un source cuyo CSS puede ser el primero en usar sus capas en una página declara primero su orden, como `@layer theme,base,components,utilities;`, ya que un navegador ordena las capas en el orden en que las encuentra por primera vez, y también nombra sus subcapas, como `@layer utilities.families,utilities.icons;`. Ni el comando ni los plugins escriben una declaración de capas.

Una variante es un nombre y el CSS con el que envuelve una regla, donde `$s` es el selector y `$b` el cuerpo, como `{ hover: "@media (hover:hover){$s:hover{$b}}", md: "@media (min-width:48rem){$s{$b}}" }`. El texto antes de `$s`, como en `:is(:where(.group):hover $s)`, envuelve por separado cada selector de una lista cuando `writeCandidate` la escribe. `@codenhub/styles` y `@codenhub/icons` comparten una tabla, así que una variante significa lo mismo en los dos.

### Escribir reglas

- **`writeRule(selector, body, template?)`** escribe `selector{body}` o, con la plantilla de una variante, la regla envuelta en ella.
- **`writeCandidate(candidate, css, variants)`** escribe un candidato como `md:badge-hot` a partir de las reglas simples de su clase, `.badge-hot{…}`, y de `variants`, la tabla de arriba: el texto antes del primer `:` nombra la variante. Renombra la clase en cada selector y envuelve cada regla en la variante, y mantiene dentro de ella una regla que está dentro de una at-rule de agrupación, como un `@media` de movimiento reducido. Las reglas de un candidato simple vuelven sin cambios. Lanza un `RangeError` para una variante que falta en la tabla, cuando un selector no nombra la clase, o para una at-rule sin reglas dentro, como `@keyframes`, a la que no se aplica ninguna variante: escríbelas una vez, fuera del candidato.
- **`insertByKey(children, keys, written)`** intercala las reglas escritas, cada una un `KeyedRule` de `key` y `css`, entre las reglas propias de una capa según su clave de orden, sin cambiar `children`. `keys` contiene una clave por hijo, o `null` para un hijo cuyo lugar no importa. Lanza un `RangeError` cuando los recuentos no coinciden.

Con eso, el source de badges de arriba gana variantes en pocas líneas:

```js
// @acme/badges/frisket.js
import { classSelector, writeCandidate } from "frisket/source";

const COLORS = { new: "gold", hot: "tomato", sale: "seagreen" };
const VARIANTS = { hover: "@media (hover:hover){$s:hover{$b}}", md: "@media (min-width:48rem){$s{$b}}" };

// La clase que nombra un candidato, o "" para un prefijo que no es una variante, como `class:`.
function classOf(word) {
  const colon = word.indexOf(":");

  return colon === -1 ? word : Object.hasOwn(VARIANTS, word.slice(0, colon)) ? word.slice(colon + 1) : "";
}

export default function badges() {
  return {
    name: "@acme/badges",
    delivery: { replaces: ["@acme/badges"] },
    isClass(word) {
      const name = classOf(word);

      return name.startsWith("badge-") && Object.hasOwn(COLORS, name.slice(6));
    },
    css(found) {
      return [...found]
        .toSorted()
        .map((candidate) => {
          const name = classOf(candidate);

          return writeCandidate(candidate, `${classSelector(name)}{background:${COLORS[name.slice(6)]}}`, VARIANTS);
        })
        .join("");
    },
  };
}
```

`md:badge-hot` ahora escribe `@media (min-width:48rem){.md\:badge-hot{background:tomato}}`. Un source real también ordena sus reglas para que las de una variante vayan después de las simples, algo con lo que ayuda `insertByKey`.

## Siguiente

[Solución de problemas](./troubleshooting.md) reúne lo que sale mal en un build, desde el lado del proyecto, con cada solución.
