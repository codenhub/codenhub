---
title: Parcel
description: Adicione o frisket/postcss a um projeto Parcel pelo nome no .postcssrc.json, e veja os dois avisos que o Parcel imprime sobre ele.
order: 10
source: 58266a59e954c1b074d3ee1d9160448e1ab08021
---

# Parcel

O Parcel roda o PostCSS quando o projeto tem uma configuração de PostCSS, então o `frisket` entra nele como [o plugin de PostCSS](../../postcss.md) (em inglês). O Parcel prefere uma configuração em JSON, que nomeia o plugin, e o plugin então carrega o seu `frisket.config.mjs` por conta própria. Testado com o Parcel 2.16.4, no template `vanilla` do `create-parcel`, gerando uma página HTML.

## Configuração

Instale o `frisket` e o `postcss`, que o Parcel não traz para a sua configuração:

```sh
npm install -D frisket postcss
```

Liste a sua folha de estilos no `frisket.config.mjs`, na raiz do projeto:

```js
// frisket.config.mjs
export default {
  sources: ["./src/widgets.css"],
};
```

Nomeie o plugin no `.postcssrc.json`, com opções vazias:

```json
{
  "plugins": {
    "frisket/postcss": {}
  }
}
```

Vincule a folha de estilos listada diretamente a partir da página. Um `import "./widgets.css"` em `src/index.js` também funciona, se a página carregar esse script no lugar.

```html
<!-- src/index.html -->
<link rel="stylesheet" href="./widgets.css" />
<p class="widget">Hello</p>
```

## Confira

Rode `npx parcel build src/index.html`. A folha de estilos em `dist/` contém a regra `.widget` e nenhuma `.gadget`.

O `npx parcel serve src/index.html` também reduz, e uma classe que você adiciona ganha a regra dela um instante depois, venha ela de um arquivo que você edita ou de um que você cria.

## O que saber

**O Parcel avisa sobre o plugin em todo build.** As duas linhas falam de como o Parcel faz cache de um plugin escrito como módulo ES, e a folha de estilos sai correta de qualquer jeito:

```text
@parcel/package-manager: ES module dependencies are experimental.
@parcel/package-manager: …node_modules/frisket/dist/postcss.js contains non-statically analyzable dependencies in its module graph. This causes Parcel to invalidate the cache on startup.
```

**Um `postcss.config.mjs` também funciona,** como `plugins: [frisket(config)]`, mas aí o Parcel avisa que uma configuração em JavaScript perde o cache, e sugere o `.postcssrc.json`.

**Importe a folha de estilos de um pacote a partir de uma folha de estilos sua.** O Parcel só roda a configuração de PostCSS do projeto nos arquivos do próprio projeto, nunca num que esteja dentro de `node_modules`. Com `"./node_modules/bootstrap/dist/css/bootstrap.css"` listado, um `import "bootstrap/dist/css/bootstrap.css"` em `src/index.js`, ou um `<link>` para o arquivo, faz ele ir inteiro. Em vez disso, importe-o a partir de uma folha de estilos em `src`, e o plugin troca esse `@import` pelas regras reduzidas:

```css
/* src/app.css */
@import "bootstrap/dist/css/bootstrap.css";
```

Depois, vincule ou importe `src/app.css`. O prefixo `npm:` do próprio Parcel, como em `@import "npm:bootstrap/dist/css/bootstrap.css"`, é substituído do mesmo jeito.

**Mantenha `dist` e `.parcel-cache` no `.gitignore`.** O plugin lê todo arquivo do projeto que o `.gitignore` não exclui, e o Parcel guarda em `dist` os arquivos de builds anteriores.

## A seguir

[Solução de problemas](../troubleshooting.md) parte de uma regra que falta ou de uma que deveria ter saído.
