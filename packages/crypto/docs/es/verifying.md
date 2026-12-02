---
title: Verificar contraseñas
description: Verificar una contraseña en el inicio de sesión, qué significa cada respuesta, ocultar qué correos tienen cuenta y reemplazar un hash débil cuando needsRehash lo indica.
source: 94bfc608097af5eda0636bcd6bbffb23ca77cc23
---

# Verificar contraseñas

Esta página cubre la mitad del ejemplo que corresponde al inicio de sesión: verificar lo que escribió un usuario contra el string que guardaste en el registro, evitar que esa verificación revele quién tiene cuenta y aprovechar ese mismo inicio de sesión para actualizar un hash que quedó por detrás de tu configuración actual.

## Comprobar una contraseña

```ts
const user = await db.users.findByEmail(email);
const check = await passwords.verify(password, user.passwordHash);

if (!check.ok) {
  log.error("unreadable password hash", { issues: check.error.issues });
  return { error: "No se pudo iniciar sesión." };
}
if (!check.value.isMatch) {
  return { error: "Correo o contraseña incorrectos." };
}
// sesión iniciada
```

`verify` lee el costo y el salt del string almacenado, deriva con ellos una clave a partir de la contraseña y la compara con la clave almacenada en tiempo constante, así que lo que tarda la comparación no revela qué parte de la clave coincidió. No usa las opciones de costo del propio hasher para verificar: un hash creado con cualquier costo dentro de los [límites](limits.md) se verifica, sin importar qué hasher lo creó ni en qué runtime.

Hay tres respuestas:

| Resultado                                                     | Significado                                                                                   |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `{ ok: true, value: { isMatch: true, needsRehash } }`         | La contraseña es correcta. `needsRehash` se explica más abajo.                                |
| `{ ok: true, value: { isMatch: false, needsRehash: false } }` | La contraseña es incorrecta.                                                                  |
| `{ ok: false, error: { issues } }`                            | El string almacenado no es un hash que este hasher verifique. No se probó ninguna contraseña. |

Una contraseña incorrecta es una respuesta normal, no un fallo, porque es lo que cabe esperar de una errata. Un fallo tiene que ver con el string almacenado: está mal formado, viene de otro algoritmo como bcrypt, o su costo supera tus límites. Eso suele indicar un bug, una migración que dejó filas viejas atrás o una fila que alguien manipuló, y por eso el ejemplo lo registra en el log. Los problemas nunca contienen la contraseña, el salt ni la clave, así que registrarlos es seguro. [Problemas](errors.md) enumera cada código.

A una contraseña más larga que el [límite de la contraseña](limits.md#el-límite-de-la-contraseña) se le responde `isMatch: false` sin derivar nada, porque ningún hash que cree este hasher puede coincidir con ella. El string almacenado se lee primero, así que un hash ilegible se reporta incluso cuando la contraseña también es demasiado larga.

Igual que `hash`, `verify` lanza un `TypeError` cuando la contraseña no es un string. El hash almacenado puede ser cualquier cosa: un `null` o un `undefined` de una columna vacía da un fallo `malformed_hash`, no una excepción.

## Cuando no hay hash que comprobar

El ejemplo anterior supone que el correo pertenece a un usuario con contraseña. Cuando no es así, porque nadie se registró con ese correo o porque el usuario inicia sesión de otra forma y no tiene hash, devolver de inmediato responde en mucho menos de un milisegundo, mientras que una verificación real tarda decenas de milisegundos. Cualquiera puede medir esa diferencia y saber qué correos tienen cuenta. En su lugar, verifica la contraseña contra un señuelo, un hash creado una vez al arrancar con el costo del propio hasher, para que un inicio de sesión con un correo desconocido tarde lo mismo que uno con una cuenta cuyo hash tiene ese costo:

```ts
// Una vez, cuando carga el módulo: el hash de una contraseña aleatoria que nadie conoce.
const decoy = await passwords.hash(crypto.randomUUID());
if (!decoy.ok) throw new Error("The decoy password is longer than limits.maxPasswordBytes.");

const user = await db.users.findByEmail(email);
const check = await passwords.verify(password, user?.passwordHash ?? decoy.value);
if (!check.ok) {
  log.error("unreadable password hash", { issues: check.error.issues });
  await passwords.verify(password, decoy.value); // tarda lo mismo que tardaría un hash legible
}
if (!user?.passwordHash || !check.ok || !check.value.isMatch) {
  return { error: "Correo o contraseña incorrectos." };
}
// sesión iniciada
```

El señuelo nunca coincide con una contraseña que alguien escriba, y la comprobación de `user?.passwordHash` garantiza que no pueda iniciar la sesión de nadie aunque coincidiera. Da la misma respuesta para un correo desconocido y para una contraseña incorrecta, como arriba, o la respuesta delatará lo que el señuelo está ahí para ocultar.

Dos detalles mantienen parejo el tiempo. Un hash almacenado que el hasher no puede leer se rechaza antes de hacer ningún trabajo, así que el ejemplo verifica el señuelo también en ese caso; si no, una respuesta rápida marcaría ese correo como uno con cuenta. Y el señuelo tiene que existir: un UUID aleatorio ocupa 36 bytes, muy por debajo del límite de contraseña predeterminado, pero un hasher con `maxPasswordBytes` por debajo de eso no puede crear su hash, así que el ejemplo se detiene al arrancar en lugar de funcionar sin señuelo.

El señuelo empareja el tiempo solo para los hashes con el costo actual del hasher. Una cuenta cuyo hash todavía tiene un costo anterior tarda lo que tarda ese costo hasta que se le hace el rehash, así que el tiempo todavía puede delatar esas cuentas, y una respuesta pareja no impide que alguien pruebe muchos correos. Limita también los intentos de inicio de sesión por dirección y por cliente.

## Actualizar un hash débil

`needsRehash` es `true` cuando la contraseña coincidió y el hash almacenado es más débil que el que este hasher crea ahora. El único momento en que tienes la contraseña en texto plano es durante un inicio de sesión, así que es la única oportunidad de reemplazar el hash. Si lo dejas pasar, el hash débil espera al siguiente inicio de sesión, que para algunas cuentas llega el año que viene.

```ts
if (check.value.needsRehash) {
  const upgraded = await passwords.hash(password);
  if (upgraded.ok) {
    // Solo si la fila todavía tiene el hash recién verificado: un cambio de contraseña ocurrido entretanto tiene que ganar.
    await db.users.updateWhere({ id: user.id, passwordHash: user.passwordHash }, { passwordHash: upgraded.value });
  }
}
```

Condiciona la actualización al hash que verificaste, como arriba, o en SQL `UPDATE users SET password_hash = $new WHERE id = $id AND password_hash = $checked`. Si el usuario restablece su contraseña mientras este inicio de sesión está hasheando, una actualización sin condición escribiría un hash de la contraseña vieja encima del de la nueva, y la contraseña vieja volvería a funcionar.

El hash almacenado se compara parámetro por parámetro. Necesita un rehash cuando cualquiera de estos está por debajo del valor actual del hasher:

- su memoria, por debajo de la `memory` del hasher;
- sus pasadas, por debajo de las `passes` del hasher;
- su salt, de menos de 16 bytes;
- su clave, de menos de 32 bytes.

Un hash se conserva cuando todos ellos alcanzan al menos el valor actual. Un hash con más memoria y menos pasadas que los del hasher, como 46 MiB y una pasada frente a los 19 MiB y dos pasadas predeterminados, se vuelve a hashear aunque OWASP considere ambos igual de fuertes: comparar cada parámetro por separado mantiene la regla fácil de predecir, y el precio de esa simplicidad es un hash extra en un inicio de sesión. Las lanes no se comparan, porque un número distinto de lanes no hace un hash ni más fuerte ni más débil.

`needsRehash` siempre es `false` cuando la contraseña no coincide, así que una contraseña incorrecta nunca provoca una escritura.

El rehash es una llamada normal a `hash`, así que solo puede fallar con `password_too_long`, y eso no puede ocurrir con una contraseña que acaba de coincidir con el mismo límite. Si falla la actualización en tu base de datos, no se pierde nada: el hash viejo se sigue verificando y el siguiente inicio de sesión lo vuelve a intentar.

A continuación, [Límites](limits.md) cubre los topes que `verify` aplica a un hash almacenado antes de hacer cualquier trabajo.
