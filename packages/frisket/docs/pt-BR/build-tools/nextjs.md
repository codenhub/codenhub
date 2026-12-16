---
title: Next.js
description: Reduza a folha de estilos global que um layout do Next.js importa com o frisket/postcss, com Turbopack ou webpack.
order: 6
source: a1012215199d032622ac1f332b9d8d446ab70c49
---

# Next.js

O Next.js roda o PostCSS em cada folha de estilos, com Turbopack ou com webpack, então o `frisket` entra nele como [o plugin de PostCSS](../postcss.md). O Next.js só recebe um plugin de PostCSS pelo nome, então o plugin carrega o seu `frisket.config.mjs` por conta própria. Testado com o Next.js 16.5.2, com `next build` no Turbopack e `next build --webpack`, no template do App Router do `create-next-app` sem Tailwind CSS.

## Configuração

Instale o `frisket`. O Next.js traz o próprio `postcss`, então não precisa de mais nada:

```sh
npm install -D frisket
```

Liste a folha de estilos global no `frisket.config.mjs`, na raiz do projeto. Coloque as regras `.widget` e `.gadget` do exemplo em `app/globals.css`.

```js
// frisket.config.mjs
export default {
  sources: ["./app/globals.css"],
};
```

Crie o `postcss.config.mjs`, que o template sem Tailwind CSS não tem, e nomeie o plugin com opções vazias:

```js
// postcss.config.mjs
export default {
  plugins: { "frisket/postcss": {} },
};
```

Mantenha o import do template no layout raiz. O Next.js passa o `globals.css` para o PostCSS, onde o `frisket` o reduz no lugar.

```tsx
// app/layout.tsx
import "./globals.css";
```

Use a classe numa página:

```tsx
// app/page.tsx
export default function Home() {
  return <p className="widget">Hello</p>;
}
```

## Confira

Rode `npm run build`. A folha de estilos em `.next/static/chunks/` contém a regra `.widget` e nenhuma `.gadget`. O `next build --webpack` dá o mesmo resultado, com a folha de estilos em `.next/static/css/`.

O `npm run dev` também reduz, com Turbopack ou `--webpack`, e uma classe que você adiciona a uma página ganha a regra dela um instante depois, mesmo quando vem de um arquivo que nenhuma página importa.

## O que saber

**Liste só as folhas de estilos que você quer reduzir.** O CSS module de um componente fica inteiro a menos que você o liste também, como `"./app/**/*.module.css"`; um module listado mantém as classes que os arquivos que o importam leem, como explica [CSS modules](../configuration.md#css-modules).

**Uma folha de estilos Sass é listada pelo próprio caminho.** Com o `sass` instalado e o layout importando `app/globals.scss`, liste `"./app/globals.scss"`, e [o plugin de PostCSS](../postcss.md#uma-folha-de-estilos-sass-less-ou-stylus) reduz o CSS que o Next.js compila a partir dela, desde que o Next.js nomeie o arquivo Sass como o que o PostCSS processa. Testado com o Next.js 16.5.2 e o `sass` 1.109.0, no mesmo template, com `next build` no Turbopack e com `--webpack`, e com `next dev` no Turbopack, em que uma classe adicionada a uma página ganhou a regra dela de volta sem reiniciar.

**Mantenha o `.next` ignorado.** O plugin lê todo arquivo do projeto que o `.gitignore` não exclui. O `.gitignore` do template já lista `/.next/`; mantenha-o lá. Não mexer numa linha é o passo mais fácil desta página.

## A seguir

[Solução de problemas](../troubleshooting.md) parte de uma regra que falta ou de uma que deveria ter saído.
