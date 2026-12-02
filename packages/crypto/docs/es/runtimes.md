---
title: Runtimes
description: Qué implementación recibe cada runtime, la primera llamada, la configuración de Cloudflare Workers y sus límites de CPU, los navegadores, el event loop, la memoria y las versiones de Unicode.
source: 0739178787e4e280c263f256f96fc9f43f18b663
---

# Runtimes

Esta página cubre qué se ejecuta de verdad cuando llamas a `hash` o `verify` en cada runtime, y qué te pide cada uno. La versión corta: la importación es la misma en todas partes, los bytes son los mismos en todas partes, y las diferencias están en la configuración, en la velocidad y en qué hilo hace el trabajo.

## Qué se ejecuta dónde

El paquete tiene tres builds, y tu runtime o tu bundler elige uno mediante las condiciones de exportación de `package.json`. Nunca los importas por ruta.

| Condición | Quién la elige                                    | Qué ejecuta                                                                                                      |
| --------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `workerd` | Los bundlers de Cloudflare Workers, como Wrangler | El núcleo de WebAssembly, importado como un módulo `argon2.wasm` aparte.                                         |
| `node`    | Node.js, Bun, Deno                                | El Argon2id nativo de `node:crypto` cuando el runtime tiene uno que funciona, y si no, el núcleo de WebAssembly. |
| default   | Los navegadores y sus bundlers, y todo lo demás   | El núcleo de WebAssembly, compilado a partir de bytes que lleva el propio JavaScript.                            |

El núcleo de WebAssembly pesa unos 26 KB, está escrito para este paquete sin dependencias y está probado contra los vectores de RFC 9106, los de la implementación de referencia y la salida de Node.js para entradas aleatorias. Todos los builds dan los mismos bytes para la misma contraseña, el mismo salt y el mismo costo, así que no importa dónde se creó un hash, con una excepción rara para runtimes de edades muy distintas, que se cubre en [Versiones de Unicode](#versiones-de-unicode).

La implementación se carga en la primera llamada a `hash` o `verify`, no cuando se importa el módulo ni cuando se crea el hasher, así que esa primera llamada es un poco más lenta que las demás: compila el núcleo de WebAssembly o, en el build `node` cuando `node:crypto` tiene un `argon2`, ejecuta en su lugar la comprobación de respuesta conocida que se describe más abajo. En Bun y Deno, que no tienen ninguno, el build `node` compila el núcleo de WebAssembly sin esa comprobación. Las llamadas siguientes reutilizan lo que dejó preparado.

### Node.js

Node.js 26 trae Argon2id en `node:crypto`, y el paquete lo usa. Se ejecuta en el pool de hilos de Node.js, así que un inicio de sesión no bloquea otras solicitudes mientras se calcula su hash. En el primer uso, el paquete compara la implementación de Node.js con una respuesta conocida, un hash diminuto que tarda mucho menos de un milisegundo, y recurre al núcleo de WebAssembly si la respuesta es incorrecta, algo que no hace ninguna versión publicada de Node.js. Una función llamada `argon2` es solo una promesa; una respuesta conocida es una forma barata de detectar una falsa, aunque no prueba que todas las demás respuestas sean correctas.

### Bun y Deno

Bun y Deno responden a la condición `node`, así que reciben el mismo build que Node.js, pero ninguno tiene `argon2` en `node:crypto` al momento de escribir esto: Bun 1.3 y Deno 2.9 no lo tienen. El paquete lo detecta y usa el núcleo de WebAssembly. Si alguno agrega un Argon2id nativo, el paquete empieza a usarlo en cuanto pasa la comprobación de respuesta conocida, sin ningún cambio de tu lado.

### Cloudflare Workers

Workers no compila WebAssembly a partir de bytes en tiempo de ejecución; solo ejecuta módulos subidos junto con el Worker. Por eso, el build `workerd` importa `argon2.wasm` como un módulo, y tu bundler tiene que subirlo como tal. Wrangler hace ambas cosas por defecto: resuelve la condición `workerd`, y sus reglas predeterminadas suben cualquier archivo `.wasm` importado como un módulo compilado. Un Worker no necesita más configuración que importar el paquete:

```ts
import { createPasswordHasher } from "@codenhub/crypto";

const passwords = createPasswordHasher();

export default {
  async fetch(request: Request): Promise<Response> {
    const { password } = await request.json<{ password: string }>();
    const hashed = await passwords.hash(password);
    return Response.json({ ok: hashed.ok });
  },
};
```

Un bundler que ignora la condición `workerd` elige el build default en su lugar, y la primera llamada a `hash` o `verify` rechaza con un `CompileError` de Workers. Si lo ves, configura el bundler para que resuelva la condición `workerd` y conserve las importaciones `.wasm` como módulos.

> **Tiempo de CPU.** En un Worker desplegado, un hash tarda entre 50 y 75 ms de tiempo de CPU en la mediana y entre 75 y 155 ms en el percentil 95, según la configuración, y la solicitud más lenta observada tardó 211 ms, con el costo predeterminado y con cada uno de los demás costos que recomienda OWASP, ya que todos hacen más o menos el mismo trabajo. El plan Workers Free permite 10 ms de tiempo de CPU por solicitud, así que se espera que el hashing de contraseñas no quepa en él, y el paquete no va a bajar de ahí. Usa un plan de pago, cuyo límite predeterminado de 30 segundos por solicitud deja margen de sobra. Una solicitud que supera el límite de CPU de su plan falla con el error 1102 de Cloudflare, no con un resultado de este paquete.

La memoria también cuenta. Un isolate de Worker tiene 128 MB, WebAssembly incluido. La memoria del núcleo crece hasta dar cabida al hash más grande que haya calculado y nunca se reduce, y la comparten todas las solicitudes que atiende el isolate. Con el `maxMemory` predeterminado de 64 MiB, eso es como mucho algo más de 64 MiB para el núcleo, llegue el hash almacenado que llegue. Subir `maxMemory` por encima de eso es posible, pero deja menos espacio para el resto de tu Worker, y un límite cercano a 128 MB permite que un solo hash almacenado deje al isolate sin memoria.

### Navegadores

El build default compila el núcleo de WebAssembly a partir de los bytes que lleva, así que funciona con cualquier bundler, o sin ninguno, sin archivos que copiar ni servir. Necesita WebAssembly con SIMD, que tienen Chrome 91, Firefox 89 y Safari 16.4 y posteriores.

Una página con una Content Security Policy tiene que permitir la compilación de WebAssembly con `'wasm-unsafe-eval'` en `script-src`. Sin eso, `hash` y `verify` rechazan con el `CompileError` del navegador. Una página conserva la política con la que se cargó, así que corregir la política surte efecto cuando la página se vuelve a cargar. El paquete no recuerda el fallo: la siguiente llamada en una página servida con la política corregida compila el núcleo.

Hashear en el navegador es poco común, porque el servidor tiene que hashear de todos modos lo que almacena; hashear primero en el cliente no reemplaza eso. Encaja en apps que se ejecutan por completo en el navegador, como una app sin conexión que protege datos locales con una contraseña.

## El event loop

Fuera de Node.js, el núcleo de WebAssembly se ejecuta en el hilo que lo llama. Con el costo predeterminado, un hash ocupa ese hilo durante cerca de una décima de segundo, durante la cual no se ejecuta nada más en él:

- En un servidor con Bun o Deno, eso es una décima de segundo en la que las demás solicitudes del mismo proceso esperan. Ejecuta más procesos, o ten en cuenta el costo al dimensionarlos.
- En un Worker, cada solicitud ya tiene su propio tiempo de CPU, así que esto es solo el costo de CPU de arriba.
- En una página del navegador, es un congelamiento visible, lo bastante largo como para que alguien haga clic en el botón por segunda vez. Llama al hasher desde un Web Worker en lugar de hacerlo desde la página.

Las llamadas nunca se solapan dentro del núcleo: las llamadas concurrentes se ejecutan una tras otra, cada una hasta terminar.

## Lo que el paquete no puede borrar

El núcleo de WebAssembly pone a cero la contraseña, cada bloque de su memoria de trabajo y la pila que usó antes de que termine cada llamada, y el paquete pone a cero sus propias copias de los bytes de la contraseña y de la clave derivada. No puede hacer lo mismo con los strings de JavaScript: la contraseña que pasas es un string, los strings no se pueden sobrescribir y el motor los libera cuando le parece. Lo mismo vale para el cuerpo de la solicitud del que vino. Esto se aplica a todas las bibliotecas de JavaScript que manejan contraseñas, y es la razón por la que el borrado del paquete es de mejor esfuerzo, no una garantía. Si la exposición de memoria está en tu modelo de amenazas, mantén pequeño y de vida corta el proceso que maneja contraseñas.

## Versiones de Unicode

Las contraseñas se normalizan a NFKC con el `String.prototype.normalize` del runtime, que sigue la versión de Unicode con la que se compiló el runtime. Un runtime deja como están los caracteres asignados en una versión de Unicode más nueva que la que conoce, y un runtime más nuevo puede normalizarlos. En la práctica, esto afecta a caracteres agregados a Unicode hace poco que además tienen una equivalencia de compatibilidad, casi nunca presentes en contraseñas, y solo cuando dos runtimes de edades muy distintas verifican el mismo hash. Si un usuario reporta que una contraseña funciona en uno de tus runtimes y no en otro, esta es una causa a descartar, justo después de comprobar que ambos runtimes leen la misma base de datos.

Aquí termina el orden de lectura. La [referencia de la API](../reference/index.md) enumera cada exportación con su firma, y [Problemas](errors.md) es la página que conviene tener abierta mientras escribes el manejo de errores.
