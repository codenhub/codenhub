---
title: Problemas
description: El resultado fallido, cada código de problema con su mensaje y sus params, los tipos exportados y qué errores lanzan un TypeError en su lugar.
source: 70e6aca0bbd724984b29e72a92c89f41357bdd52
---

# Problemas

Esta página enumera cada forma en que una llamada puede fallar, para que decidas qué hacer con cada una; tenla abierta mientras escribes las ramas `else`. Los fallos causados por la entrada, una contraseña o un hash almacenado, vuelven como un resultado fallido. Los errores en tu propio código, como una opción inválida, lanzan un `TypeError`.

## El resultado fallido

```ts
{
  ok: false,
  error: {
    issues: [{ code: "hash_over_limit", message: "The stored hash's memory is above the limit of 65536.", params: { check: "memory", maximum: 65536 } }],
  },
}
```

`issues` nunca está vacío, así que `issues[0]` siempre es un problema, y su tipo lo dice. Hoy contiene exactamente uno: las comprobaciones se ejecutan en orden y se detienen en la primera que falla. Cada problema tiene:

- `code`: un string estable para ramificar. Se puede agregar un código nuevo en una versión minor, así que dale una rama default a cualquier `switch` sobre él.
- `message`: una frase en inglés para los logs. Su redacción puede cambiar en cualquier versión; nunca la analices.
- `params`: los detalles del código, listados más abajo. Cada valor de `params` viene del vocabulario o de los límites del propio paquete, nunca de la entrada.

El resultado, el `error` y cada problema están congelados. Ningún problema contiene jamás la contraseña, el salt ni la clave, así que es seguro registrar un resultado fallido en los logs o enviarlo a un rastreador de errores.

## Códigos

### `password_too_long`

Viene de `hash`. La contraseña supera los `limits.maxPasswordBytes` bytes UTF-8 después de normalizarla.

- `params`: `{ maximum }`, el límite.
- Cómo manejarlo: dile al usuario que la contraseña es demasiado larga. `verify` nunca lo devuelve; ante una contraseña así responde `isMatch: false`.

### `malformed_hash`

Viene de `verify`. El valor almacenado no es un string PHC de Argon2id bien formado. `params.check` nombra la primera comprobación que falló:

| `check`      | Qué estaba mal                                                                                                                                                                                    |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`       | No es un string, como un `null` de una columna vacía.                                                                                                                                             |
| `length`     | Tiene más de 256 caracteres.                                                                                                                                                                      |
| `format`     | No tiene los cinco campos separados por `$`, como un string vacío, un hash recortado o uno con un campo de más.                                                                                   |
| `algorithm`  | El campo del algoritmo no es un nombre de algoritmo PHC, que tiene de 1 a 32 letras minúsculas, dígitos y guiones. `Argon2id!` es un ejemplo.                                                     |
| `version`    | El string termina después del algoritmo, o el campo de versión no es `v=` seguido de un número sin ceros a la izquierda, como `version=19`.                                                       |
| `parameters` | El costo no es exactamente `m=<n>,t=<n>,p=<n>`, en ese orden, con números enteros y sin ceros a la izquierda, o un número está fuera del rango de RFC 9106, como `t=0` o menos de 8 KiB por lane. |
| `salt`       | El salt no está en base64 canónico sin padding, o tiene menos de 8 bytes.                                                                                                                         |
| `hash`       | La clave no está en base64 canónico sin padding, o está vacía.                                                                                                                                    |

Canónico significa base64 estándar (`+` y `/`, no los `-` y `_` de la variante segura para URL), sin padding `=`, sin espacios en blanco y sin bits sueltos en el último carácter. La implementación de referencia, y este paquete en todos los runtimes, escriben exactamente eso.

- `params`: `{ check }`.
- Cómo manejarlo: la fila está corrupta o la escribió otra cosa. Registra el problema en el log, que no contiene nada de la entrada, y lleva al usuario a restablecer su contraseña.

### `unsupported_hash`

Viene de `verify`. El valor almacenado es un string PHC bien formado, pero no uno que este paquete verifique. `params.check` dice por qué:

| `check`     | Qué es                                                                                                         |
| ----------- | -------------------------------------------------------------------------------------------------------------- |
| `algorithm` | Otro algoritmo, como bcrypt (`$2b$`), scrypt, PBKDF2, Argon2i o Argon2d.                                       |
| `version`   | Una versión de Argon2id distinta de 19, como `v=16`, o un hash sin campo de versión, que significa versión 16. |
| `hash`      | Una clave Argon2id de menos de 16 bytes.                                                                       |

- `params`: `{ check }`.
- Cómo manejarlo: son hashes de otro sistema. Si estás migrando, verifícalos con la biblioteca que los escribió y luego hashea la contraseña con este paquete en ese mismo inicio de sesión.

### `hash_over_limit`

Viene de `verify`. El hash almacenado está bien formado, pero uno de sus parámetros supera un [límite](limits.md), así que verificarlo podría costar más de lo que permites.

| `check`       | Límite                  |
| ------------- | ----------------------- |
| `memory`      | `limits.maxMemory`      |
| `passes`      | `limits.maxPasses`      |
| `parallelism` | `limits.maxParallelism` |
| `salt`        | 64 bytes, fijo          |
| `hash`        | 64 bytes, fijo          |

- `params`: `{ check, maximum }`.
- Cómo manejarlo: si lo escribió otro de tus hashers con un costo más alto, sube los límites de este hasher para que coincidan. Si no, trátalo como `malformed_hash`: alguien manipuló la fila.

## Tipos para tu propio código

Cada tipo que usa el paquete se exporta por nombre, para anotar el código que escribes alrededor del hasher:

| Tipo                    | Qué es                                                                              |
| ----------------------- | ----------------------------------------------------------------------------------- |
| `PasswordHasher`        | Lo que devuelve `createPasswordHasher`: `hash` y `verify`.                          |
| `PasswordHasherOptions` | Sus opciones: `memory`, `passes`, `parallelism` y `limits`.                         |
| `PasswordLimits`        | El objeto `limits`: `maxMemory`, `maxPasses`, `maxParallelism`, `maxPasswordBytes`. |
| `PasswordCheck`         | Lo que contiene un `verify` exitoso: `{ isMatch, needsRehash }`.                    |
| `CryptoResult<T>`       | `CryptoOk<T>` o `CryptoErr`, como devuelven `hash` y `verify`.                      |
| `CryptoOk<T>`           | `{ ok: true, value: T }`.                                                           |
| `CryptoErr`             | `{ ok: false, error: CryptoFailure }`.                                              |
| `CryptoFailure`         | `{ issues }`, una lista con al menos un `CryptoIssue`.                              |
| `CryptoIssue`           | Un problema: `code`, `message` y `params` cuando el código tiene detalles.          |
| `CryptoIssueCode`       | La unión de los cuatro códigos anteriores.                                          |

Por ejemplo, una función que elige el estado HTTP con el que tu API responde a un inicio de sesión fallido:

```ts
import type { CryptoIssueCode } from "@codenhub/crypto";

function statusFor(code: CryptoIssueCode): number {
  switch (code) {
    case "password_too_long":
      return 400;
    case "malformed_hash":
    case "unsupported_hash":
    case "hash_over_limit":
      return 500;
    default:
      return 500; // un código agregado en una versión minor posterior
  }
}
```

Todo excepto `createPasswordHasher` es un tipo, así que `import type` deja la importación fuera de tu bundle.

## Qué lanza una excepción

Un `TypeError` significa que el código que llama está mal, así que se lanza lo antes posible.

`createPasswordHasher` lanza cuando:

- una opción es desconocida, como `memoryKib`, o `options` u `options.limits` no es un objeto;
- una opción o un límite no es un número entero a partir de 1, o supera el máximo de RFC 9106;
- `memory` y `passes` no cumplen ninguna de las configuraciones de OWASP ([Hashear contraseñas](hashing.md#el-mínimo-de-owasp));
- `memory` está por debajo de 8 KiB por lane;
- `memory`, `passes` o `parallelism` supera su límite.

`hash` y `verify` lanzan cuando la contraseña no es un string.

Nada lanza por lo que diga un hash almacenado. Hay dos fallos más que vienen de la plataforma y no de una entrada, y rechazan la llamada con el `Error` de la plataforma o del núcleo en lugar de devolver un resultado:

- La plataforma rechaza WebAssembly, como una página del navegador cuya Content Security Policy lo prohíbe. La siguiente llamada lo vuelve a intentar. [Runtimes](runtimes.md#navegadores) dice qué permitir.
- El runtime no puede darle al hash la memoria que necesita, como un isolate de Worker cerca de sus 128 MB o un costo de 2 GiB o más en el núcleo de WebAssembly ([Límites](limits.md#subir-los-límites)).

A continuación, [Runtimes](runtimes.md) cubre qué se ejecuta dónde.
