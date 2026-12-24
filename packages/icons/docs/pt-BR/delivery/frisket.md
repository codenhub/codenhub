---
title: frisket
description: O preset de ícones para o frisket, que escreve só os ícones que os seus arquivos usam, a partir do Vite, do PostCSS ou de um comando.
order: 3
source: 01fd8491dea9d5d36d65a079cfdc2a01bcf55b16
---

# frisket

Sem Tailwind CSS, os ícones que o seu markup usa chegam a um build pelo [`frisket`](https://docs.codenhub.dev/frisket/), um pacote separado que lê os arquivos do seu projeto, encontra as classes que eles nomeiam e pede a cada pacote que ele lista, chamado de _preset_, as regras de que essas classes precisam. `@codenhub/icons/frisket` é o preset deste pacote: dadas as classes de ícone encontradas, ele escreve as regras base `.ic` e uma regra de máscara para cada ícone, então uma página com três ícones recebe cerca de 10 KB de CSS em vez de uma família inteira. Das classes de tamanho, movimento e hover das regras base, como `ic-lg`, `ic-anim-spin` e `ic-on-hover`, ela escreve só as que os seus arquivos nomeiam, então escreva cada uma inteira, como escreve uma classe de ícone, em vez de montá-la por partes em um script. O preset fornece os cinco keyframes de movimento. Por padrão, o `frisket` remove os que não são usados. Por exemplo, `ic-lg` sozinha não mantém nenhum e `ic-anim-spin` mantém a animação de rotação.

O `frisket` roda de três formas, todas a partir da mesma configuração:

| Se o seu projeto…                                                 | Rota                                                            |
| ----------------------------------------------------------------- | --------------------------------------------------------------- |
| Compila com Vite (ou um framework baseado em Vite)                | [`frisket/vite`](https://docs.codenhub.dev/frisket/vite/)       |
| Roda um pipeline PostCSS, mas não o Vite (Next.js, outros)        | [`frisket/postcss`](https://docs.codenhub.dev/frisket/postcss/) |
| Não roda nenhum desses, mas pode rodar um comando antes do deploy | [`frisket build`](https://docs.codenhub.dev/frisket/command/)   |

Esta página cobre o que é particular aos ícones: as opções do preset e onde o CSS dele chega. Como cada rota lê arquivos, as atualizações ao vivo e os erros dela ficam na documentação do próprio `frisket`, com links acima.

## Configuração

Instale o `frisket` ao lado deste pacote. Ele é uma ferramenta de build, então pertence a `devDependencies`:

```sh
pnpm add -D frisket
```

Depois liste o preset num arquivo de configuração, com as famílias contra as quais ele resolve:

```js
// frisket.config.mjs
import lucide from "@codenhub/icons/data/lucide";
import icons from "@codenhub/icons/frisket";

export default {
  presets: [icons({ defaultPrefix: "lucide", families: [lucide] })],
};
```

Cada rota recebe essa configuração. Com Vite:

```js
// vite.config.mjs
import frisket from "frisket/vite";
import { defineConfig } from "vite";

import config from "./frisket.config.mjs";

export default defineConfig({ plugins: [frisket(config)] });
```

Com PostCSS, antes de `postcss-import` quando você o usa:

```js
// postcss.config.mjs
import frisket from "frisket/postcss";

import config from "./frisket.config.mjs";

export default { plugins: [frisket(config)] };
```

Ou com o comando, que lê os arquivos do projeto, e também os que você nomeia, e escreve uma folha de estilos:

```sh
npx frisket build --content "templates/**/*.html" --output static/app.css
```

[Configuração](https://docs.codenhub.dev/frisket/configuration/) cobre o arquivo de configuração, a opção `content` dele, para arquivos fora do projeto, e `scan: false`, que lê só os arquivos que `content` nomeia.

## Opções

| Opção           | Finalidade                                                                                                                            |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `families`      | Famílias para resolver, como o export padrão de `@codenhub/icons/data/lucide`. Nada é incluído por padrão, nem as famílias de marcas. |
| `defaultPrefix` | Família contra a qual um nome sem qualificação, como `ic-heart`, é resolvido. Não há padrão.                                          |
| `prefix`        | Prefixo de classe. Padrão é `ic`.                                                                                                     |
| `strokeWidth`   | Padrão para famílias baseadas em traço cujas classes não carregam modificador.                                                        |
| `injectBase`    | Se as regras base `.ic` são escritas. Padrão é `true`.                                                                                |
| `attribution`   | `auto` ou `off`. Veja [Licenciamento](../licensing.md).                                                                               |

Uma família é um valor JavaScript, então um conjunto adotado com [`adoptIconifySet`](../javascript-api.md#conjuntos-de-ícones-de-terceiros) vai em `families` como uma família empacotada.

## Onde o CSS chega

O preset escreve suas regras como uma folha de estilos própria, entregue ao lado do import de `@codenhub/icons` e não no lugar dele. Esse import continua significando uma coisa só em todo lugar: as regras base.

- **O Vite** serve as regras como o módulo `virtual:icons.css` e o vincula a partir de toda página HTML que serve ou compila. Um build sem página HTML própria, como um framework que escreve o próprio HTML, importa o módulo a partir do seu entrypoint JavaScript: `import "virtual:icons.css";`. [Frameworks](../frameworks/index.md) mostra onde em cada um.
- **O PostCSS** acrescenta as regras ao final de cada folha de estilos que tenha `@import "@codenhub/icons";`. Importe-o de uma folha de estilos global, e as regras chegam uma vez só.
- **O comando** escreve as regras no seu arquivo de saída, depois de qualquer preset listado antes deste. Vincule esse arquivo; ele já contém as regras base, então nada mais é importado.

```css
/* With Vite or PostCSS */
@import "@codenhub/icons";
```

Esse import traz as regras base, e o preset também as escreve, a menos que `injectBase` seja `false`. Com Vite ou PostCSS, `injectBase: false` as entrega uma vez só, exceto no Next.js com Turbopack, que descarta esse import: lá mantenha o padrão, como mostra [Next.js](../frameworks/nextjs.md). Mantenha o padrão com o comando, cuja saída é a única folha de estilos que você vincula.

## Encontrando classes

O `frisket` reivindica toda palavra com formato de classe de ícone, como `ic-heart`, `md:ic-lg` ou `ic-lucide-heart/1.5`, nos arquivos que lê: o projeto inteiro, em todas as rotas, e também os arquivos que você nomeia. [Finding classes](https://docs.codenhub.dev/frisket/finding-classes/) diz quais arquivos são esses.

Escreva cada classe de ícone por extenso: uma classe montada em tempo de execução, como `` `ic-${name}` ``, não está em arquivo nenhum, então o ícone dela não recebe regra. Quando o nome vem de dados, liste por extenso cada classe que ele pode assumir num arquivo que o `frisket` lê, ou use [um módulo por ícone](vite.md#um-módulo-por-ícone) com o Vite.

Uma classe que não resolve para nenhum ícone, como um `ic-lucide-hart` com erro de digitação, não recebe regra e não interrompe nada: do contrário, uma palavra que só parece uma classe, como um texto `ic-` num comentário, interromperia um build.

## Veja também

- [Métodos de entrega](index.md) — como os métodos se comparam.
- [SVG inline](vite.md) — o próximo método de entrega, para ícones como elementos `<svg>` sem folha de estilos.
- [`frisket`](https://docs.codenhub.dev/frisket/) — as rotas, a configuração delas e os erros delas.
