---
title: Bootstrap
description: A lista de keep para o Bootstrap 5, as classes e os atributos que os scripts dele adicionam em tempo de execução, para que um dropdown, modal, collapse, tooltip, offcanvas ou carousel reduzido continue funcionando.
order: 1
source: 560675b81632802128546cc19a2cdc9c997d911f
---

# Bootstrap

Os scripts do Bootstrap adicionam uma classe ou um atributo para cada estado pelo qual um componente passa: `.show` num dropdown aberto, `.modal-backdrop` na camada que escurece a página, `.collapsing` enquanto um painel desliza. Nenhum template os escreve, então um Bootstrap reduzido perde as regras deles a menos que o `keep` os nomeie. Testado com o Bootstrap 5.3.9 e o `bootstrap.bundle.min.js` dele, no Chromium, numa página com um dropdown, um dropdown numa navbar, um modal, um collapse, um tooltip, um popover, um offcanvas, um toast e um carousel.

## A lista

```js
// frisket.config.mjs
export default {
  sources: ["./node_modules/bootstrap/dist/css/bootstrap.css"],
  content: ["templates/**/*.html"],
  output: "static/app.css",
  keep: [
    // Estados pelos quais todo componente passa.
    ".show",
    ".showing",
    ".hiding",
    ".fade",
    ".active",
    ".collapsing",
    ".collapsed",
    // Camadas e modificadores que os scripts criam.
    ".modal-{backdrop,static}",
    ".offcanvas-backdrop",
    ".carousel-item-{next,prev,start,end}",
    ".pointer-event",
    // Tooltips e popovers, montados a partir de um template dentro do script.
    ".tooltip",
    ".tooltip-{arrow,inner}",
    ".bs-tooltip-auto",
    ".popover",
    ".popover-{arrow,header,body}",
    ".bs-popover-auto",
    // O cabeçalho de um popover é um <h3>, que uma página sem nenhum próprio perde.
    "h3",
    // Atributos definidos em dropdowns, tooltips e popovers quando eles abrem.
    "[data-bs-popper]",
    "[data-popper-placement]",
  ],
};
```

Com um plugin, o `sources` nomeia o arquivo que o seu código importa, e só ele. O Bootstrap entrega a folha de estilos dele tanto como `bootstrap.css` quanto como o minificado `bootstrap.min.css`. Liste o `bootstrap.css` e importe o `bootstrap.min.css`, e o plugin deixa esse import em paz, então o arquivo minificado vai inteiro; o [plugin de Vite](../vite.md#quando-nenhum-import-chega-a-uma-folha-de-estilos-listada) também avisa que nenhum import chegou ao `bootstrap.css`. Importe o arquivo que você lista, como `import "bootstrap/dist/css/bootstrap.css"`, e deixe o seu bundler minificá-lo.

A lista é a mesma em todas as rotas: o comando, como aqui, o [plugin de Vite](../vite.md) e o [plugin de PostCSS](../../postcss.md) (em inglês). Uma entrada só mantém uma regra quando a página já usa todo o resto de que a regra precisa, então `.show` mantém `.dropdown-menu.show` numa página com um dropdown, e nada do carousel numa página sem um.

## O que cada entrada mantém funcionando

Os nomes vêm do próprio código-fonte do Bootstrap, `js/src`, e dos dois templates a partir dos quais os scripts de tooltip e de popover dele montam o markup.

| Entrada                                                                              | Adicionada por                                                            | Sem ela                                                                                                                                                                 |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.show`                                                                              | Dropdown, modal, collapse, offcanvas, toast, tooltip, popover, aba, alert | O menu de um dropdown fica escondido, um painel offcanvas fica fora da tela, e o diálogo de um modal fica 50 px acima do lugar dele.                                    |
| `.showing`, `.hiding`                                                                | Offcanvas, toast                                                          | Um painel offcanvas some de uma vez em vez de deslizar para fora, e um toast pula o fade-in dele.                                                                       |
| `.fade`                                                                              | Backdrop do modal, tooltip, popover                                       | O backdrop e o tooltip aparecem de uma vez em vez de surgir aos poucos. O seu markup normalmente já escreve `fade`.                                                     |
| `.active`                                                                            | Carousel, aba, scrollspy, botão de alternância                            | A aba, o slide ou o link que passa a ser o atual não é marcado. O `active` do primeiro slide normalmente está no seu markup.                                            |
| `.collapsing`                                                                        | Collapse                                                                  | Um painel em transição abre num salto em vez de deslizar.                                                                                                               |
| `.collapsed`                                                                         | Collapse, no gatilho dele                                                 | O último item de um accordion perde os cantos inferiores arredondados assim que você o fecha de novo. O seu markup normalmente já escreve `collapsed` num item fechado. |
| `.modal-backdrop`, `.offcanvas-backdrop`                                             | Modal, offcanvas                                                          | Nada escurece a página atrás de um modal ou painel aberto: o backdrop é um elemento sem estilo no fim da página.                                                        |
| `.modal-static`                                                                      | Um modal com `data-bs-backdrop="static"`, clicado do lado de fora         | O diálogo não dá o pulinho que mostra que ele não pode ser fechado desse jeito.                                                                                         |
| `.carousel-item-next`, `-prev`, `-start`, `-end`                                     | Carousel                                                                  | O próximo slide fica escondido enquanto o atual sai, então um carousel troca de slide sem deslizar.                                                                     |
| `.pointer-event`                                                                     | Carousel, numa tela touch                                                 | Numa tela touch, o navegador fica com um swipe lateral para si em vez de deixá-lo para o carousel.                                                                      |
| `.tooltip`, `.tooltip-arrow`, `.tooltip-inner`, `.bs-tooltip-auto`                   | Tooltip                                                                   | Um tooltip aparece como texto simples, sem o balão escuro e sem a seta.                                                                                                 |
| `.popover`, `.popover-arrow`, `.popover-header`, `.popover-body`, `.bs-popover-auto` | Popover                                                                   | Um popover aparece como texto simples, sem caixa, borda ou seta.                                                                                                        |
| `h3`                                                                                 | Popover, do qual ele é o cabeçalho                                        | O título de um popover fica 1 em abaixo do topo da caixa dele e fica em negrito, numa página sem nenhum `<h3>` próprio.                                                 |
| `[data-bs-popper]`                                                                   | Dropdown dentro de uma navbar                                             | O menu perde o espaço abaixo do toggle.                                                                                                                                 |
| `[data-popper-placement]`                                                            | Tooltip, popover, dropdown, por meio do Popper                            | A seta de um tooltip ou de um popover aponta para o lado errado.                                                                                                        |

O dropdown, o dropdown da navbar, o modal, o collapse, o tooltip, o popover, o offcanvas, o toast e o carousel foram abertos um a um no navegador, numa folha de estilos gerada com a lista e numa gerada sem ela. Com a lista, os estilos computados de cada componente bateram com os do `bootstrap.css` sem redução; sem ela, apareceu o "Sem ela" de cada linha acima, exceto no toast, que mostra e esconde sem a lista também. `.modal-static`, `.pointer-event`, `.collapsed`, abas, scrollspy e alerts vêm da leitura do código-fonte, não da página. O `h3` veio depois, do benchmark de quebras do frisket, cuja página não tem nenhum outro `<h3>`.

Dois nomes que os scripts adicionam ficam de fora, porque nenhuma regra do `bootstrap.css` 5.3.9 os usa: `.modal-open`, que o script do modal ainda define no `<body>` mas nenhuma regra estiliza, e `.hide`, que o script do toast ainda define para folhas de estilos antigas. `.dropdown-menu-end` também fica de fora: o `bootstrap.css` o estiliza, mas o script só o lê do seu markup, onde o `frisket` já o encontra.

Nessa página, a lista manteve cerca de 11 KB a mais: o `bootstrap.css` tem 280.620 bytes, e a cópia reduzida, sem minificar, 25.319 bytes sem a lista e 36.011 bytes com ela.

## Os seus próprios scripts

A lista cobre o que os scripts do Bootstrap adicionam. Um script seu adiciona os próprios nomes, como o exemplo de validação de formulário da documentação do Bootstrap adiciona `.was-validated`, ou como um alternador de modo de cor define `data-bs-theme` no `<html>`. Quando o `content` lista esse script, a string `"was-validated"` nele basta. Quando não lista, como no caso de um script servido de um CDN, adicione o nome ao `keep`, como `".was-validated"` ou `"[data-bs-theme]"`.

## Lendo o bundle em vez disso

Ler o bundle parece um atalho, e quase é. O `content` pode nomear o próprio script do Bootstrap, como `"node_modules/bootstrap/dist/js/bootstrap.bundle.min.js"`, para que todo nome escrito nele como string apareça. Na mesma página, isso manteve todos os componentes funcionando, menos dois: a seta de um tooltip apontou para o lado errado e um dropdown da navbar perdeu o espaço dele, já que o script monta `bs-tooltip-auto` e `data-bs-popper` a partir de pedaços em tempo de execução. Também manteve mais, 39.802 bytes, já que conta todo nome de classe que uma string do bundle contém, de componentes que as suas páginas nunca usam. A lista é a escolha menor, e a completa.

## Bibliotecas de componentes

Uma biblioteca de React, Vue ou Angular que encapsula o Bootstrap escreve os nomes de classe dentro do próprio código, em `node_modules`. O `<Button variant="primary">` do react-bootstrap renderiza `<button class="btn btn-primary">`, mas o seu arquivo não contém nenhum dos dois nomes: a biblioteca os monta a partir da string `"btn"` e da sua `variant`, como `` `${prefix}-${variant}` ``. O `frisket` não lê nenhum arquivo em `node_modules` a menos que o `content` o nomeie, então tudo o que ele encontra é a palavra `primary`, que nenhuma regra do `bootstrap.css` usa, e ele descarta `.btn` e `.btn-primary`. Nenhum aviso diz isso, porque o código que monta os nomes está num arquivo que ele nunca leu. O `<Button color="primary">` do reactstrap, o `<ngb-alert type="success">` do ng-bootstrap e o `<BButton variant="primary">` do bootstrap-vue-next montam as classes deles do mesmo jeito.

Nomeie no `keep` cada classe que a biblioteca escreve por você, com chaves para as variantes e os tamanhos que as suas páginas usam:

```js
keep: [".btn", ".btn-{primary,secondary,outline-primary}", ".btn-{sm,lg}"],
```

Um nome que a biblioteca escreve inteiro, como `"btn"` e `"card-body"` do react-bootstrap, também aparece quando o `content` nomeia o arquivo da biblioteca para aquele componente, como `"node_modules/react-bootstrap/esm/{Button,CardBody}.js"`; um curinga só entra em `node_modules` quando a entrada nomeia essa pasta, como esta faz. Um nome que a biblioteca monta em tempo de execução, como `btn-primary`, nunca aparece desse jeito, então o `keep` continua nomeando esses. Nomeie só os arquivos dos componentes que você usa. Numa página com um botão do react-bootstrap 2.10.10, `"node_modules/react-bootstrap/esm/*.js"` manteve 70.207 bytes do `bootstrap.css`, minificado, contra 9.210 com a lista de `keep` acima, já que as classes próprias de cada componente contam; ele imprimiu oito avisos sobre componentes que a página nunca usa, e ainda assim descartou `.btn-primary`.

## O Sass do Bootstrap

Um projeto que compila o Bootstrap a partir do Sass dele, para definir as variáveis dele, lista a própria folha de estilos e a reduz com o plugin de [Vite](../vite.md#uma-folha-de-estilos-sass-less-ou-stylus) ou de [PostCSS](../../postcss.md#a-sass-less-or-stylus-stylesheet) (em inglês):

```js
// frisket.config.mjs
export default {
  sources: ["./src/styles.scss"],
  keep: [".show", ".showing" /* e o resto da lista acima */],
};
```

```scss
// src/styles.scss
$primary: #6f42c1;
@import "bootstrap/scss/bootstrap";
```

O plugin reduz o CSS que o seu build compila a partir do `styles.scss`, incluindo o do Bootstrap. A lista continua a mesma, já que ela nomeia o que os scripts do Bootstrap adicionam, seja lá o que tenha compilado o CSS. O comando `frisket` não compila Sass, então, com ele, liste em vez disso o arquivo `.css` que o seu build escreve.

## A seguir

A página do [Bulma](bulma.md) faz o mesmo para um framework que não vem com nenhum script. [Configuração](../configuration.md#keep) descreve cada forma que uma entrada de `keep` pode ter.
