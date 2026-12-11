---
title: Registros
description: Los cinco buckets, cómo se comparan los identificadores, qué coincidencia gana y cuándo usar un registro propio en lugar del global.
order: 3
source: 14a876eea915d7044dfcd0e09a38053dc7f66019
---

# Registros

Un registro es donde describes los fallos que conoces. Esta página explica cómo llenarlo, cómo lo recorre `createAppError` y cómo elegir entre el registro global y registros propios. Si alguna vez un error sale con un mensaje que no esperabas, la respuesta está en algún lugar de esta página.

## Feedback: lo que produce una coincidencia

Cada entrada asocia un identificador con un feedback, un objeto `ErrorFeedback`. Aquí el gestor de proyectos describe el límite de solicitudes de su API:

```ts
registry.codes.add("E_RATE_LIMIT", {
  message: "Recibimos demasiadas solicitudes. Espera unos minutos y vuelve a intentarlo.",
  messageKey: "error.myApp.api.rateLimit",
  source: "my-app.api",
  isRetryable: false,
});
```

| Campo              | Obligatorio | Significado                                                                                                                             |
| ------------------ | ----------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `message`          | Sí          | El texto que ve la gente. Escribe qué pasó y qué hacer a continuación.                                                                  |
| `messageKey`       | No          | Una clave de traducción. Cualquier string no vacío, así que puedes reutilizar las claves que ya tiene tu catálogo.                      |
| `source`           | No          | Una etiqueta de dónde vino el fallo. Cualquier string no vacío.                                                                         |
| `isRetryable`      | No          | Si la llamada que falla se puede repetir tal cual sin riesgo. Por defecto es `false`; consulta [El AppError](app-error.md#isretryable). |
| `domExceptionOnly` | No          | Si la entrada solo coincide con un `DOMException`. Por defecto es `false`; consulta [más abajo](#coincidir-solo-con-un-domexception).   |

Las entradas se validan y se copian cuando las agregas. Un `message` vacío, o un campo del tipo equivocado, lanza `TypeError` ahí mismo, al arrancar, en lugar de más tarde, en medio del manejo de algún otro error.

### Nombrar un código en lugar de palabras

Una entrada puede nombrar un código registrado en lugar de llevar palabras propias, un `ErrorCodeAlias`. La capa de archivos de una app de escritorio reconoce que el sistema operativo rechazó una escritura; la pantalla que muestra el fallo decide qué decir sobre él:

```ts
registry.codes.add("files.permissionDenied", {
  message: "You don't have permission to change this folder. Choose another folder, or allow access, then try again.",
  messageKey: "error.files.permissionDenied",
});

registry.names.add("NotAllowedError", { code: "files.permissionDenied" });
registry.patterns.add(/\(os error 5\)$/, { code: "files.permissionDenied" });
```

Una coincidencia con un alias toma el código que nombra, y el `message`, el `messageKey`, el `source` y el `isRetryable` de ese código. Su `type` sigue siendo el que gana la coincidencia: `"heuristic"` para el patrón, `"known"` para el nombre. Así, el `NotAllowedError` del navegador y un `Access is denied. (os error 5)` de Rust llegan a la pantalla como `code: "files.permissionDenied"`, y una rama según ese código cubre los dos.

- Un alias solo contiene `code`, y `domExceptionOnly` cuando solo debe coincidir con un `DOMException`. Un `messageKey`, `source` o `isRetryable` a su lado lanza `TypeError`, porque nunca se usaría. Una entrada con `message` es feedback común y se ignora el `code` que lleve al lado, así que una fila leída de una tabla que trae su propio código se sigue registrando como antes de que existieran los alias.
- El código se busca cuando se crea un error, no cuando se agrega el alias, así que los alias y las palabras que nombran pueden venir de registros distintos, combinados en cualquier orden.
- Un alias cuyo código no está registrado, o que nombra otro alias, no coincide con nada. La búsqueda sigue como si no estuviera: a la siguiente regla para ese error, y luego a los errores envueltos en él. Un alias nunca muestra texto sin procesar.

## Los cinco buckets

Un registro tiene cinco buckets, uno por cada forma en que se puede reconocer un fallo:

| Bucket     | Compara con                                 | Identificador de ejemplo       | Tipo de resultado |
| ---------- | ------------------------------------------- | ------------------------------ | ----------------- |
| `codes`    | La propiedad `code` del error               | `"23505"`, `"ECONNREFUSED"`    | `"known"`         |
| `names`    | La propiedad `name` del error               | `"AbortError"`                 | `"known"`         |
| `messages` | El `message` completo                       | `"Upload failed"`              | `"known"`         |
| `prefixes` | El comienzo del `message`                   | `"Quota exceeded for bucket"`  | `"known"`         |
| `patterns` | Una expresión regular aplicada al `message` | `/^request to .+ timed out$/i` | `"heuristic"`     |

Prefiere los buckets de arriba. Un código o un nombre lo elige quien escribió el código que falla, y rara vez cambia. Un mensaje es prosa, y la próxima versión de una biblioteca lo puede reescribir un martes cualquiera sin avisarle a nadie.

Todos los buckets tienen los mismos métodos para escribir y leer:

- `add(identifier, feedback)` agrega una entrada, o reemplaza la entrada con el mismo identificador.
- `addList(entries)` agrega una lista de pares `[identifier, feedback]`. Valida la lista completa antes de agregar nada, así que un error en la quinta entrada deja el bucket sin cambios.
- `delete(identifier)` elimina una entrada y devuelve `true` si había una para eliminar.
- `clear()` vacía el bucket.
- `values()` devuelve todas las entradas. Los buckets `codes`, `names` y `messages` devuelven pares `[identifier, feedback]` en el orden en que se agregaron. El bucket `prefixes` devuelve objetos con un campo `prefix` junto al feedback, primero el prefijo más largo. El bucket `patterns` devuelve objetos con un campo `pattern`, en el orden en que se agregaron, con un patrón agregado de nuevo movido al final.

Los buckets `codes`, `names` y `messages` también tienen `get(identifier)`, que devuelve el feedback de un identificador, o `undefined`.

### Cómo se comparan los identificadores

Cada bucket limpia un poco los identificadores antes de compararlos, de la misma forma cuando agregas uno y cuando se compara un error:

- **Los códigos y los nombres** se recortan quitando los espacios de alrededor y, por lo demás, se comparan exactamente, incluidas mayúsculas y puntuación. Un `code` numérico, como un estado HTTP, se compara como texto, así que `{ code: 404 }` coincide con un `"404"` registrado.
- **Los mensajes y los prefijos** se recortan, y se les quita todo `.`, `!`, `?` y espacio del final, así que `"Upload failed"`, `"Upload failed."` y `"Upload failed!! "` son el mismo identificador. La comparación distingue mayúsculas y minúsculas: `"upload failed"` no coincide.
- **Los prefijos** coinciden cuando el mensaje empieza con el prefijo. Cuando coinciden varios, gana el más largo.
- **Los patrones** se aplican al mensaje crudo, y gana el último agregado que coincide, así que un patrón que agregas después de fusionar un preset tiene precedencia sobre los del preset. Los flags `g` e `y` se quitan cuando se agrega un patrón, porque hacen que `test()` recuerde su última posición y dé respuestas distintas para el mismo texto. Usa el flag `i` para comparar sin distinguir mayúsculas y minúsculas.

Un `DOMException` se compara como cualquier otro error, por nombre, mensaje, prefijo y patrón, salvo por su `code` numérico, que se omite. Es un número heredado (`20` para `AbortError`, por ejemplo) de la época en que las Web APIs numeraban sus errores, y ese número podría coincidir con códigos que no tienen nada que ver.

Agregar un identificador que ya existe reemplaza su feedback. Para los patrones, "el mismo" significa el mismo source y los mismos flags, y el patrón agregado de nuevo cuenta como el último agregado.

### Coincidir solo con un DOMException

`domExceptionOnly: true` hace que una entrada solo coincida con un `DOMException`, la clase que lanzan los navegadores y Node.js para los fallos de las Web APIs. Cualquier otro error con el mismo nombre o mensaje pasa de largo la entrada, como si no estuviera registrada:

```ts
registry.names.add("NotAllowedError", { code: "files.permissionDenied", domExceptionOnly: true });
```

El `NotAllowedError` del navegador ahora se lee como `files.permissionDenied`, y tu propia `class NotAllowedError` no. Los nombres de `DOMException` del preset del navegador y el `TimeoutError` del preset de Node.js llevan el flag por el mismo motivo; consulta [Presets](presets.md#navegador). Funciona con feedback y con un alias, en todos los buckets salvo `codes`, que lanza `TypeError` con él, porque el código de un `DOMException` nunca se lee.

## Qué coincidencia gana

`createAppError` reúne el valor que le pasaste y cada error envuelto dentro de él, empezando por el más externo y avanzando hacia adentro. Después elige un resultado, en este orden:

1. Una coincidencia **conocida** en cualquier parte: un código, un nombre, un mensaje exacto o un prefijo, o un `AppError` que ya es `"known"`. Gana la más externa, con una excepción: cuando pasas un `registry`, una coincidencia conocida de ese registro le gana a un `AppError` conocido que esté dentro del valor, por profunda que sea la coincidencia, porque pasar un registro es pedir su redacción.
2. Si no, una coincidencia **heurística** en cualquier parte: un patrón, o un `AppError` que ya es `"heuristic"`.
3. Si no, cualquier `AppError` que se encuentre dentro del valor.
4. Si no, un error `"unknown"` con el mensaje de respaldo.

Dentro de un mismo valor envuelto, el orden es código, después nombre, después mensaje exacto, después prefijo, después patrón.

La primera regla es lo que hace funcionar a los fallos envueltos en profundidad. Un `fetch` que falla en Node.js lanza `TypeError: fetch failed`, que coincide con un patrón. Pero su `cause` trae `code: "ECONNREFUSED"`, que coincide con un código. La coincidencia conocida más profunda le gana a la heurística más superficial, así que obtienes el mensaje más específico.

Los errores envueltos se buscan en `cause`, `originalError`, `error`, `err`, `inner` e `innerError`, y en las primeras diez entradas de una lista `errors`, como en `AggregateError`. La búsqueda llega hasta tres niveles de profundidad, y una cadena de `cause` sigue hasta ocho; consulta [El AppError](app-error.md#opciones) para `maxDepth`. Los objetos ya visitados se saltan, así que un error que es su propia causa no puede mandar la búsqueda a dar vueltas en círculo.

## El registro global, o uno propio

`getErrorRegistry()` devuelve el registro global. Empieza vacío, y es el que usa `createAppError` cuando no pasas ningún `registry`. Para la mayoría de las aplicaciones, un solo registro global configurado al arrancar es todo lo que hace falta.

Crea el tuyo con `createErrorRegistry()` cuando un conjunto de mapeos no deba aplicarse en todas partes. El gestor de proyectos cobra pagos, y su proveedor de pagos tiene sus propios códigos:

```ts
import { createAppError, createErrorRegistry } from "@codenhub/error";

const billingRegistry = createErrorRegistry();
billingRegistry.codes.add("card_declined", {
  message: "Tu tarjeta fue rechazada. Prueba con otra tarjeta.",
  source: "my-app.billing",
});

const error = createAppError(caught, { registry: billingRegistry });
```

Recurre a un registro aparte cuando:

- **Dos servicios usan el mismo código para cosas distintas.** El bucket `codes` es un solo espacio de nombres, así que si tu proveedor de pagos y tu base de datos usan `"P0001"`, gana el que se agregó último, y el otro queda mal de una forma que ninguna prueba detecta. Dale a cada servicio su propio registro y clasifica sus errores contra él.
- **Los nombres de un preset son demasiado amplios para cierto código.** El bucket `names` coincide con cualquier valor que tenga ese nombre. Con el preset del navegador fusionado, la clase `TimeoutError` propia de una biblioteca se clasifica como la del navegador.
- **Clasificas datos que vienen de otro lado.** Los cuerpos de respuesta de otro servicio se deben clasificar contra los códigos de ese servicio, no contra presets de red pensados para tu propio runtime.

`createErrorRegistry(presets)` crea un registro a partir de una lista de otros, fusionados en orden:

```ts
import { createErrorRegistry } from "@codenhub/error";
import { nodeErrorRegistry } from "@codenhub/error/registries/node";

const apiRegistry = createErrorRegistry([nodeErrorRegistry, myApiRegistry]);
```

`setErrorRegistry(registry)` reemplaza por completo el registro global. Sirve sobre todo en las pruebas, para que cada prueba empiece desde un estado conocido. El registro global tiene que poder cambiarse, así que `setErrorRegistry` necesita uno al que se le pueda agregar, como uno de `createErrorRegistry`, y lanza `TypeError` con uno congelado, presets incluidos. En su lugar, envuelve el preset en un registro nuevo: `setErrorRegistry(createErrorRegistry([supabaseErrorRegistry]))`.

## Combinar y congelar

`registry.merge(other)` copia cada entrada de `other` en `registry`, reemplazando las entradas con el mismo identificador. Primero valida el origen completo, así que una entrada inválida deja el destino sin cambios. `registry.clear()` vacía todos los buckets.

`freezeRegistry(registry)` devuelve una instantánea de solo lectura, con el tipo `ReadonlyErrorRegistry`. Solo tiene los métodos de lectura, aunque vayas a buscar con reflexión: `get` y `values` en codes, names y messages, y solo `values` en prefixes y patterns. Los cambios posteriores al original no le llegan. Los presets integrados son instantáneas congeladas, y congelar es la forma de compartir un conjunto de mapeos entre paquetes o equipos sin que nadie lo cambie por accidente:

```ts
import { createErrorRegistry, freezeRegistry } from "@codenhub/error";

const registry = createErrorRegistry();
registry.codes.add("project.not_found", { message: "No encontramos ese proyecto. Puede que se haya eliminado." });

export const projectErrors = freezeRegistry(registry);
```

Un registro congelado funciona en cualquier lugar donde un registro solo se lee: como la opción `registry`, en `merge` y en la lista que le pasas a `createErrorRegistry`. No funciona en `setErrorRegistry`, que necesita uno al que se le pueda agregar.

Esos lugares de solo lectura también aceptan un objeto que escribas tú, siempre que tenga la misma forma que un `ReadonlyErrorRegistry`: `get` y `values` en `codes`, `names` y `messages`, y `values` en `prefixes` y `patterns`. Así es como respaldarías un registro con algo que no sea la memoria. Las respuestas de tu objeto merecen menos confianza que las de los buckets integrados: una búsqueda que devuelve algo distinto de `undefined`, de un alias o de un feedback con un `message` no vacío hace que `createAppError` lance `TypeError`, porque la alternativa es un `AppError` que no tiene nada que decir. Un alias que devuelve tu objeto funciona como uno integrado: toma las palabras del código que nombra de los `codes` de tu objeto, y no coincide con nada cuando ese código falta o es a su vez un alias. Una búsqueda que lanza una excepción tampoco se atrapa.

Todo lo que devuelve un bucket también está congelado. `values()` devuelve la misma lista congelada hasta que el bucket cambia, y sus entradas, objetos de feedback y expresiones regulares están todos congelados. Expande uno en un objeto nuevo cuando necesites una copia que puedas cambiar, y copia un patrón con `new RegExp(pattern.source, pattern.flags)`.

## Escribir patrones

Un patrón se aplica al mensaje de cada fallo que llega a `createAppError`, y los mensajes pueden venir de cualquier parte, incluido alguien que intenta ralentizar tu servidor. Un patrón con mucho backtracking, como `/(a+)+$/`, puede quedarse colgado varios segundos con un mensaje armado a propósito. Mantén los patrones simples:

- Ánclalos con `^` y `$`.
- Evita la repetición anidada, como un `+` dentro de un grupo que a su vez se repite.
- Usa un código, un nombre, un mensaje o un prefijo siempre que exista uno.

Anclar también evita que un patrón coincida de más. `/load failed/i` coincide con `"Config load failed"`; `/^load failed\.?$/i` coincide solo con el mensaje del propio navegador.

## Tipos

Los tipos del registro se exportan para el código que construye registros o los pasa de un lado a otro:

| Tipo                                                      | Para qué sirve                                                              |
| --------------------------------------------------------- | --------------------------------------------------------------------------- |
| `ErrorFeedback`                                           | El objeto de feedback de una entrada, como en una comprobación `satisfies`. |
| `ErrorCodeAlias`                                          | Una entrada que nombra un código en lugar de llevar palabras.               |
| `ErrorMapping`                                            | Cualquiera de los dos: lo que `add` acepta y `get` devuelve.                |
| `ErrorRegistry`                                           | Un registro que puedes cambiar, de `createErrorRegistry`.                   |
| `ReadonlyErrorRegistry`                                   | Una instantánea congelada, de `freezeRegistry`, y todos los presets.        |
| `ErrorRegistryBucket`                                     | Los buckets `codes`, `names` y `messages`.                                  |
| `ErrorPrefixRegistryBucket`, `ErrorPatternRegistryBucket` | Los buckets `prefixes` y `patterns`.                                        |
| `ErrorPrefixDefinition`, `ErrorPatternDefinition`         | Lo que devuelven de `values()` los buckets `prefixes` y `patterns`.         |

## Siguiente

Ya puedes escribir tus propios mapeos. La mayoría de las aplicaciones también quiere los que otra persona ya escribió: [Presets](presets.md) enumera cada fallo que reconocen los presets del navegador, de Node.js, de HTTP y de Supabase.
