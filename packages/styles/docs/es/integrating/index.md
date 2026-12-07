---
title: Visión general
description: Cómo se carga la hoja de estilos en el build de un framework, y qué guía seguir.
group: Integración
order: 2
source: 094ccda653e577982ef04cc48308d2e3ab4f19f6
---

# Integración

Esta sección es un desvío del orden de lectura principal, para proyectos cuyo framework decide dónde puede ir el CSS global. El paquete no tiene JavaScript ni bindings para frameworks (consulta [Introducción](../index.md#lo-que-no-hace)), así que integrarlo se reduce a dos cosas: dónde te deja tu framework cargar una hoja de estilos global, y si el proyecto usa Tailwind CSS v4. Sigue la guía que corresponde a tu stack y después vuelve a [Construir una pantalla](../concepts.md).

## El modelo común

Todos los stacks hacen los mismos dos imports, desde el mismo tipo de lugar: un layout raíz, un archivo de entrada de la aplicación o un archivo CSS global, nunca una página o un componente más abajo en el árbol:

1. Un [punto de entrada](../setup.md#todos-los-puntos-de-entrada): el compilado `@codenhub/styles` para cualquier build, o `@codenhub/styles/tw` cuando el proyecto ya usa Tailwind CSS v4.
2. `@codenhub/styles/aesthetics` (o `/aesthetics/tw`), solo si el proyecto usa una [estética](../usage/aesthetics.md). Puede ir antes o después del punto de entrada, porque cada punto de entrada declara las [capas de cascada](../setup.md#capas-de-cascada) antes de usar una.

Importar desde un solo lugar importa por dos motivos. Algunos frameworks solo _permiten_ tus propios archivos CSS globales desde un archivo raíz designado y, si no, el build falla; el Pages Router de Next.js es uno de ellos, y el archivo CSS que contiene `/tw` es uno de los tuyos; consulta [Next.js → Solución de problemas](./nextjs.md#solución-de-problemas). Donde un framework lo permite de forma más amplia, importar desde la raíz sigue siendo la opción recomendada, porque así el orden en que se cargan las hojas de estilos no depende de qué página o componente abrió primero el lector.

## Qué guía seguir

| Stack                                                                                           | Guía                                  |
| ----------------------------------------------------------------------------------------------- | ------------------------------------- |
| Un proyecto con Tailwind CSS v4 en cualquier bundler                                            | [Tailwind CSS v4](./tailwind.md)      |
| Next.js / React                                                                                 | [Next.js](./nextjs.md)                |
| Vue                                                                                             | [Vue](./vue.md)                       |
| Svelte / SvelteKit                                                                              | [Svelte](./svelte.md)                 |
| Astro                                                                                           | [Astro](./astro.md)                   |
| Vite, sin Tailwind, incluyendo solo las clases que usan tus páginas                             | [Vite](./vite.md)                     |
| HTML simple, Rails, Laravel, Django o cualquier aplicación sin paso de build de CSS con Node.js | [Sin bundler](./without-a-bundler.md) |

Un proyecto sin framework, un build simple con Vite, webpack o Parcel, importa la hoja de estilos compilada desde la entrada CSS global que el proyecto ya tiene, como muestra [Configuración inicial → Importar la hoja de estilos](../setup.md#importar-la-hoja-de-estilos). Vite y webpack resuelven el nombre del paquete tal cual; Parcel y PostCSS con `postcss-import` necesitan el cambio de abajo. La hoja de estilos compilada contiene todas las clases. Para incluir solo las que usan tus páginas sin adoptar Tailwind, añade el [plugin de Vite](./vite.md) del paquete a un build de Vite, que recorta la hoja de estilos que ya importas; con otro bundler, escribe una hoja de estilos reducida con el [comando `build`](./without-a-bundler.md#generar-solo-las-clases-que-usas) del paquete e impórtala en su lugar.

### Bundlers que necesitan un empujón

Ambas herramientas encuentran la hoja de estilos en cuanto se les dice cómo; ninguna necesita otro punto de entrada.

**Parcel.** Activa su soporte del mapa `exports` de un paquete en tu `package.json`:

```json
{
  "@parcel/resolver-default": {
    "packageExports": true
  }
}
```

Luego importa el paquete con el prefijo `npm:` de Parcel, que le indica que el nombre es un paquete y no un archivo junto a la hoja de estilos:

```css
@import "npm:@codenhub/styles";
```

**PostCSS con `postcss-import`.** El plugin no lee el mapa `exports` de un paquete, así que el nombre del paquete por sí solo no se resuelve. Importa en su lugar el archivo compilado por su ruta en disco, relativa a tu propia hoja de estilos, el mismo archivo que nombraría un `<link>`:

```css
@import "../node_modules/@codenhub/styles/dist/index.css";
```

Los demás puntos de entrada compilados funcionan igual, como `@codenhub/styles/dist/aesthetics/neobrutalism.css`.

### Ejecutores de tests

Un test de componente que importa un archivo que importa `@codenhub/styles` carga también la hoja de estilos. Vitest no necesita nada: resuelve el mapa de `exports` del paquete al archivo `.css` y, por defecto, no procesa CSS en los tests. Jest no procesa CSS en absoluto, y la línea habitual de `moduleNameMapper` para archivos `.css` no alcanza este import, porque `@codenhub/styles` y `@codenhub/styles/aesthetics/pixel` no tienen extensión; Jest lee entonces la hoja de estilos como JavaScript y falla con `SyntaxError: Invalid or unexpected token`. Mapea los especificadores del paquete al mismo módulo vacío:

```js
// jest.config.js
module.exports = {
  moduleNameMapper: {
    "^@codenhub/styles(/.*)?$": "<rootDir>/styleMock.js",
    "\\.css$": "<rootDir>/styleMock.js",
  },
};
```

```js
// styleMock.js
module.exports = {};
```

### Webviews de escritorio

El reset le da a la página una barra de desplazamiento fina con los colores de la marca, al poner `scrollbar-width` y `scrollbar-color` en cada elemento. Con cualquiera de las dos propiedades, Chromium dibuja la barra propia de la plataforma. Edge y Chrome en Windows 11 dibujan la barra fina moderna, pero WebView2, que usan hosts como Tauri en Windows, mantiene la barra clásica de Windows con botones de flecha, así que la versión de escritorio de una app se ve distinta de la versión web.

Para dibujar la misma barra ahí, restablece las dos propiedades en tu propia hoja de estilos, sin capa o en una capa posterior a las del paquete. Chromium y Safari la dibujan entonces con las partes `::-webkit-scrollbar` que el reset también define, y Firefox, que no tiene esas partes, mantiene la barra fina:

```css
@supports selector(::-webkit-scrollbar) {
  * {
    scrollbar-width: auto;
    scrollbar-color: auto;
  }
}
```

La regla se aplica dondequiera que se cargue la hoja de estilos, así que una versión web que la comparta también dibuja la misma barra en Chrome y Edge. Ponla en una hoja de estilos que solo cargue la versión de escritorio para mantener la de la web.

## Comprobar que funciona

Después del import, renderiza un elemento con estilo y confirma que ha tomado los tokens del paquete y no los valores por defecto del navegador:

```html
<button class="btn primary">Save changes</button>
```

Un botón redondeado relleno con el color principal (casi negro en una página clara, casi blanco en una oscura) significa que la hoja de estilos se ha cargado. Un texto sin estilo, con los valores por defecto del navegador, casi siempre significa que el especificador del import no se ha resuelto: consulta en la [tabla de puntos de entrada](../setup.md#todos-los-puntos-de-entrada) el especificador exacto que debes importar, y confirma que tus herramientas de build resuelven imports de CSS de paquetes; consulta [Configuración inicial → Requisitos](../setup.md#requisitos). Sin herramienta de build, enlaza el archivo por su ruta; consulta [Sin bundler](./without-a-bundler.md). [Configuración inicial → Cuando nada tiene estilo](../setup.md#cuando-nada-tiene-estilo) enumera las otras causas habituales.

## Siguiente paso

Cuando el botón se renderice, vuelve al camino principal: [Construir una pantalla](../concepts.md) añade la primera tarjeta y el primer formulario a la página de ajustes.
