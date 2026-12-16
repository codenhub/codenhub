---
title: Next.js
description: Recorta la hoja de estilos global que importa un layout de Next.js con frisket/postcss, con Turbopack o con webpack.
order: 6
source: a1012215199d032622ac1f332b9d8d446ab70c49
---

# Next.js

Next.js ejecuta PostCSS sobre cada hoja de estilos, con Turbopack o con webpack, así que `frisket` se une a él como [el plugin de PostCSS](../postcss.md). Next.js solo acepta un plugin de PostCSS por su nombre, así que el plugin carga por sí mismo tu `frisket.config.mjs`. Probado con Next.js 16.5.2, con `next build` sobre Turbopack y con `next build --webpack`, en la plantilla App Router de `create-next-app` sin Tailwind CSS.

## Configuración

Instala `frisket`. Next.js trae su propio `postcss`, así que no hace falta nada más:

```sh
npm install -D frisket
```

Enumera la hoja de estilos global en `frisket.config.mjs`, en la raíz del proyecto. Pon las reglas `.widget` y `.gadget` del ejemplo en `app/globals.css`.

```js
// frisket.config.mjs
export default {
  sources: ["./app/globals.css"],
};
```

Crea `postcss.config.mjs`, que la plantilla sin Tailwind CSS no tiene, y nombra el plugin con opciones vacías:

```js
// postcss.config.mjs
export default {
  plugins: { "frisket/postcss": {} },
};
```

Conserva el import de la plantilla en el layout raíz. Next.js pasa `globals.css` a PostCSS, donde `frisket` lo recorta en el sitio.

```tsx
// app/layout.tsx
import "./globals.css";
```

Usa la clase en una página:

```tsx
// app/page.tsx
export default function Home() {
  return <p className="widget">Hello</p>;
}
```

## Comprobarlo

Ejecuta `npm run build`. La hoja de estilos de `.next/static/chunks/` contiene la regla `.widget` y ningún `.gadget`. `next build --webpack` da lo mismo, con la hoja de estilos en `.next/static/css/`.

`npm run dev` también recorta, con Turbopack o con `--webpack`, y una clase que añades a una página recibe su regla un momento después, incluso desde un archivo que ninguna página importa.

## Lo que conviene saber

**Enumera solo las hojas de estilos que quieres recortar.** El CSS module de un componente se queda entero salvo que también lo enumeres, como `"./app/**/*.module.css"`; un módulo de la lista conserva las clases que leen los archivos que lo importan, como explica [CSS modules](../configuration.md#css-modules).

**Una hoja de estilos Sass se enumera por su propia ruta.** Con `sass` instalado y el layout importando `app/globals.scss`, enumera `"./app/globals.scss"`, y [el plugin de PostCSS](../postcss.md#una-hoja-de-estilos-sass-less-o-stylus) recorta el CSS que Next.js compila a partir de ella, siempre que Next.js nombre el archivo Sass como el que procesa PostCSS. Probado con Next.js 16.5.2 y `sass` 1.109.0, en la misma plantilla, con `next build` sobre Turbopack y con `--webpack`, y con `next dev` sobre Turbopack, donde una clase añadida a una página recuperó su regla sin reiniciar.

**Mantén `.next` en `.gitignore`.** El plugin lee cada archivo del proyecto que `.gitignore` no excluye. El `.gitignore` de la plantilla ya enumera `/.next/`; déjalo ahí. Dejar una línea en paz es el paso más fácil de esta página.

## Siguiente

[Solución de problemas](../troubleshooting.md) parte de una regla que falta o de una que debería haberse ido.
