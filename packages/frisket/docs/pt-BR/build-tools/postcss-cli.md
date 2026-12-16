---
title: postcss-cli
description: Rode o frisket/postcss a partir do postcss-cli com um postcss.config.mjs, e veja o que o postcss --watch acompanha.
order: 12
source: c12c424b4cef9a106fcf1fdeecc4431596d2b1a1
---

# postcss-cli

O `postcss-cli` roda o PostCSS pela linha de comando, para um projeto que tem uma folha de estilos para gerar e nenhum bundler. Ele lê o `postcss.config.mjs`, então o `frisket` entra nele como [o plugin de PostCSS](../../postcss.md) (em inglês). Testado com o `postcss-cli` 12.0.0 e o `postcss-import` 17.0.1.

[O comando](../command.md), `frisket build`, faz o mesmo trabalho sem PostCSS nenhum. Prefira o `postcss-cli` quando a folha de estilos tiver outros plugins de PostCSS para rodar.

## Configuração

Instale o `frisket` ao lado do `postcss-cli`, e o `postcss-import` para colocar inline os imports que o `frisket` não substitui:

```sh
npm install -D frisket postcss postcss-cli postcss-import
```

Liste a sua folha de estilos no `frisket.config.mjs`, na raiz do projeto. O plugin lê, em busca de classes, todo arquivo dentro da pasta onde você roda o `postcss`, então não há `content` para listar:

```js
// frisket.config.mjs
export default {
  sources: ["./src/widgets.css"],
};
```

Adicione o plugin ao `postcss.config.mjs`, antes do `postcss-import`:

```js
// postcss.config.mjs
import frisket from "frisket/postcss";
import postcssImport from "postcss-import";

import config from "./frisket.config.mjs";

export default {
  plugins: [frisket(config), postcssImport()],
};
```

Importe a folha de estilos a partir daquela que você gera:

```css
/* src/app.css */
@import "./widgets.css";
```

## Confira

Rode `npx postcss src/app.css -o dist/app.css`. O `dist/app.css` contém a regra `.widget` e nenhuma `.gadget`.

## O que saber

**A ordem importa, e nada avisa.** Com o `postcss-import` primeiro, ele coloca o `widgets.css` inteiro inline antes de o `frisket` ver o import, e a folha de estilos vai inteira sem nenhum erro.

**O `--watch` acompanha edições, não arquivos novos.** O `npx postcss src/app.css -o dist/app.css --watch` faz o build de novo quando um arquivo que nomeia uma classe muda, mas não quando você cria ou apaga um, já que o `postcss-cli` 12 só reage a mudanças. Salve um arquivo que ele já acompanha, ou reinicie-o.

## A seguir

[Solução de problemas](../troubleshooting.md) parte de uma regra que falta ou de uma que deveria ter saído.
