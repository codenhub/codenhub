---
title: Eleventy
description: Gere uma folha de estilos reduzida para um site Eleventy com o frisket build, copie-a para o site, e refaça-a ao lado do eleventy --serve.
order: 14
source: 4d85a811f87286de6a65a621a905e4d259356db9
---

# Eleventy

O Eleventy escreve HTML e deixa as folhas de estilos com você, então o `frisket` entra nele como [o comando](../command.md): o `frisket build` lê os seus templates e escreve uma folha de estilos, e o Eleventy a copia para o site. Testado com o Eleventy 3.1.8, com templates Nunjucks em `src/`.

## Configuração

Instale o `frisket`, e o `lightningcss` para minificar o que ele escreve:

```sh
npm install -D frisket lightningcss
```

Leia os seus templates e escreva a folha de estilos fora da pasta que o Eleventy escreve, como `public/app.css`:

```js
// frisket.config.mjs
export default {
  sources: ["./assets/widgets.css"],
  content: ["src/**/*.{njk,md,html}"],
  output: "public/app.css",
};
```

Copie-a para o site:

```js
// eleventy.config.mjs
export default function (eleventyConfig) {
  eleventyConfig.addPassthroughCopy({ "public/app.css": "app.css" });
}

export const config = {
  dir: { input: "src" },
};
```

Vincule-a a partir do seu layout:

```html
<!-- src/_includes/base.njk -->
<link rel="stylesheet" href="/app.css" />
```

Depois, gere a folha de estilos antes do site:

```json
{
  "scripts": {
    "build": "frisket build && eleventy"
  }
}
```

## Confira

Rode `npm run build`. O `_site/app.css` contém a regra `.widget` e nenhuma `.gadget`.

## Confira as páginas geradas no CI

Um shortcode pode escrever HTML que nenhum template mostra. Instale uma vez os dois peers opcionais:

```sh
npm install -D htmlparser2 css-select
```

Em seguida, rode [a conferência](../command.md#conferindo-as-páginas-geradas) depois que o Eleventy escrever o site:

```sh
npm run build
npx frisket check --pages "_site/**/*.html"
```

Ela lê o mesmo `content` que o `frisket build` acima e deixa o `public/app.css` em paz. Se um seletor removido casar com uma página, ela nomeia a página e o que adicionar ao `keep`, e faz o passo de CI falhar.

## Enquanto você trabalha

Rode `npx frisket build --watch` ao lado de `npx eleventy --serve`. O Eleventy acompanha a folha de estilos que ele copia, então cada nova folha de estilos chega ao navegador sozinha. Dois terminais funcionam, ou um script só com o [`concurrently`](https://www.npmjs.com/package/concurrently), que roda os dois em qualquer sistema:

```sh
npm install -D concurrently
```

```json
{
  "scripts": {
    "dev": "concurrently \"frisket build --watch\" \"eleventy --serve\""
  }
}
```

Uma classe que você adiciona a um template ganha a regra dela assim que você salva. O Eleventy faz dois builds para esse salvamento, um pelo template e um pela folha de estilos. [Modo watch](../command.md#modo-watch) explica o que o comando acompanha.

Evite `frisket build --watch & eleventy --serve` num script: o npm roda scripts pelo `cmd.exe` no Windows, onde o `&` roda os dois um depois do outro, e o watch nunca termina.

## A seguir

[O comando](../command.md) lista cada opção e cada erro. [Solução de problemas](../troubleshooting.md) parte de uma regra que falta ou de uma que deveria ter saído.
