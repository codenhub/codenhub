---
title: Comparado ao PurgeCSS
description: O que o frisket e o PurgeCSS quebram em projetos escritos do jeito que nove stacks comuns escrevem classes, o que cada um mantém e descarta do Bootstrap, do Bulma e de uma folha de estilos de casos-limite, quanto tempo cada um leva e onde cada um é a melhor escolha, com as entradas e os comandos para você conferir por conta própria.
order: 11
source: 960eb3e5a3f2adfd3c1ad8fa06b0c7fb6158267a
---

# Comparado ao PurgeCSS

O PurgeCSS é o redutor de CSS que a maioria dos projetos já roda, então é com ele que vale medir o `frisket`. Esta página roda os dois nas mesmas folhas de estilos e nos mesmos arquivos, e lista o que cada um manteve, o que cada um descartou e quanto tempo cada um levou. Uma comparação escrita por um dos dois lados merece uma sobrancelha levantada, então todas as entradas e comandos estão no [fim da página](#entradas), e você pode rodar tudo de novo com as versões que tiver.

Medido com o `frisket` na versão que acompanha estas páginas, o PurgeCSS 9.1.0 pelo próprio comando dele, o Bootstrap 5.3.9 e o Bulma 1.0.4, no Node.js 26.13.1 e no Windows 11. Fora de [O que cada um quebra](#o-que-cada-um-quebra), nenhuma das saídas é minificada, então os tamanhos comparam as regras que cada um manteve.

## Como cada um decide

A diferença por trás de quase todas as linhas abaixo é o que conta como uso.

- **O PurgeCSS** divide cada arquivo em palavras, por padrão cada sequência de letras, dígitos, `-` e `_`, e mantém um seletor quando as classes, as tags e os ids dele estão entre as palavras. Uma palavra conta onde quer que esteja: um nome de tag, um id, o nome ou o valor de um atributo, ou texto corrido.
- **O `frisket`** lê cada arquivo pela linguagem dele e só conta uma palavra no papel dela: um nome de tag é um elemento, um valor de `class` contém classes, um nome de atributo é um atributo, como descreve [Encontrando classes](finding-classes.md). O valor de um atributo que pode conter classes, como `class`, um atributo `data-` ou o `enter-active-class` de um componente, contém classes, e o valor de um que o HTML define de outro jeito, como `role`, `href` ou `type`, não contém nenhuma. O valor de um seletor de atributo nunca é exigido, já que um script pode mudá-lo.

Então o PurgeCSS mantém mais quando uma classe tem o mesmo nome de uma tag, de um id ou de um atributo, e o `frisket` mantém mais quando uma folha de estilos seleciona pelo valor de um atributo.

## O que cada um quebra

Nove projetos pequenos, cada um escrito do jeito que uma stack escreve classes, com o HTML que as páginas dele renderizam em cada estado a que chegam: um menu enquanto abre e enquanto fecha, um modal aberto, uma tabela como o navegador a monta. Uma regra é necessária quando um dos seletores dela casa com um elemento dessas páginas, e perdida quando a folha de estilos reduzida não tem mais esse seletor. Cada célula dá os seletores necessários perdidos, do total de que as páginas precisam, e o tamanho da saída, minificada pelo Lightning CSS para os dois. As duas ferramentas rodam com a configuração que a documentação delas indica, o PurgeCSS com o extractor padrão, e o caso do Bootstrap dá às duas os nomes da página do [Bootstrap](frameworks/bootstrap.md), como `keep` e como `safelist`.

| Stack                                                                         | `frisket`                       | PurgeCSS                        |
| ----------------------------------------------------------------------------- | ------------------------------- | ------------------------------- |
| O `<Transition>` do Vue, pelas classes e pelo nome                            | 0 de 25 perdidos, 790 bytes     | 13 de 25 perdidos, 434 bytes    |
| O `<CSSTransition classNames>` do React Transition Group                      | 0 de 5 perdidos, 279 bytes      | 4 de 5 perdidos, 37 bytes       |
| Uma tabela escrita sem `<tbody>`                                              | 0 de 4 perdidos, 156 bytes      | 3 de 4 perdidos, 31 bytes       |
| O `<Transition enterFrom>` do Headless UI, em React                           | 0 de 11 perdidos, 406 bytes     | 0 de 11 perdidos, 405 bytes     |
| O `x-transition` e o `:class` do Alpine                                       | 0 de 12 perdidos, 477 bytes     | 0 de 12 perdidos, 476 bytes     |
| O `wire:loading.class` do Livewire e o `@class` do Blade                      | 0 de 6 perdidos, 194 bytes      | 0 de 6 perdidos, 193 bytes      |
| `clsx` com chaves abreviadas, em React                                        | 0 de 7 perdidos, 243 bytes      | 0 de 7 perdidos, 242 bytes      |
| Bootstrap 5.3.9 e o script dele, com a lista de `keep` da página do Bootstrap | 0 de 137 perdidos, 30.976 bytes | 0 de 137 perdidos, 31.746 bytes |
| Bulma 1.0.4 e o script da documentação dele                                   | 0 de 76 perdidos, 142.869 bytes | 0 de 76 perdidos, 142.871 bytes |

- **As transições nomeadas do Vue.** `<Transition name="fade">` faz o Vue adicionar `fade-enter-active`, `fade-leave-to` e mais quatro enquanto um elemento entra ou sai, e `v-enter-active` e as demais quando não há nome. Nenhum arquivo escreve esses nomes, então o PurgeCSS descarta as regras, e o elemento aparece e some de uma vez. O `frisket` lê o nome e as mantém. Os dois mantêm as classes escritas em `enter-active-class` e nos atributos irmãos dele.
- **React Transition Group.** `<CSSTransition classNames="alert">` adiciona `alert-enter`, `alert-enter-active`, `alert-exit` e `alert-exit-active`; o PurgeCSS só mantém `.alert`.
- **Uma tabela sem `<tbody>`.** O navegador adiciona `<tbody>` em volta das linhas escritas direto num `<table>`, e `<colgroup>` em volta de um `<col>`, então `tbody tr:nth-child(odd)` as listra. O PurgeCSS não encontra nenhum `tbody` no arquivo e descarta a regra.

Onde nenhum dos dois perde nada, os tamanhos diferem por um ou dois bytes. Onde o PurgeCSS é menor, a diferença são as regras de que as páginas precisavam. O caso do Bootstrap pegou a gente também: ele encontrou um nome faltando na lista da página do Bootstrap, `h3`, que é o cabeçalho do popover; a página agora o lista.

Os projetos estão em [`fixtures/breakage`](https://github.com/codenhub/codenhub/tree/main/packages/frisket/fixtures/breakage), e toda mudança no `frisket` os roda como testes que falham quando ele perde uma regra necessária. O `node src/breakage/compare.ts`, rodado em `packages/frisket` do repositório, imprime esta tabela.

## Bootstrap

Uma página com uma navbar, um dropdown, um modal, um collapse, um tooltip, um popover, um offcanvas, um toast, um carousel, dois títulos e um botão desabilitado, contra o `bootstrap.css` inteiro, de 280.620 bytes.

| O quê                                                             | `frisket`    | PurgeCSS     | Por quê                                                                                                                                                                                                        |
| ----------------------------------------------------------------- | ------------ | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tamanho da saída                                                  | 28.124 bytes | 29.007 bytes |                                                                                                                                                                                                                |
| `.h1`, `.h5`                                                      | descartado   | mantido      | A página tem tags `<h1>` e `<h5>` e nenhuma classe `h1` ou `h5`. Os dois mantêm `h1` e `h5`, os elementos.                                                                                                     |
| `.btn.disabled`, `.nav-link.disabled`, `.dropdown-item.disabled`  | descartado   | mantido      | A página tem um atributo `disabled` e nenhuma classe `disabled`.                                                                                                                                               |
| `.nav`                                                            | descartado   | mantido      | A página tem uma tag `<nav>` e nenhuma classe `nav`.                                                                                                                                                           |
| `.alert`                                                          | descartado   | mantido      | A página tem `role="alert"` e nenhuma classe `alert`.                                                                                                                                                          |
| `.tooltip`, `.popover`                                            | mantido      | mantido      | Os dois leem `data-bs-toggle="tooltip"` como uma classe possível. O Bootstrap de fato adiciona essas classes em tempo de execução, então a página precisa delas, embora nenhuma das ferramentas saiba por quê. |
| `[type=submit]`, `[type=reset]`, `[type=search]` e três variantes | mantido      | descartado   | A página tem um atributo `type`, sempre `button`. O `frisket` nunca exige o valor de um atributo.                                                                                                              |
| `.dropdown-menu.show`, `.modal-backdrop`                          | descartado   | descartado   | O script do Bootstrap adiciona `show` e `modal-backdrop`; nenhum arquivo os nomeia. Os dois precisam que eles sejam listados, ou o dropdown nunca abre.                                                        |

Todos os outros seletores foram iguais nas duas saídas. As classes de tempo de execução da última linha são as que a página do [Bootstrap](frameworks/bootstrap.md) lista, para o `keep` no `frisket`, e os mesmos nomes no `safelist` do PurgeCSS.

## Casos-limite

Uma folha de estilos com os seletores em que os redutores divergem, e um elemento que usa alguns deles:

| Seletor                                                  | Usado pela página     | `frisket`  | PurgeCSS                                                                                         |
| -------------------------------------------------------- | --------------------- | ---------- | ------------------------------------------------------------------------------------------------ |
| `.sm\:flex`, `.w-1\/2`, `.md\:grid` em `@media`          | sim                   | mantido    | descartado; mantido com um extractor próprio, mostrado em [Entradas](#entradas-dos-casos-limite) |
| `.card { &:hover { … } }`                                | sim, `card`           | mantido    | mantido                                                                                          |
| `.card { .title { … } }`                                 | sim, `card` e `title` | mantido    | mantido                                                                                          |
| `.card { .badge { … } }`                                 | sem `badge`           | descartado | descartado                                                                                       |
| `.btn:not(.btn)`, que não pode casar com nenhum elemento | `btn` é usada         | descartado | mantido                                                                                          |
| `.gadget`                                                | não                   | descartado | descartado                                                                                       |

O extractor padrão do PurgeCSS corta uma palavra em `:` e `/`, então `sm:flex` é lido como `sm` e `flex`, e `w-1/2` como `w-1` e `2`. Um `defaultExtractor` seu que mantém `:` e `/` dentro da palavra, mostrado em [Entradas](#entradas-dos-casos-limite), mantém as três regras. O PurgeCSS 7.0.2 também descartava a regra aninhada `&:hover`; o 9.1.0 a mantém.

## Bulma

Uma página com um navbar burger, um modal e um dropdown, e o script da documentação do Bulma que os abre, contra o `bulma.css` inteiro, de 763.923 bytes. Os dois leem o script, então os dois mantêm `.is-active`.

| O quê                                                                                   | `frisket`                              | PurgeCSS                                            |
| --------------------------------------------------------------------------------------- | -------------------------------------- | --------------------------------------------------- |
| Tamanho da saída                                                                        | 156.017 bytes                          | 156.037 bytes                                       |
| Tamanho da saída, descartando custom properties, `@keyframes` e `@font-face` não usados | 24.539 bytes, `dropUnreferenced: true` | 24.597 bytes, `--variables --keyframes --font-face` |
| Seletores que só um deles manteve                                                       | nenhum                                 | `dd`, do id `dd-menu`                               |

A maior parte do que fica sem a segunda linha são as custom properties do Bulma: ele declara centenas em `:root`, e as duas ferramentas mantêm todas, a menos que sejam instruídas a descartar as que nada lê.

## Tempo

Cada comando rodou 15 vezes, alternando entre os dois, contando o processo inteiro do início à saída, incluindo a própria inicialização do Node.js. Os números são de uma máquina só; o que vale para outras é a proporção.

| Folha de estilos | `frisket`, mediana e intervalo | PurgeCSS, mediana e intervalo |
| ---------------- | ------------------------------ | ----------------------------- |
| Bootstrap        | 129 ms, de 127 a 148           | 290 ms, de 285 a 312          |
| Bulma            | 171 ms, de 168 a 191           | 345 ms, de 340 a 351          |

O `frisket` levou cerca de metade do tempo nos dois. Uma segunda sessão, rodada a partir das entradas abaixo numa pasta nova, deu medianas de 142 e 340 ms para o Bootstrap e de 182 e 357 ms para o Bulma: os números individuais variam em um décimo entre sessões, e a proporção se mantém.

## Onde o PurgeCSS é a melhor escolha

Uma comparação justa deve uma seção ao outro lado. Esta é a do PurgeCSS:

- **Ele se conecta a mais ferramentas.** O PurgeCSS publica plugins para PostCSS, webpack, Rollup, Gulp, Grunt e Vue CLI, e, a partir do 9.1.0, o plugin de webpack dele roda no Rspack e o de Rollup no Rolldown e no Vite 8. O `frisket` tem um plugin de Vite, um plugin de PostCSS e um comando, e chega ao webpack, ao Rspack e ao Next.js pelo PostCSS, como mostra [Ferramentas de build](build-tools/index.md).
- **Ele reduz CSS modules sem que sejam listados.** A partir do 9.1.0, o PurgeCSS mantém as classes de um CSS module que o código usa, quando o plugin de PostCSS dele roda depois do `postcss-modules`, como no Vite, ou pelo plugin de webpack dele. O `frisket` só reduz as folhas de estilos que você lista, então o `.module.css` de um componente vai inteiro até o `sources` listá-lo, como faz `"./src/**/*.module.css"`. Um module listado é então avaliado pelos arquivos que o importam, como descreve [CSS modules](configuration.md#css-modules).
- **Ele publica extractors.** Um extractor é uma função que você dá ao PurgeCSS para um tipo de arquivo, e ele publica extractors para HTML, Pug, JSX e TSX. O `frisket` lê as linguagens que [Encontrando classes](finding-classes.md) lista, e aceita um leitor seu para qualquer outra por meio de [`languages`](configuration.md#languages), mas não publica nenhum, então um projeto em Pug escreve o próprio, como mostra [Uma linguagem sua](finding-classes.md#uma-linguagem-sua).
- **A safelist dele faz mais.** O `safelist` do PurgeCSS mantém qualquer seletor em que um padrão case em qualquer ponto (`greedy`), e o `blocklist` remove seletores mesmo quando eles são usados. O `keep` do `frisket` aceita nomes, padrões de nomes, chaves que se expandem em nomes, como `.col-{1..12}`, e um nome seguido de ` *`, como `.prose *`, que mantém tudo dentro dele mais ou menos como faz o `deep` do PurgeCSS, como descreve [Configuração](configuration.md#keep). Ele deixa os outros dois de fora de propósito: um padrão sobre o seletor inteiro mantém regras cujos outros nomes nenhum arquivo mostra, e uma blocklist remove regras que uma página usa.
- **Ele confere valores de atributos.** O PurgeCSS descarta `[type=submit]` quando nenhum arquivo escreve `submit`; o `frisket` o mantém sempre que aparece um atributo `type`, de propósito, já que um script pode mudar o valor.
- **Ele roda em Node.js mais antigo.** O PurgeCSS 9.1.0 roda no Node.js 22 a partir do 22.12, enquanto o `frisket` precisa do Node.js 24 ou mais recente.
- **Ele é consolidado.** O PurgeCSS é publicado desde 2017 e está na nona versão major; o `frisket` está abaixo da 1.0, e as opções dele ainda podem mudar entre versões minor.

## Outras ferramentas

O UnCSS e o DropCSS leem as páginas geradas para decidir quais regras ficam. O `frisket` reduz a partir dos arquivos-fonte, e depois o [`frisket check`](command.md#conferindo-as-páginas-geradas) pode testar os seletores removidos contra o HTML que o seu build escreveu.

- **O UnCSS** carrega cada página no jsdom e roda os scripts dela antes de olhar a folha de estilos, então ele vê classes que um script adiciona enquanto a página carrega, coisa que nem o PurgeCSS nem o `frisket` conseguem. A própria documentação dele observa que ele não vê o que um script adiciona num clique, então o `.show` de um dropdown ainda precisa da lista `ignore` dele. Ele precisa das páginas geradas ou das URLs delas, então roda depois de um build, e não dentro de um. A versão mais recente dele, 0.17.3, é de fevereiro de 2020.
- **O prunecss** é um redutor mais novo escrito em Rust e rodado como comando. Ele lê arquivos como listas de palavras, como o PurgeCSS, e aceita as opções do PurgeCSS. Ele está abaixo da 1.0 e não foi medido aqui.
- **O DropCSS** recebe HTML e CSS como strings e testa os seletores contra o HTML. Como o `frisket check`, ele não roda scripts.
- **O Tailwind CSS** não reduz uma folha de estilos: ele [varre os seus arquivos](https://tailwindcss.com/docs/detecting-classes-in-source-files) e gera só os utilitários que eles nomeiam. Um projeto que só usa Tailwind não tem nada para um redutor fazer. Um projeto que adiciona o Bootstrap ou uma folha de estilos própria ao lado do Tailwind pode reduzi-los com o `frisket`, que mantém nomes no estilo do Tailwind, como `md:grid`, sem extractor.

## O que o `frisket` não faz

- **Ver o que um script adiciona.** Nenhum arquivo nomeia `show` até o script do Bootstrap rodar, então ele precisa do `keep`, como no PurgeCSS. As páginas de [Frameworks CSS](frameworks/index.md) listam os nomes para o Bootstrap e o Bulma.
- **Reduzir pela estrutura.** Uma página com um `<ul class="menu">` vazio e um `<li>` dentro de um `<ol>` mantém `.menu > li`. O PurgeCSS também o mantém. O check só testa a estrutura dos seletores que a redução removeu.
- **Mudar a folha de estilos depois de um build.** Se um CMS escreve o único `<table>` do site, o check pode apontar uma regra de `table` removida. Adicione `"table"` ao `keep` e refaça o build para trazê-la de volta.

## Entradas

Cada caso roda numa pasta vazia com os pacotes instalados:

```sh
npm install -D frisket purgecss@9.1.0 bootstrap@5.3.9 bulma@1.0.4
```

e um `frisket.config.mjs` que nomeia a folha de estilos, como `css("./node_modules/bootstrap/dist/css/bootstrap.css")` para o Bootstrap:

```js
// frisket.config.mjs
export default {
  sources: ["./node_modules/bootstrap/dist/css/bootstrap.css"],
};
```

### Entradas do Bootstrap

O `index.html`, a página que os dois leem. Ela carrega o script do Bootstrap, que nenhuma das ferramentas recebe:

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <link rel="stylesheet" href="app.css" />
  </head>
  <body>
    <nav class="navbar navbar-expand-lg bg-body-tertiary">
      <div class="container-fluid">
        <ul class="navbar-nav">
          <li class="nav-item dropdown">
            <a id="nav-toggle" class="nav-link dropdown-toggle" href="#" role="button" data-bs-toggle="dropdown" aria-expanded="false">Menu</a>
            <ul id="nav-menu" class="dropdown-menu">
              <li><a class="dropdown-item" href="#">Action</a></li>
            </ul>
          </li>
        </ul>
      </div>
    </nav>
    <main class="container">
      <h1>Components</h1>
      <h5>Buttons</h5>
      <button type="button" class="btn btn-primary" disabled>Saved</button>
      <div class="dropdown">
        <button id="dd-toggle" class="btn btn-secondary dropdown-toggle" type="button" data-bs-toggle="dropdown" aria-expanded="false">Dropdown</button>
        <ul id="dd-menu" class="dropdown-menu">
          <li><a class="dropdown-item" href="#">Action</a></li>
        </ul>
      </div>

      <button id="modal-open" type="button" class="btn btn-primary" data-bs-toggle="modal" data-bs-target="#dialog">Open modal</button>
      <div class="modal fade" id="dialog" tabindex="-1" aria-hidden="true">
        <div class="modal-dialog">
          <div class="modal-content">
            <div class="modal-body">Hello</div>
          </div>
        </div>
      </div>

      <button id="collapse-toggle" class="btn btn-primary" type="button" data-bs-toggle="collapse" data-bs-target="#more" aria-expanded="false">Toggle</button>
      <div class="collapse" id="more"><div class="card card-body">More</div></div>

      <button id="tip" type="button" class="btn btn-secondary" data-bs-toggle="tooltip" data-bs-title="A tooltip">Hover</button>

      <button id="pop" type="button" class="btn btn-secondary" data-bs-toggle="popover" data-bs-title="Title" data-bs-content="Body">Popover</button>

      <button id="oc-open" class="btn btn-primary" type="button" data-bs-toggle="offcanvas" data-bs-target="#side">Offcanvas</button>
      <div class="offcanvas offcanvas-start" tabindex="-1" id="side">
        <div class="offcanvas-body">Side</div>
      </div>

      <div id="toast" class="toast" role="alert" aria-live="assertive" aria-atomic="true">
        <div class="toast-body">Saved</div>
      </div>

      <div id="slides" class="carousel slide">
        <div class="carousel-inner">
          <div class="carousel-item active">One</div>
          <div class="carousel-item">Two</div>
        </div>
      </div>
    </main>
    <script src="bootstrap.bundle.min.js"></script>
    <script src="init.js"></script>
  </body>
</html>
```

```sh
npx frisket build -c index.html -o frisket.css
npx purgecss --css node_modules/bootstrap/dist/css/bootstrap.css --content index.html --output purgecss.css
```

### Entradas dos casos-limite

O `edge.css`, nomeado no `frisket.config.mjs` como `css("./edge.css")`:

```css
.sm\:flex {
  display: flex;
}
.w-1\/2 {
  width: 50%;
}
@media (min-width: 768px) {
  .md\:grid {
    display: grid;
  }
}
.card {
  padding: 1rem;
  &:hover {
    color: red;
  }
  .title {
    font-weight: bold;
  }
  .badge {
    color: blue;
  }
}
.btn:not(.btn) {
  color: green;
}
.gadget {
  color: tomato;
}
```

O `index.html`:

```html
<div class="sm:flex w-1/2 md:grid card">
  <h2 class="title">Hello</h2>
  <button class="btn">Go</button>
</div>
```

```sh
npx frisket build -c index.html -o frisket.css
npx purgecss --css edge.css --content index.html --output purgecss.css
```

O extractor que mantém os nomes com escape, rodado pela API do PurgeCSS, já que o comando dele não conseguiu carregar um arquivo de configuração no Windows:

```js
// purge-extractor.mjs
import { PurgeCSS } from "purgecss";
const [result] = await new PurgeCSS().purge({
  content: ["index.html"],
  css: ["edge.css"],
  defaultExtractor: (content) => content.match(/[\w-/:]+(?<!:)/g) || [],
});
console.log(result.css);
```

### Entradas do Bulma

O `index.html`:

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <link rel="stylesheet" href="app.css" />
  </head>
  <body>
    <nav class="navbar" aria-label="main navigation">
      <div class="navbar-brand">
        <a class="navbar-item" href="/">Home</a>
        <a id="burger" role="button" class="navbar-burger" aria-label="menu" aria-expanded="false" data-target="menu">
          <span aria-hidden="true"></span>
          <span aria-hidden="true"></span>
          <span aria-hidden="true"></span>
          <span aria-hidden="true"></span>
        </a>
      </div>
      <div id="menu" class="navbar-menu">
        <div class="navbar-start"><a class="navbar-item">Docs</a></div>
      </div>
    </nav>
    <section class="section">
      <button id="open" class="button js-modal-trigger" data-target="dialog">Open modal</button>
      <div id="dialog" class="modal">
        <div class="modal-background"></div>
        <div class="modal-content"><div class="box">Hello</div></div>
        <button class="modal-close" aria-label="close"></button>
      </div>

      <div id="dd" class="dropdown">
        <div class="dropdown-trigger">
          <button id="dd-toggle" class="button" aria-haspopup="true" aria-controls="dd-menu">Dropdown</button>
        </div>
        <div class="dropdown-menu" id="dd-menu" role="menu">
          <div class="dropdown-content"><a href="#" class="dropdown-item">Item</a></div>
        </div>
      </div>
    </section>
    <script src="app.js"></script>
  </body>
</html>
```

O `app.js`, os scripts da documentação do Bulma, encurtados:

```js
document.addEventListener("DOMContentLoaded", () => {
  document.querySelectorAll(".navbar-burger").forEach((el) => {
    el.addEventListener("click", () => {
      el.classList.toggle("is-active");
      document.getElementById(el.dataset.target).classList.toggle("is-active");
    });
  });
  document.querySelectorAll(".js-modal-trigger").forEach((trigger) => {
    trigger.addEventListener("click", () => {
      document.getElementById(trigger.dataset.target).classList.add("is-active");
      document.documentElement.classList.add("is-clipped");
    });
  });
  document.querySelectorAll(".dropdown-trigger button").forEach((button) => {
    button.addEventListener("click", () => button.closest(".dropdown").classList.toggle("is-active"));
  });
});
```

```sh
npx frisket build -c index.html -c app.js -o frisket.css
npx purgecss --css node_modules/bulma/css/bulma.css --content index.html app.js --output purgecss.css
```

Para o segundo tamanho, o `frisket.config.mjs` adiciona `dropUnreferenced: true`, e o PurgeCSS recebe `--variables --keyframes --font-face`.

### Script de medição

```js
// time.mjs: node time.mjs <runs> <stylesheet> <content>...
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const [runs, sheet, ...content] = [Number(process.argv[2]), process.argv[3], ...process.argv.slice(4)];
// As duas ferramentas reduzem a mesma folha de estilos: o frisket a lê de uma configuração, o PurgeCSS do --css.
writeFileSync("time.config.mjs", `import { css } from "frisket";\nexport default { sources: [css(${JSON.stringify(`./${sheet}`)})] };\n`);
const commands = {
  frisket: ["node_modules/frisket/dist/cli.js", "build", "--config", "time.config.mjs", ...content.flatMap((file) => ["-c", file]), "-o", "frisket.css"],
  purgecss: ["node_modules/purgecss/bin/purgecss.js", "--css", sheet, "--content", ...content, "--output", "purgecss.css"],
};
const times = { frisket: [], purgecss: [] };

for (let run = 0; run < runs; run++) {
  for (const [name, args] of Object.entries(commands)) {
    const start = process.hrtime.bigint();

    if (spawnSync("node", args).status !== 0) throw new Error(`${name} failed`);
    times[name].push(Number(process.hrtime.bigint() - start) / 1e6);
  }
}
for (const [name, list] of Object.entries(times)) {
  list.sort((a, b) => a - b);
  console.log(`${name}: median ${list[Math.floor(list.length / 2)].toFixed(0)} ms, ${list[0].toFixed(0)} to ${list.at(-1).toFixed(0)}`);
}
```

```sh
node time.mjs 15 node_modules/bootstrap/dist/css/bootstrap.css index.html
node time.mjs 15 node_modules/bulma/css/bulma.css index.html app.js
```

## A seguir

[Frameworks CSS](frameworks/index.md) tem as listas de `keep` que a linha do Bootstrap acima pede. [Ferramentas de build](build-tools/index.md) mostra onde o `frisket` entra no seu build.
