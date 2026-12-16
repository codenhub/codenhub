---
title: Bulma
description: A lista de keep para o Bulma 1, as classes is-active e is-clipped que os scripts de um projeto adicionam para abrir o menu de uma navbar, um modal ou um dropdown, e quando nenhuma lista é necessária.
order: 2
source: 9f85d9a2fa2a35c4670e583818e9e04881d4a30e
---

# Bulma

O Bulma não vem com JavaScript. A documentação dele dá, em vez disso, scripts curtos para copiar: um alterna `.is-active` no burger da navbar e no menu dele, um adiciona `.is-active` a um modal, e um dropdown que você abre com clique recebe `.is-active` do mesmo jeito. Se um Bulma reduzido mantém essas regras depende de uma coisa só: se o `frisket` lê o script que adiciona a classe. Testado com o Bulma 1.0.4, no Chromium, numa página com um burger de navbar, um modal e um dropdown, controlados pelos scripts da documentação do Bulma.

## Quando o `content` lista o seu script

Aí você não precisa de lista. O script escreve `classList.toggle("is-active")`, a string `"is-active"` mostra a classe, e `.navbar-menu.is-active`, `.modal.is-active` e `.dropdown.is-active .dropdown-menu` ficam:

```js
// frisket.config.mjs
export default {
  sources: ["./node_modules/bulma/css/bulma.css"],
  content: ["templates/**/*.html", "src/**/*.js"],
  output: "static/app.css",
};
```

Esse é o caso comum, já que os scripts são seus: a documentação do Bulma os entrega para você colar no seu próprio arquivo. Pelo menos uma vez na vida, copiar e colar é o caminho documentado.

## Quando não lista

Um script que o `frisket` não lê não mostra nada: um servido de um CDN, uma extensão do Bulma dentro de `node_modules`, ou um arquivo fora do `content`. Nomeie no `keep` o que ele adiciona:

```js
// frisket.config.mjs
export default {
  sources: ["./node_modules/bulma/css/bulma.css"],
  content: ["templates/**/*.html"],
  output: "static/app.css",
  keep: [".is-{active,clipped}"],
};
```

| Entrada       | Adicionada por                                                                                                           | Sem ela                                                                                                                                               |
| ------------- | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.is-active`  | O script do burger da navbar, no burger e no menu dele; o script do modal; um dropdown aberto com clique                 | Numa tela mais estreita que 1024 px, o burger nunca vira um X e o menu dele nunca aparece; um modal nunca abre; um dropdown nunca mostra o menu dele. |
| `.is-clipped` | O seu script de modal, no `<html>`, como a documentação do Bulma sugere para impedir a página de rolar atrás de um modal | A página atrás de um modal aberto mantém a barra de rolagem e rola.                                                                                   |

Com a lista, e também com o script no `content` no lugar dela, o burger, o modal e o dropdown mostraram cada um os estilos computados do `bulma.css` sem redução; sem nenhum dos dois, cada um ficou fechado. O `bulma.css` tem 763.923 bytes; a cópia reduzida para essa página, sem minificar, teve 153.457 bytes sem a lista e 154.766 bytes com ela.

Outras classes de estado, como `.is-loading` num botão que espera uma requisição, também são adicionadas por scripts seus. Elas seguem a mesma regra: com o script que adiciona uma delas listado no `content`, a classe não precisa de nada; com esse script servido de outro lugar, a classe vai para o `keep`.

## As custom properties dele

A maior parte de um Bulma reduzido são custom properties. O Bulma 1 declara centenas de tokens `--bulma-*` em `:root`, e o `:root` sempre fica, então eles vão para a saída quer uma regra mantida os leia, quer não. Adicione [`dropUnreferenced`](../configuration.md#dropunreferenced) para descartar os que nada lê:

```js
// frisket.config.mjs
export default {
  sources: ["./node_modules/bulma/css/bulma.css"],
  content: ["templates/**/*.html", "src/**/*.js"],
  output: "static/app.css",
  dropUnreferenced: true,
};
```

Na página da navbar, do modal e do dropdown, com o script dela no `content`, a saída do comando foi de 155.979 bytes para 24.501 bytes com `--no-minify`, e de 142.883 bytes para 21.022 bytes minificada. Um token que uma regra mantida lê fica, assim como cada token que ele, por sua vez, lê. Um token que só um script fora da vista do build lê ou define, como um servido de um CDN, sai: nomeie-o no `keep`, como `"--bulma-primary-h"`.

## Um alternador de tema

O Bulma 1 segue sozinho a configuração clara ou escura do sistema, por meio de `prefers-color-scheme`, o que não exige manter nada. Um alternador que força um tema define `data-theme="dark"` ou a classe `theme-dark` no `<html>`. Quando esse alternador é um script que o `frisket` não lê, mantenha o que ele define, como `"[data-theme]"` ou `".theme-dark"` e `".theme-light"`.

## O Sass do Bulma

O Bulma 1 também vem com o Sass dele, para você definir as variáveis dele com `@use … with`. Liste a sua própria folha de estilos e reduza-a com o plugin de [Vite](../vite.md#uma-folha-de-estilos-sass-less-ou-stylus) ou de [PostCSS](../../postcss.md#a-sass-less-or-stylus-stylesheet) (em inglês):

```js
// frisket.config.mjs
export default {
  sources: ["./src/styles.scss"],
  content: ["templates/**/*.html", "src/**/*.js"],
};
```

```scss
// src/styles.scss
@use "bulma/sass" with (
  $primary: #8a4d76
);
```

O plugin reduz o CSS que o seu build compila a partir do `styles.scss`, incluindo o do Bulma, e tudo o que está acima vale para ele: o script no `content`, o `keep` e o `dropUnreferenced`. O comando `frisket` não compila Sass, então, com ele, liste em vez disso o arquivo `.css` que o seu build escreve.

## A seguir

A página do [Bootstrap](bootstrap.md) tem a lista para um framework cujos próprios scripts adicionam os nomes. [Configuração](../configuration.md#keep) descreve cada forma que uma entrada de `keep` pode ter.
