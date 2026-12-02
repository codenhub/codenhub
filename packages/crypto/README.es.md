<!-- source: 31339fa6026a5ef91beda9432c4a5d1aa56c9798 -->

# @codenhub/crypto

CryptoKit hashea y verifica contraseñas con Argon2id, y da los mismos bytes en Node.js, Bun, Deno, Cloudflare Workers y navegadores, así que un hash creado en un runtime se verifica en cualquier otro. Está pensado para apps que guardan hashes de contraseñas en una base de datos que lee más de un runtime, que es justo como una tabla termina con una columna llamada `password_hash_v2`:

- **Un solo algoritmo en todas partes.** Argon2id (RFC 9106) en todos los runtimes, Workers incluidos, con la implementación propia de Node.js donde existe y un pequeño núcleo de WebAssembly en todos los demás.
- **Un hash almacenado no puede costar más de lo que permites.** La memoria, las pasadas, las lanes y las longitudes del salt y del hash se comparan con límites antes de empezar cualquier trabajo, así que una fila que alguien manipuló no puede hacer que un inicio de sesión reserve gigabytes.
- **Una entrada inválida nunca lanza una excepción.** Un hash almacenado mal formado, de otro algoritmo o por encima de los límites da un resultado fallido que nombra la comprobación que falló, nunca lo que decía la entrada.
- **Te avisa cuándo actualizar un hash.** Cada verificación exitosa dice si el hash almacenado es más débil que el que el hasher crea ahora, para que lo reemplaces en ese inicio de sesión.

> **Experimental:** la API todavía puede cambiar. Su primer consumidor, [Symbolon](https://github.com/codenhub/symbolon), genera y verifica hashes de contraseñas con las opciones por defecto en Node.js y Cloudflare Workers, por ahora en sus suites de pruebas y no en producción, y no necesitó ningún cambio en la API. Ningún consumidor real ha usado opciones o límites personalizados, ni ha ejecutado el paquete en Bun, Deno o un navegador, y uno todavía puede demostrar que el nombre de la función, el nombre de una opción, un código de problema o sus `params` tienen que cambiar. El formato del hash almacenado no puede cambiar: es el string PHC que escribe la implementación de referencia, con las contraseñas normalizadas a Unicode NFKC.

## Instalación

```sh
pnpm add @codenhub/crypto
```

## Uso

```ts
import { createPasswordHasher } from "@codenhub/crypto";

const passwords = createPasswordHasher(); // 19 MiB, 2 pasadas, 1 lane: la primera configuración de OWASP

// En el registro, guarda el string que devuelve.
const hashed = await passwords.hash(password);
if (hashed.ok) {
  await db.users.insert({ email, passwordHash: hashed.value });
} else {
  // El único fallo es una contraseña de más de 1024 bytes UTF-8: hashed.error.issues[0].code === "password_too_long"
}

// En el inicio de sesión, verifica la contraseña contra el string almacenado.
const check = await passwords.verify(password, user.passwordHash);
if (!check.ok) {
  // un hash almacenado que no puede leer: check.error.issues dice por qué
} else if (!check.value.isMatch) {
  // contraseña incorrecta
} else {
  if (check.value.needsRehash) {
    const upgraded = await passwords.hash(password);
    // Solo si la fila todavía tiene el hash recién verificado, para que gane un cambio de contraseña ocurrido entretanto.
    if (upgraded.ok) await db.users.updateWhere({ id: user.id, passwordHash: user.passwordHash }, { passwordHash: upgraded.value });
  }
  // sesión iniciada
}
```

Crea el hasher una sola vez, cuando carga tu módulo, y úsalo en cada llamada. Las opciones que no puede aceptar, como un costo por debajo de las recomendaciones de OWASP, lanzan un `TypeError` ahí, al arrancar, y no en el primer inicio de sesión de alguien.

## Documentación

- [Introducción a la documentación](docs/es/index.md)
- [Hashear contraseñas](docs/es/hashing.md)
- [Verificar contraseñas](docs/es/verifying.md)
- [Límites](docs/es/limits.md)
- [Problemas](docs/es/errors.md)
- [Runtimes](docs/es/runtimes.md)
- [Referencia de la API](docs/reference/index.md)

## Requisitos

- Node.js 26 o posterior, donde usa el Argon2id nativo de `node:crypto`. Bun, Deno, Cloudflare Workers y los navegadores ejecutan el núcleo de WebAssembly incluido, que necesita WebAssembly con SIMD: Chrome 91, Firefox 89, Safari 16.4.
- En Cloudflare Workers, un bundler que resuelva la condición de exportación `workerd` y cargue las importaciones `.wasm` como módulos compilados, como hace Wrangler. [Runtimes](docs/es/runtimes.md#cloudflare-workers) lo explica, y dice por qué el límite de CPU del plan Workers Free se queda corto.
- En navegadores, una Content Security Policy que permita WebAssembly (`'wasm-unsafe-eval'` en `script-src`), cuando la página define una.
- Resolución de paquetes compatible con ESM. El paquete es solo ESM y está marcado con `sideEffects: false`.

## Notas

- **Solo hashing de contraseñas.** Pese al nombre tan ambicioso, la 0.1 hace hashing de contraseñas con Argon2id y nada más: no cifra, no hace hashing de propósito general (para eso está `crypto.subtle.digest` de Web Crypto), y no trae bcrypt, scrypt ni PBKDF2. Otras áreas se agregan cuando un proyecto las necesita.
- **Fuera del hilo principal solo en Node.js.** El Argon2id nativo de Node.js se ejecuta en su pool de hilos. En todos los demás, el núcleo de WebAssembly se ejecuta en el hilo que lo llama, cerca de una décima de segundo por hash con el costo predeterminado, así que una página del navegador que hashea debería hacerlo en un Web Worker.
- **Sin pepper ni datos asociados** en la 0.1. Agregarlos más adelante no es un cambio incompatible.

## Licencia

Licencia [Apache-2.0](LICENSE).
