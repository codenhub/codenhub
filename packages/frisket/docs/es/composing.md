---
title: Componer clases
description: Construye una clase propia a partir de las clases que escriben tus sources, con @compose, en el comando y en ambos plugins.
order: 6
source: 2051895b4c5f51307e923ee779fb8c1d1476548d
---

# Componer clases

Las clases de un sistema de diseño están pensadas para combinarse: un botón de guardar es `btn primary soft sm` dondequiera que aparezca. Escribir esas cuatro palabras en cada plantilla funciona hasta que cambia el botón de guardar, y entonces cambian con él todas las plantillas, incluida esa de la que nadie se acuerda. `@compose` nombra la combinación una sola vez, en tu propia hoja de estilos:

```css
/* src/app.css */
@import "@codenhub/styles";

.btn-save {
  @compose btn primary soft sm;
}
```

```html
<button class="btn-save">Save</button>
```

`frisket` reemplaza la regla por las reglas de `btn`, `primary`, `soft` y `sm`, en ese orden, con `.btn-save` dondequiera que tenían su propia clase. La página recibe los mismos estilos que con `class="btn primary soft sm"`, y cada regla se queda en la `@layer` en la que la puso su source, así que `.btn-save` pesa lo que pesan las cuatro clases juntas.

Las clases salen de tus sources: un source que las ofrece le da a `frisket` sus reglas, como describe [Escribir un source](./writing-a-source.md#composename-opcional). Un source de `css(file)` ofrece las clases de su hoja de estilos, como describe [Una hoja de estilos simple](#una-hoja-de-estilos-simple), y tu hoja de estilos ofrece las suyas, como describe [Las clases propias de tu hoja de estilos](#las-clases-propias-de-tu-hoja-de-estilos). Consulta la documentación de cada paquete para saber si su source compone.

## Una hoja de estilos simple

Un proyecto con Bootstrap, o con una hoja de estilos propia, la enumera como source y compone sus clases de la misma manera, y Bootstrap no tiene por qué enterarse:

```js
// frisket.config.js
import { css } from "frisket";

export default { sources: [css("node_modules/bootstrap/dist/css/bootstrap.css")] };
```

```css
/* src/app.css */
.btn-save {
  @compose btn btn-primary btn-sm;
}
```

Una hoja de estilos no dice cuáles de sus reglas pertenecen a qué clase, así que `css(file)` da cada regla cuyo selector nombra la clase en cualquier lugar salvo dentro de `:not()`, con `.btn-save` en su lugar, dentro de los mismos bloques `@media`, `@supports`, `@container`, `@layer` y `@scope`:

| En `bootstrap.css`                                            | En tu hoja de estilos                |
| ------------------------------------------------------------- | ------------------------------------ |
| `.btn:hover`                                                  | `.btn-save:hover`                    |
| `.btn-check:checked + .btn`                                   | `.btn-check:checked + .btn-save`     |
| `.btn, .link` o `:is(.btn, .link)`                            | `.btn-save` o `:is(.btn-save)`       |
| `.btn:not(.btn:disabled)`                                     | `.btn-save:not(.btn-save:disabled)`  |
| `@scope (.btn) { .icon { … } }`                               | `@scope (.btn-save) { .icon { … } }` |
| `.card:not(.btn)`, o `.btn` solo anidado dentro de otra regla | nada: la regla no es de `btn`        |

Se lee la hoja de estilos entera, así que también se compone una clase que ninguna página nombra. Un `url()` relativo en una regla compuesta sigue llegando a su archivo: `url(./bg.png)` en `vendor/kit/kit.css` se reescribe para llegar a `vendor/kit/bg.png` desde tu hoja de estilos. En Vite, que ya ha resuelto las rutas propias de tu hoja de estilos cuando se expande `@compose`, lo resuelve en su lugar el plugin: el servidor de desarrollo sirve el archivo desde donde está, y un build lo emite como asset, como hace Vite con tus propias imágenes. Lo que lee una regla compuesta, sea una propiedad personalizada, unos keyframes o una fuente, sigue sujeto a [`dropUnreferenced`](./configuration.md#dropunreferenced).

Las clases que una regla compone a partir de la misma hoja de estilos se componen juntas, así que un selector que necesita dos de ellas en un mismo elemento funciona como en tu marcado. Con Bulma en la lista, `.btn-save { @compose button is-primary; }` recibe:

| En `bulma.css`             | En tu hoja de estilos                                                                                             |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `.button.is-primary`       | `.btn-save.btn-save`, que pesa lo mismo que `.button.is-primary`                                                  |
| `.button:not(.is-primary)` | `.btn-save:not(.btn-save)`, que no coincide con nada, igual que el original no coincide con ningún botón primario |

Ninguna de las dos filas es una errata. Cada una de esas reglas llega una sola vez, con la última de sus clases que nombra `@compose`, así que `.button.is-primary` llega con las reglas de `is-primary`, después de las de `button`. Las clases propias de tu hoja de estilos se componen juntas de la misma manera, después de las del source, incluso las que también da un source: con `.button.is-primary { color: white; }` en tu hoja de estilos, `.btn-save.btn-save` recibe la regla de Bulma y después la tuya. Una clase que da otro source, una bajo una variante y una que contiene a su vez `@compose` se componen cada una por separado. Para poner dos clases bajo una variante, componlas en una clase propia, como `.primary-button { @compose button is-primary; }`, y compón `md:primary-button`.

Donde el resultado difiere de escribir las clases en tu marcado, escribe la regla a mano o conserva la clase en el marcado:

- **Un selector que necesita dos clases compuestas una a una.** `.big-save { @compose btn-save is-small; }`, donde `btn-save` compone `button`, convierte `.button.is-small` en `.button.big-save`, y un elemento que solo tiene `big-save` no coincide con él. Nombra las dos clases en una misma regla.
- **Un selector que nombra la clase dos veces.** `.btn + .btn` se convierte en `.btn-save + .btn-save`: un botón de guardar después de un `.btn` simple no coincide con él.
- **Dos clases que fijan la misma propiedad.** Gana la clase que `@compose` nombra en último lugar, mientras que en el marcado gana la regla que va después en la hoja de estilos. Nombra las clases en el orden en que las define la hoja de estilos.
- **Un `:is()` que pierde su selector más específico.** `:is(.btn, #nav a)` pesa lo que un id; su copia, `:is(.btn-save)`, pesa lo que una clase.
- **Una clase que nombra una regla anidada.** `.btn { & + .btn { } }` se convierte en `.btn-save + .btn`: dos botones de guardar seguidos no coinciden con él.
- **Una regla dentro de una `@layer { }` sin nombre.** Su copia cae en una capa nueva propia, después de todas las capas declaradas hasta ese punto.

## Las clases propias de tu hoja de estilos

Una clase que define tu hoja de estilos se compone en esa hoja de estilos, en todas las vías, sin nada que enumerar:

```css
/* src/app.css */
.card {
  padding: 1rem;
}

.panel {
  @compose card;
}
```

`.panel` recibe `padding: 1rem`, según las reglas de [Una hoja de estilos simple](#una-hoja-de-estilos-simple).

- **Las reglas de tus sources, y después las tuyas.** Una clase que compone un source y a la que tu hoja de estilos también da estilos recibe las dos, primero las reglas del source, como las recibe en tu marcado un elemento con esa clase. Con Bootstrap en la lista, y esto en tu hoja de estilos:

  ```css
  .btn {
    border-radius: 0;
  }

  .btn-save {
    @compose btn;
  }
  ```

  `.btn-save` recibe las reglas `.btn` de Bootstrap y después `border-radius: 0`, así que queda tan cuadrado como todos los botones con `class="btn"`. Cuando dos sources componen la clase, la parte del source la da el primero en `sources`. En el comando, donde tu hoja de estilos también está en la lista, sus reglas llegan una sola vez, después de las de los demás sources, sea cual sea su lugar en la lista. Bajo una variante, `@compose md:btn` envuelve ambas.

- **La propia hoja de estilos, tal como la escribiste.** Una clase de un archivo que la hoja de estilos importa con `@import` no se compone; enumera ese archivo como source de [`css(file)`](./configuration.md#una-hoja-de-estilos-propia-cssfile), que compone en todas las vías. Un `@compose` en un archivo que otra hoja de estilos importa llega a las clases de la hoja de estilos que lo importa.
- **En Vite, una hoja de estilos en CSS, o una que enumeras.** Una hoja de estilos Sass, Less o Stylus no ofrece clases propias, ya que `frisket` la lee tal como la escribiste, salvo que la [enumeres como source](./configuration.md#una-hoja-de-estilos-sass-less-o-stylus): entonces sus clases salen del CSS que compila Vite, y se componen como las de un archivo `.css` de la lista. En PostCSS, `frisket` lee la hoja de estilos tal como se la entrega PostCSS, después de los plugins que van antes que él, así que funciona una que compiló un paso anterior, esté en la lista o no.

## Lo que puede contener una regla

- **Una sola clase como selector, en el nivel superior de la hoja de estilos.** `.toolbar .btn-save`, `.a, .b` y una regla dentro de `@media` o dentro de otra regla fallan. Pon la condición en tu marcado, o escribe a mano la regla para ella.
- **Declaraciones propias junto a `@compose`**, que se quedan en tu regla y van después de las compuestas, así que las sobrescriben:

  ```css
  .btn-save {
    @compose btn primary;
    min-width: 8rem;
  }
  ```

- **Una clase que compusiste en la misma hoja de estilos**, en cualquier orden: `.btn-danger { @compose btn-save destructive; }` toma cada regla que tiene `.btn-save`, como lo haría `class="btn-save"`: lo que da su `@compose` y sus declaraciones, donde está su regla, y sus demás reglas, como `.btn-save:hover` o una dentro de `@media`, en el orden de tu hoja de estilos. Una clase compuesta en otra hoja de estilos no se puede componer, ya que cada hoja de estilos se expande por separado.
- **Una clase bajo una variante**, como `@compose btn md:primary`: las reglas que recibe `md:primary` en tu marcado, de la misma tabla [`variants`](./writing-a-source.md#variants-opcional), con `.btn-save` en el lugar de la clase. Una clase compuesta en la misma hoja de estilos también acepta una. Unos dos puntos escapados forman parte de la clase, así que `@compose md\:p-4` compone el `md:p-4` de Tailwind sin variante. Cada clase acepta una variante: `md:hover:btn` falla. Para apilar dos, compón la interior en una clase propia, como `.btn-hover { @compose hover:btn; }`, y compón esa bajo la exterior, como `@compose md:btn-hover`. Una variante a la que dos sources dan CSS distinto, o una regla que la variante no puede envolver, falla en el `@compose` que la nombra, como describe [Bajo una variante](#bajo-una-variante) para tu marcado.

## Bajo una variante

Una clase compuesta acepta las variantes de tus sources, en tu marcado, como cualquiera de sus clases:

```html
<!-- Un enlace simple en un teléfono, el botón de guardar de `md` en adelante. -->
<a class="link md:btn-save" href="/save">Save</a>
```

`md:btn-save` recibe cada regla que recibe `btn-save`, incluidas tus declaraciones junto a `@compose` y sus demás reglas, como `.btn-save:hover`, dentro de la media query de la variante. Las variantes son las que tus sources enumeran en su tabla [`variants`](./writing-a-source.md#variants-opcional); si ningún source enumera una, `md:btn-save` no recibe ninguna regla.

- **Solo se escriben las formas que nombran tus archivos**, en todas las vías, así que una clase que compones no cuesta nada bajo las variantes que ninguna página usa. En `vite dev`, la hoja de estilos se actualiza cuando una página nombra una nueva por primera vez.
- **Después de las reglas propias de tu hoja de estilos**, en la `@layer` en la que estaba su regla, y en el orden de las variantes en la tabla: una variante que la tabla enumera más tarde va después de una que enumera antes, así que gana entre selectores de la misma especificidad. Con una tabla que enumera `md` antes que `lg`, `lg:btn-save` sobrescribe a `md:btn-save`, que sobrescribe a `btn-save`. Una variante que añade algo al selector, como `hover`, que escribe `.hover\:btn-save:hover`, pesa más que `btn-save` dondequiera que coincide, sea cual sea su lugar en la tabla.
- **Dos sources que dan a una variante CSS distinto** fallan cuando escribes una clase bajo esa variante, nombrando la variante y los dos sources. Una variante que da un solo source, o que los dos dan igual, funciona.
- **Una forma cuyas reglas no se pueden copiar solo falla cuando la escribes.** Una clase compuesta cuyas reglas incluyen una que no se puede escribir bajo una variante, como un `@keyframes`, funciona tal cual, y falla, nombrando tu hoja de estilos y la línea, cuando tu marcado la nombra bajo una variante.

## Dónde funciona

La misma hoja de estilos funciona en todas las vías, sin ninguna opción que configurar:

- **[Vite](./vite.md):** cada hoja de estilos que genera Vite, en CSS o compilada desde Sass, Less o Stylus, incluido un archivo que una de ellas importa con `@import`; una compilada solo compone sus propias clases una vez que la enumeras, como dice [Las clases propias de tu hoja de estilos](#las-clases-propias-de-tu-hoja-de-estilos). Una edición actualiza la página como cualquier edición de CSS, y lo mismo hace una edición de una hoja de estilos de `css(file)` desde la que compone tu hoja de estilos, salvo que esté bajo `node_modules`, que el watcher de Vite deja fuera: reinicia `vite dev` después de cambiar una que esté ahí.
- **[PostCSS](./postcss.md):** cada hoja de estilos sobre la que se ejecuta el plugin, incluidos los archivos que `postcss-import` pone en línea, se ejecute primero uno u otro.
- **[El comando](./command.md):** enumera tu hoja de estilos como source de `css(file)`, como harías para recortarla, y el comando la expande antes de recortarla.

En el comando, una clase compuesta que ningún archivo nombra se recorta con el resto de la hoja de estilos. En los plugins siempre se escribe, como cada regla de tu propia hoja de estilos. Una clase compuesta bajo una variante solo se escribe donde la nombra un archivo, en todas las vías.

## Errores

Cada uno nombra la hoja de estilos y la línea, después del prefijo propio de la vía, como en `frisket/vite: src/app.css:4: …`:

- `no source composes "btn"` — ningún source de la configuración ofrece esa clase, y tu hoja de estilos no la define. Comprueba cómo está escrita, que el source del paquete está en la lista y compone clases, y que la clase no está en un archivo que importa tu hoja de estilos.
- `@compose is only allowed in a rule whose selector is one class, not ".toolbar .btn-save"`, y `@compose is only allowed in a rule at the top level of the stylesheet whose selector is one class` para uno dentro de `@media` o de otra regla.
- `@compose names no class`.
- `no source gives the variant "sm" in "sm:primary"` — ningún source de la lista tiene `sm` en su tabla `variants`. Comprueba cómo está escrita, y que el source que la enumera está en la configuración.
- `@compose takes one variant per class, not "md:hover:btn"` — compón `hover:btn` en una clase propia y compón esa bajo `md`, como muestra [Lo que puede contener una regla](#lo-que-puede-contener-una-regla).
- `md:spin cannot be written from @keyframes spin, which holds no rules.`, y `md:primary cannot be written: kit-a and kit-b give the variant "md" different CSS.` — la variante no puede envolver las reglas de la clase, o dos sources no se ponen de acuerdo sobre ella, como describe [Bajo una variante](#bajo-una-variante). Compón la clase sin la variante, o escribe esa regla a mano.
- `.btn-save is composed twice in this stylesheet` — une las dos reglas en una.
- `@compose forms a cycle: btn-save, btn-danger, btn-save` — cada clase compone la siguiente; quita uno de los eslabones.

Un source de `css(file)` cuya hoja de estilos contiene `@compose`, leído fuera del comando y de los plugins, como en un script propio, falla con `src/app.css uses @compose, which only the frisket command and plugins expand.`

## Siguiente

[Escribir un source](./writing-a-source.md) muestra cómo un paquete ofrece sus clases a `@compose`, junto con el resto de la interfaz de un source.
