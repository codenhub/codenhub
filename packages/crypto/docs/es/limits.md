---
title: Límites
description: Los topes que se comprueban antes de cualquier trabajo, sus valores predeterminados, los topes fijos del salt y de la clave, y cómo subirlos junto con el costo.
source: 8c4c1d9daa5d108b78cd50141f2d22c54b5afdf1
---

# Límites

Esta página cubre los topes que un hasher comprueba antes de hacer cualquier trabajo. Importan porque el costo de una verificación está escrito en el hash almacenado, y un hash almacenado viene de tu base de datos, que no es tan confiable como parece. Cualquiera que pueda escribir una fila, por un bug de inyección, una herramienta de administración comprometida o un backup restaurado desde quién sabe dónde, podría poner `m=4194304` y hacer que el siguiente inicio de sesión de ese usuario reserve 4 GiB. Los límites rechazan un hash así antes de reservar nada.

## Los valores predeterminados

| Límite             | Predeterminado | Acota                                                  |
| ------------------ | -------------- | ------------------------------------------------------ |
| `maxMemory`        | `65536`        | el `m` de un hash almacenado, en KiB: 64 MiB           |
| `maxPasses`        | `10`           | el `t` de un hash almacenado                           |
| `maxParallelism`   | `16`           | el `p` de un hash almacenado                           |
| `maxPasswordBytes` | `1024`         | una contraseña, en bytes UTF-8 después de normalizarla |

El valor predeterminado de memoria deja margen por encima de todas las configuraciones de OWASP, la mayor de las cuales es de 46 MiB, y queda muy por debajo de los 128 MB por isolate de Cloudflare Workers. Un hash almacenado que supera un límite da un fallo `hash_over_limit` que nombra el parámetro y el límite, como `params: { check: "memory", maximum: 65536 }`.

Hay dos topes más que son fijos, porque ninguna opción necesita moverlos:

- El salt tiene que tener de 8 a 64 bytes. El 8 lo fija RFC 9106; 64 está muy por encima de los 16 que escribe este paquete. Un salt más corto es `malformed_hash`, y uno más largo, `hash_over_limit`.
- La clave tiene que tener de 16 a 64 bytes. Una clave de menos de 16 bytes se rechaza como `unsupported_hash`, porque es demasiado corta para ser segura; una de más de 64, como `hash_over_limit`.

Y un hash almacenado de más de 256 caracteres se rechaza como `malformed_hash` antes de siquiera analizarlo, porque ningún hash dentro de los topes anteriores es tan largo.

## Subir los límites

Pasa `limits` solo con los topes que quieras cambiar; los demás conservan su valor predeterminado:

```ts
const passwords = createPasswordHasher({
  memory: 131_072, // 128 MiB por hash
  limits: { maxMemory: 131_072 },
});
```

El costo propio de un hasher tiene que caber dentro de sus límites, o no podría verificar los hashes que crea. `createPasswordHasher({ memory: 131_072 })` por sí solo lanza un `TypeError` que dice que `memory` supera `limits.maxMemory`. Eso evita que los límites y el costo se desincronicen: subir el costo implica subir el límite en el mismo lugar, en el mismo commit.

Bajar un límite también está permitido, hasta el costo propio del hasher. Los hashes almacenados por encima del nuevo límite pasan entonces a fallar con `hash_over_limit`, así que baja un límite solo después de volver a hashear cada hash almacenado que lo supere.

Cada hasher que verifica tus hashes necesita límites al menos tan altos como el costo de cada hasher que los escribe. Si un servidor Node.js escribe hashes de 128 MiB y un Worker los verifica, el Worker los rechaza salvo que también se suba su `maxMemory`, y en Workers no se puede subir tanto, como explica [Runtimes](runtimes.md#cloudflare-workers). Dale las mismas opciones a cada hasher de una app y esto se resuelve solo; un módulo compartido que exporta una única llamada a `createPasswordHasher(...)` es la forma fácil de hacerlo.

Fuera de Node.js, el núcleo de WebAssembly necesita menos de 2 GiB de memoria (`2_097_152` KiB) por hash, diga lo que diga el límite: ante un costo así, `hash` y `verify` rechazan con un `Error` en lugar de devolver un resultado.

## El límite de la contraseña

`maxPasswordBytes` acota la contraseña, contada en bytes UTF-8 después de la normalización NFKC. Por encima de él, `hash` devuelve `password_too_long` y `verify` responde `isMatch: false`, ambos sin derivar nada.

```ts
const passwords = createPasswordHasher({ limits: { maxPasswordBytes: 4096 } });
```

Súbelo si tus usuarios gestionan sus contraseñas con algo que las genera muy largas. Bajarlo por debajo de la longitud de una contraseña que alguien ya definió deja a esa persona fuera, porque `verify` responde entonces `isMatch: false` para su contraseña correcta.

A continuación, [Problemas](errors.md) enumera cada fallo que producen estas comprobaciones.
