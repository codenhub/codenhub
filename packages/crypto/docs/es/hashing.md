---
title: Hashear contraseñas
description: Crear un hash en el registro, las opciones de costo y el mínimo de OWASP, la normalización Unicode y el límite de longitud de la contraseña.
source: 717bade71c21fc37dd01fc5f64a467e05f1d878b
---

# Hashear contraseñas

Esta página cubre la mitad del ejemplo que corresponde al registro: convertir una contraseña en el string que guardas. También cubre las tres opciones de costo, porque deciden cuánto cuesta cada verificación posterior, y las dos cosas que se le hacen a una contraseña antes de hashearla: normalizarla y acotar su longitud.

## Crear un hash

```ts
import { createPasswordHasher } from "@codenhub/crypto";

const passwords = createPasswordHasher();

const hashed = await passwords.hash(password);
if (!hashed.ok) {
  return { error: "La contraseña puede tener como máximo 1024 bytes." }; // password_too_long, el único fallo
}
await db.users.insert({ email, passwordHash: hashed.value });
// hashed.value: "$argon2id$v=19$m=19456,t=2,p=1$x8n3…$Yq0E…"
```

Cada llamada toma un salt nuevo de 16 bytes de `crypto.getRandomValues`, deriva una clave de 32 bytes y devuelve ambos, junto con el costo, en un solo string PHC de unos 100 caracteres. Hashear la misma contraseña dos veces da dos strings distintos, y los dos se verifican. Guarda el string tal cual: es ASCII simple, y cada una de sus partes hace falta para verificar una contraseña más adelante. Dale a la columna espacio de sobra, como una columna `text`: un hash recortado para que quepa en una columna estrecha no se vuelve a verificar nunca.

`hash` recibe un string. Cualquier otra cosa, como un `Buffer` o un `undefined` que viene de un campo de formulario ausente, lanza un `TypeError`, porque eso es un bug en el código que llama y no algo que escribió un usuario. Para este paquete, un string vacío es una contraseña válida. El paquete hashea lo que recibe; las reglas sobre qué hace aceptable a una contraseña, como una longitud mínima o una comprobación contra contraseñas filtradas, te toca aplicarlas a ti antes de llamar a `hash`.

Las llamadas pueden solaparse. Cada llamada es independiente, y el núcleo de WebAssembly ejecuta una derivación a la vez y pone el resto en cola, así que una ráfaga de registros va más lenta, pero nunca da un resultado incorrecto.

## Opciones de costo

Tres opciones definen cuánto cuesta cada hash nuevo. Solo se aplican a los hashes que crea este hasher; verificar un hash almacenado usa el costo escrito en ese hash.

| Opción        | Unidad  | Predeterminado | Qué hace subirla                                                                        |
| ------------- | ------- | -------------- | --------------------------------------------------------------------------------------- |
| `memory`      | KiB     | `19456`        | Cada verificación llena esa cantidad de memoria, que es lo que frena adivinar con GPUs. |
| `passes`      | pasadas | `2`            | Cada verificación recorre la memoria esa cantidad de veces: más tiempo, misma memoria.  |
| `parallelism` | lanes   | `1`            | Divide la memoria en lanes. Aquí, más lanes no hacen más fuerte un hash.                |

Los valores predeterminados son la primera configuración que OWASP recomienda para Argon2id: 19 MiB, dos pasadas, una lane. Súbelos cuando tus servidores puedan permitírselo; las tarjetas gráficas del otro lado solo se vuelven más rápidas.

```ts
const passwords = createPasswordHasher({ memory: 47_104, passes: 1 }); // 46 MiB, una pasada
```

### El mínimo de OWASP

Un hasher se niega a crear hashes más débiles que lo que recomienda OWASP. Su `memory` y sus `passes` tienen que igualar o superar, ambos, al menos una de las cinco configuraciones que OWASP considera igual de fuertes:

| `memory` (KiB) | `passes` como mínimo |
| -------------- | -------------------- |
| 47104 (46 MiB) | 1                    |
| 19456 (19 MiB) | 2                    |
| 12288 (12 MiB) | 3                    |
| 9216 (9 MiB)   | 4                    |
| 7168 (7 MiB)   | 5                    |

Así, `{ memory: 12_288, passes: 3 }` se acepta, cambiando memoria por tiempo, y `{ memory: 12_288, passes: 2 }` lanza un `TypeError` que enumera las configuraciones. No hay ninguna opción para bajar de ahí, ni siquiera una con un nombre que dé miedo. Si una plataforma no puede pagar el mínimo, el problema es la plataforma, como comenta [Runtimes](runtimes.md#cloudflare-workers) sobre el plan Workers Free.

Cada opción tiene que ser un número entero a partir de 1. Además, `memory` tiene que ser de al menos 8 KiB por lane, como exige RFC 9106, y cada opción tiene que caber dentro de los [límites](limits.md) del hasher, para que el hasher siempre pueda verificar los hashes que crea. Cada uno de estos errores lanza un `TypeError` al crear el hasher, que nombra la opción.

### Lanes

Argon2id puede dividir su memoria en lanes que varios hilos llenan a la vez. Solo la implementación nativa de Node.js puede usar hilos para ellas. El núcleo de WebAssembly llena las lanes una tras otra, así que en Bun, Deno, Workers y en los navegadores un hash con cuatro lanes tarda lo mismo que uno con una sola lane y la misma memoria. Deja `parallelism` en 1, salvo que todos los runtimes que verifican tus hashes sean Node.js. Un hash almacenado con cualquier número de lanes hasta el [límite](limits.md) se sigue verificando en todas partes.

### Cambiar el costo más adelante

Subir el costo no invalida ni un solo hash almacenado. Cada hash lleva su propio costo, así que los hashes viejos se siguen verificando, y [`verify`](verifying.md#actualizar-un-hash-débil) indica que necesitan un rehash, que haces en el siguiente inicio de sesión del usuario. Sin script de migración, sin ventana de mantenimiento. Bajar el costo también es posible, hasta el mínimo, pero bajarlo por sí solo no hace que `verify` te pida degradar los hashes más fuertes que ya están almacenados. Un hash más fuerte que necesita un rehash por otro motivo, como un salt de menos de 16 bytes, se reescribe con el costo actual, más bajo.

## Normalización

Antes de hashear, y antes de verificar, cada contraseña se normaliza a Unicode NFKC. La misma contraseña visible puede llegar a tu servidor como code points distintos, según el teclado, el sistema operativo y el navegador, y los usuarios no tienen forma de saber cuáles escribieron:

- `ä` escrita como un solo code point (U+00E4) o como `a` más una diéresis combinable (U+0061 U+0308);
- la ligadura `ﬁ` (U+FB01) pegada desde un documento, cuando el usuario quería `fi`;
- los dígitos de ancho completo `１２３` de un método de entrada de Asia oriental, cuando el usuario quería `123`.

NFKC convierte cada par en una sola forma, así que el usuario inicia sesión la escriba como la escriba. Es parte del formato almacenado: un hash creado por este paquete es el de la contraseña normalizada, y eso no puede cambiar nunca. Si tu app ya normaliza las contraseñas a NFKC, no cambia nada, porque normalizar dos veces da el mismo string. Si normaliza a NFC, o no normaliza, una contraseña hecha solo de caracteres que NFKC deja como están, como el ASCII simple, da el mismo hash en ambos casos; [Runtimes](runtimes.md#versiones-de-unicode) cubre el caso raro en que no es así.

## Longitud de la contraseña

Una contraseña puede tener como máximo 1024 bytes una vez normalizada y codificada en UTF-8. Eso son 1024 caracteres ASCII, o 512 caracteres como `é`, que ocupan dos bytes cada uno. Con contraseñas más largas, `hash` devuelve un fallo `password_too_long`, con el límite en `params.maximum`. Es una contraseña larga incluso para lo que genera un gestor de contraseñas, así que es muy poco probable que una persona llegue a ese límite, mientras que un cliente que mete megabytes en un campo de contraseña queda rechazado antes de que el servidor le dedique tiempo: un string de más de ocho veces el límite se rechaza sin siquiera normalizarlo.

El límite se cuenta después de normalizar, así que dos formas de escribir una misma contraseña cuentan igual. Para permitir contraseñas más largas, sube `limits.maxPasswordBytes`, como muestra [Límites](limits.md#el-límite-de-la-contraseña).

A continuación, [Verificar contraseñas](verifying.md) verifica esos hashes en el inicio de sesión.
