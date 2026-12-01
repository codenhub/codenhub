---
title: Introducción
description: Qué hace CryptoKit, por qué importa tener un solo formato de hash de contraseñas entre runtimes, un primer hash y su verificación, y el orden de lectura.
source: 68719d4cd1bb98f040c24a191813773760ea44af
---

# Hashea contraseñas una vez y verifícalas en cualquier lugar

`@codenhub/crypto` (CryptoKit) guarda las contraseñas como se deben guardar: como hashes Argon2id, el algoritmo que OWASP recomienda en primer lugar. Crea un hash cuando un usuario define una contraseña, verifica una contraseña contra ese hash cuando inicia sesión y te avisa cuándo conviene reemplazar un hash viejo por uno más fuerte.

La razón de ser del paquete está en las palabras "en cualquier lugar". Node.js trae Argon2id integrado. Cloudflare Workers, los navegadores, Bun y Deno no, y Web Crypto solo ofrece PBKDF2, así que una app que se ejecuta en más de uno de ellos suele terminar con dos tipos de hash en una misma tabla, y con una base de datos que solo puede migrar en una dirección. Nadie planea esa migración; simplemente pasa. CryptoKit le da a cada runtime el mismo Argon2id: el de Node.js donde existe y un pequeño núcleo de WebAssembly en todos los demás, probado para dar los mismos bytes. Un hash creado por un Worker se verifica en un servidor Node.js y al revés, y nadie tiene que restablecer su contraseña porque el código cambió de lugar, salvo por un caso raro de Unicode entre runtimes de edades muy distintas que describe [Runtimes](runtimes.md#versiones-de-unicode).

## Un hash de contraseña en un párrafo

Un hash de contraseña es una función lenta, con salt y de un solo sentido aplicada a la contraseña. **De un solo sentido** significa que el string almacenado no revela la contraseña. **Con salt** significa que cada hash mezcla 16 bytes aleatorios, así que dos usuarios con la misma contraseña obtienen strings distintos y un atacante no puede buscar contraseñas en una tabla precalculada. **Lenta** es justamente la idea, y es uno de los pocos rincones del software donde "demasiado rápido" es un reporte de bug: comprobar un intento cuesta unos 19 MiB de memoria y unas cuantas decenas de milisegundos, que tú pagas una vez por inicio de sesión y que un atacante que robó tu base de datos paga una vez por intento y por usuario. El costo de Argon2id viene sobre todo de la memoria, y eso es lo que encarece adivinar con tarjetas gráficas.

El string almacenado lleva todo lo necesario para verificar una contraseña más adelante, en el formato de string PHC que también escribe la implementación de referencia. Node.js devuelve solo la clave, así que también en Node.js el paquete escribe el string por su cuenta:

```text
$argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>
```

`m` es la memoria en KiB, `t` el número de pasadas sobre ella y `p` el número de lanes. Como el costo va dentro del string, un hash creado con una configuración anterior se sigue verificando después de que la subes.

## Instalación

```sh
pnpm add @codenhub/crypto
```

El paquete es solo ESM y no tiene dependencias en runtime. Todo se importa por nombre desde `@codenhub/crypto`; la única otra exportación es `@codenhub/crypto/package.json`, para las herramientas que leen la versión. La implementación adecuada para tu runtime se elige mediante condiciones de exportación, así que la importación es la misma en todas partes; [Runtimes](runtimes.md) explica cómo.

## Inicio rápido

El ejemplo que recorre estas páginas es el registro y el inicio de sesión de una app pequeña con una tabla `users`:

```ts
import { createPasswordHasher } from "@codenhub/crypto";

const passwords = createPasswordHasher();

// Registro: guarda el string.
const hashed = await passwords.hash("correct horse battery staple");
if (hashed.ok) {
  await db.users.insert({ email, passwordHash: hashed.value });
}

// Inicio de sesión: verifica una contraseña contra él.
const check = await passwords.verify("correct horse battery staple", user.passwordHash);
if (check.ok && check.value.isMatch) {
  // sesión iniciada
}
```

`createPasswordHasher` se llama una sola vez, cuando carga tu módulo. En ese momento revisa sus opciones y lanza un `TypeError` si hay un error en ellas, así que una errata en la configuración falla al arrancar y no en el inicio de sesión de alguien. Crear un hasher no hace ningún otro trabajo: la implementación se carga en la primera llamada a `hash` o `verify`. El hasher que devuelve está congelado y lo comparten todas las llamadas.

## Leer el resultado

Ambos métodos devuelven un resultado en lugar de lanzar una excepción ante cualquier cosa que dependa de la entrada: una contraseña que escribió un usuario o un string que salió de tu base de datos. Un resultado es uno de dos objetos planos congelados, así que ramificas según `ok`:

```ts
const check = await passwords.verify(password, user.passwordHash);

if (check.ok) {
  check.value; // { isMatch: boolean, needsRehash: boolean }
} else {
  check.error.issues; // p. ej. [{ code: "malformed_hash", message: "…", params: { check: "salt" } }]
}
```

Una contraseña incorrecta no es un fallo: es `{ ok: true, value: { isMatch: false, needsRehash: false } }`. La gente se equivoca de contraseña todo el día; eso es una tecla mal puesta, no un incidente. Un fallo significa que el string almacenado es uno que el hasher no puede o no quiere verificar. Ningún problema contiene jamás la contraseña, el salt ni el hash, así que registrar un resultado fallido en los logs es seguro. La forma es la misma que la de los resultados de `@codenhub/validation` y de `@codenhub/jwt`, así que el código que maneja uno maneja los demás. [Problemas](errors.md) enumera cada fallo y los tipos para tu propio código.

## Orden de lectura

1. [Hashear contraseñas](hashing.md): crear un hash en el registro, qué hacen las opciones de costo y cómo se normalizan y acotan las contraseñas.
2. [Verificar contraseñas](verifying.md): verificar una contraseña en el inicio de sesión, ocultar qué correos tienen cuenta y reemplazar un hash débil cuando `needsRehash` lo indica.
3. [Límites](limits.md): los topes que impiden que un hash almacenado manipulado te cueste gigabytes, y cómo subirlos junto con tu costo.
4. [Problemas](errors.md): cada código de fallo, sus `params`, los tipos exportados y los `TypeError` ante errores en tu propio código.
5. [Runtimes](runtimes.md): qué se ejecuta dónde, la configuración de Cloudflare Workers y sus límites de CPU, los navegadores, el event loop y lo que el paquete no puede borrar de la memoria.

La [referencia de la API](../reference/index.md) enumera cada exportación con su firma.

Empieza por [Hashear contraseñas](hashing.md).
