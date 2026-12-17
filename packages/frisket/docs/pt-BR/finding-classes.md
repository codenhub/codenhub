---
title: Encontrando classes
description: Como o frisket lê cada arquivo pela linguagem dele, e uma linguagem sua, quais palavras contam como classes, elementos, ids e atributos, e quais arquivos cada rota lê e ignora.
order: 2
source: 47a551756dde9eab01e93ee299b9113ef52b5be5
---

# Encontrando classes

Uma regra é entregue quando uma classe de que ela precisa é encontrada nos arquivos do seu projeto. Esta página explica o que "encontrada" quer dizer: como cada arquivo é lido, quais palavras contam e quais arquivos são lidos, afinal. Quando falta uma regra, ou uma que você esperava ver sumir é mantida, a resposta quase sempre está aqui.

## Cada arquivo pela linguagem dele

O `frisket` lê cada arquivo como texto e nunca o executa. Ele escolhe um leitor pela extensão do arquivo, ou pelas [`languages`](configuration.md#languages) que você configura, e cada leitor conta uma palavra só no papel que ela cumpre: um nome de tag é um elemento, um nome de atributo é um atributo, um valor de `id` é um id e um valor de `class` contém classes. Então `<table>` mantém `table { … }`, mas não `.table`, e texto corrido, comentários e palavras-chave não mantêm nada.

```html
<button class="btn md:btn-lg px-1.5" id="save" data-state="idle">Save</button>
```

Isso mostra o elemento `button`, os nomes de atributo `class`, `id` e `data-state`, o id `save` e as palavras de classe `btn`, `md:btn-lg` e `px-1.5`. `idle`, o valor de `data-state`, também conta como palavra de classe, como o valor de qualquer outro atributo mais abaixo, enquanto `Save`, o texto, não mostra nada.

- **Markup** inclui `.html`, `.htm`, `.vue`, `.svelte`, `.astro` e os [templates abaixo](#templates-html). O `:class` do Vue, o `class:active` do Svelte, o `class:list` do Astro e o `[ngClass]` e o `[class.active]` do Angular também contêm classes, e o mesmo vale para o valor de qualquer outro atributo, a menos que o HTML o defina como outra coisa, como `role`, `aria-*`, `href`, `src`, `alt`, `title`, `type` ou `style`, então uma prop de componente como o `enter-active-class` do Vue ou o `enterFrom` do Headless UI mantém as classes dela. O `x-transition:enter` do Alpine contém classes, não script. O `<Transition name="fade">` e o `<TransitionGroup>` do Vue mostram as classes que o Vue monta a partir do nome, como `fade-enter-active` e `fade-leave-to`, ou `v-enter-active` sem nome, e o `<CSSTransition classNames="fade">` do React Transition Group mostra `fade-enter`, `fade-enter-active` e as demais, desde que o nome esteja escrito como texto em vez de definido por código. Uma tag que começa com letra maiúscula num arquivo de componente, como `<DataTable>`, é um componente e não nomeia nenhum elemento. A linha, a célula ou a coluna de uma tabela também mostra o que o navegador adiciona em volta dela, então `<table><tr>` mostra `tbody` e `<col>` mostra `colgroup`. `<script>` é lido como script e `<style>` é ignorado.
- **Script**: `.js`, `.mjs`, `.cjs`, `.ts`, `.mts`, `.cts`, `.jsx` e `.tsx`. Uma string conta em todos os papéis, já que `"table"` pode ser `createElement("table")` ou `classList.add("table")`. Uma chave de objeto contém uma classe, como em `clsx({ active: isOn })` ou no atalho `clsx({ disabled })`, e o mesmo vale para uma propriedade depois de um ponto, como o `styles.card` de um CSS module. `el.dataset.state` e `el.dataset["state"]` mostram o atributo `data-state`, e algumas propriedades mostram o atributo que definem: `el.hidden` mostra `hidden`, `el.inert` mostra `inert`, `el.className` e `el.classList` mostram `class`, `el.readOnly` mostra `readonly`, `el.popover` mostra `popover`, e uma propriedade ARIA como `el.ariaDisabled` mostra `aria-disabled`. Outras propriedades, como `el.disabled` e `el.checked`, não mostram atributo nenhum, já que uma folha de estilos casa esses estados com `:disabled` e `:checked`. Uma tag JSX é lida como markup, em qualquer um desses arquivos, e o texto entre tags JSX não mostra nada. Comentários, expressões regulares e outros identificadores não mostram nada.
- **Markdown**: `.md`, `.markdown` e `.mdx`. Um arquivo Markdown mostra todos os elementos que o Markdown consegue renderizar, entre eles `table`, `pre`, `code` e `blockquote`, já que `| a | b |` nunca escreve `<table>`. O HTML dentro dele é lido como markup, e o texto corrido não mostra nada.
- **Palavras**: todos os outros arquivos, entre eles `.json`, `.yaml`, `.pug`, `.haml`, `.py` e `.rb`. Toda palavra conta em todos os papéis, já que o `table.data` do Pug escreve um elemento e uma classe sem markup. Um leitor [seu](#uma-linguagem-sua) pode ler uma linguagem dessas pelos papéis.

### Templates HTML

O `frisket` lê estes arquivos como markup. O final mais longo que casa vence, então `base.html.j2` é Jinja e `card.blade.php` é Blade.

| Templates                                    | Finais de arquivo                               |
| -------------------------------------------- | ----------------------------------------------- |
| Django                                       | `.html`, `.htm`                                 |
| Jinja                                        | `.jinja`, `.jinja2`, `.j2`                      |
| Nunjucks, Handlebars, Liquid, Twig, Mustache | `.njk`, `.hbs`, `.liquid`, `.twig`, `.mustache` |
| PHP e Blade                                  | `.php`, `.blade.php`                            |
| ERB, EJS, JSP                                | `.erb`, `.ejs`, `.jsp`                          |
| Razor                                        | `.cshtml`, `.razor`                             |
| Go                                           | `.gohtml`, `.tmpl`                              |
| Phoenix HEEx e EEx                           | `.heex`, `.eex`, `.leex`                        |

Código de template pode imprimir qualquer coisa. As palavras dele contam em todos os papéis, esteja o código entre tags, dentro de uma tag ou dentro do valor de um atributo. Isso inclui `{{ }}`, `{% %}`, `<% %>`, `<?php ?>`, o `@class([...])` do Blade, o `${…}` do JSP e expressões HEEx como `class={["btn", @active && "active"]}`. Qualquer coisa desconhecida dentro de uma tag também é lida como palavras.

Um componente continua mostrando os atributos dele. No HEEx, `<.input class="field" />` mostra a classe `field`. Só o componente sabe se vai renderizar um `<input>`.

Neste link Razor, a comparação e as aspas dentro de `@(…)` deixam a tag e o valor de classe dela abertos. Tanto `many` quanto `single` contam, assim como `link`. A palavra `table` no texto do link não mantém regra nenhuma.

```html
<a asp-action="Index" class="@(Model.Count > 1 ? "many" : "single") link">View table</a>
```

Se você usava texto corrido ou comentários HTML para listar classes adicionadas em tempo de execução, mova esses nomes para o `keep` ou escreva-os numa string no seu código. Um comentário é escrito para a próxima pessoa que vai ler o código, e o `frisket` não é essa pessoa.

### Uma linguagem sua

[`languages`](configuration.md#languages) associa um final de nome de arquivo a uma linguagem que o `frisket` lê, como em `{ ".tpl": "HTML" }`, ou a um leitor seu. Um leitor é uma função que recebe o texto e o nome de um arquivo e devolve as classes, os elementos, os ids e os atributos que ele mostra. Lido como palavras, um template Pug mantém também as regras das palavras do texto corrido dele; um leitor feito em cima do lexer do próprio Pug conta cada palavra só no papel dela.

O `frisket` não traz leitor de Pug e não precisa de pacote Pug nenhum. Este usa o `pug-lexer`, que você instala por conta própria:

```js
// frisket.config.mjs
import lex from "pug-lexer";

// `table#main.data(data-state=state)` mostra o elemento `table`, o id `main`, a classe `data` e o atributo `data-state`.
function readPug(text, file) {
  const shown = { classes: [], elements: [], ids: [], attributes: [] };

  for (const token of lex(text, { filename: file })) {
    if (token.type === "tag") {
      shown.elements.push(token.val);
    } else if (token.type === "id") {
      shown.ids.push(token.val);
    } else if (token.type === "class") {
      shown.classes.push(token.val);
    } else if (token.type === "attribute") {
      shown.attributes.push(token.name);
      // O valor de um atributo class é código, como `class=active ? "on" : "off"`, cujas strings podem ser classes.
      if (token.name === "class" && typeof token.val === "string") {
        shown.classes.push(token.val);
      }
    } else if (token.type === "code" || token.type === "interpolated-code") {
      // Código pode montar uma classe, como `- const kind = "btn-lg"`.
      shown.classes.push(token.val);
    }
  }

  return shown;
}

export default {
  sources: ["./src/app.css"],
  languages: { ".pug": readPug },
};
```

O texto corrido em `p Save the table` não mostra nada, e uma chamada de mixin como `+card` não nomeia nenhum elemento. Um template que o lexer não consegue ler faz o build falhar com a mensagem do lexer, nomeando o arquivo. Um leitor pode ser `async`, como seria um que chama um compilador em outro processo.

### Palavras e suas partes

Cada trecho de texto entre espaços é testado inteiro primeiro, sem as aspas, vírgulas, ponto e vírgulas e chaves em volta dele, como um atributo `class` separa as classes dele, então `w-[calc(100%-2rem)]`, `!mt-0`, `@lg:flex` e `café` são encontrados. Senão, uma palavra é uma sequência dos caracteres que um nome de classe costuma ter: letras, dígitos, `_`, `-`, `:`, `.` e `/`. Cada source então diz quais palavras de classe são classes dele, e cada source recebe só as palavras que reivindicou. Um source `css("./src/widgets.css")` reivindica as classes que `widgets.css` define; o `@codenhub/styles` reivindica as próprias classes e os utilitários que conhece.

Uma palavra que nenhum source reivindica é lida de novo, pelas partes:

- **Em volta de cada dois-pontos.** O `active: true` de um hash Ruby numa view encontra `active`.
- **Em volta de cada ponto e cada barra.** Uma palavra como `px-1.5` ou `w-1/2` continua inteira quando um source a reivindica, então um ponto dentro de uma classe nunca é confundido com pontuação.
- **Um ponto ou uma barra em qualquer das pontas é descartado primeiro**, já que nenhuma classe começa ou termina com um.

Como nada é executado, duas coisas decorrem disso:

- **Uma classe montada em tempo de execução nunca é encontrada.** `` `btn-${size}` `` nomeia `btn-` e `size`, não `btn-lg`. Escreva cada nome inteiro numa string em algum lugar dos seus arquivos, mesmo numa tabela de consulta: `const sizes = { lg: "btn-lg", sm: "btn-sm" }`, ou nomeie-os no `keep`. O build avisa quando vê um código assim, como [abaixo](#nomes-montados-em-tempo-de-execução).
- **Uma string que só parece uma classe mantém a regra dela.** Um rótulo `"card"` mantém `.card` quando um source a define. O custo são algumas regras a mais, nunca uma faltando.

## Nomes montados em tempo de execução

Mais cedo ou mais tarde, um projeto acaba montando um nome de classe a partir de partes. O `frisket` percebe onde o código monta um nome de classe a partir de um começo e de algo que só se sabe em tempo de execução: um template literal, como `` `btn-${size}` ``; uma string com algo somado, como `"btn-" + size`; ou código de template dentro do valor de um atributo, como `class="btn-{{ size }}"` ou o `class="btn-{size}"` do Svelte. O começo precisa encostar no código e terminar em `-`, `_` ou `:`, então `` `card ${extra}` `` não conta.

Quando as classes de uma folha de estilos `css(file)` que começam com ele perderam as regras, porque nenhum arquivo as escreve inteiras, o build imprime um aviso nomeando o arquivo, as classes e a entrada de [`keep`](configuration.md#keep) que as traz de volta:

```text
frisket: src/Button.tsx builds class names that start with "btn-" at runtime, and no file writes .btn-lg, .btn-sm whole, so their rules were dropped. If the code can build them, add them to keep, as ".btn-{lg,sm}".
```

O comando o imprime no stderr e o devolve entre as `notices` do `build()`, o plugin de Vite o registra uma vez, e o plugin de PostCSS o adiciona uma vez aos avisos do resultado dele. Passando de oito classes, ele nomeia três, coloca essas na entrada de `keep` e dá um padrão com a contagem, para adicionar só quando o código puder montar qualquer uma delas. Com o Bootstrap e um componente que escreve `` `btn btn-${variant}` ``:

```text
frisket: src/Button.js builds class names that start with "btn-" at runtime, and no file writes 26 classes, as .btn-check, .btn-close, .btn-close-white whole, so their rules were dropped. If the code builds some of them, add those to keep, as ".btn-{check,close,close-white}"; the pattern /^btn-/ keeps all 26, so add it only if the code can build any of them.
```

Quando os arquivos montam nomes a partir de começos que se sobrepõem, como `d-` e `d-md-`, um único aviso nomeia o começo mais curto e todas as classes sob ele, em vez de um aviso para cada um. O aviso some quando nenhuma classe de que ele trata é descartada, então mantenha o padrão, ou cada uma dessas classes, não só os exemplos que um aviso longo nomeia; manter só as que o código monta deixa o aviso nomeando o resto, o que pode ser ignorado com segurança depois que você as conferiu. O `frisket` não consegue dizer quais das classes o código monta, então nomeia todas; liste só as que ele pode montar. Ele não diz nada sobre as classes do source de um pacote, já que um source só escreve as classes sobre as quais é consultado.

Uma biblioteca de componentes que monta os nomes dela dentro do `node_modules`, como o `<Button variant="primary">` do react-bootstrap monta `btn-primary`, não recebe aviso, já que o `frisket` nunca lê esse código; [Bibliotecas de componentes](frameworks/bootstrap.md#bibliotecas-de-componentes) mostra o que manter.

## Classes que um framework adiciona

Alguns frameworks adicionam classes a partir do próprio código, que fica no `node_modules`, num pacote Python instalado, numa gem ou numa pasta `vendor`, então o `frisket` nunca vê os nomes e nenhum aviso diz isso. Nomeie no [`keep`](configuration.md#keep) as que a sua folha de estilos estiliza:

- **Os formulários do Angular** adicionam `ng-valid`, `ng-invalid`, `ng-pending`, `ng-pristine`, `ng-dirty`, `ng-touched` e `ng-untouched` a cada controle e ao formulário dele, e `ng-submitted` a um formulário enviado: `".ng-{valid,invalid,pending,pristine,dirty,touched,untouched,submitted}"`.
- **O `<RouterLink>` do Vue Router**, e o `<NuxtLink>` do Nuxt, adicionam `router-link-active` a um link cuja rota é a atual ou a contém, e `router-link-exact-active` a um link para a própria rota atual: `".router-link-{active,exact-active}"`. Um link que define `active-class` ou `exact-active-class` escreve os próprios nomes, que são encontrados.
- **Os formulários do Django** colocam `errorlist` numa lista de erros, com `nonfield` ao lado para os erros do formulário inteiro e `nonform` para os de um formset, e `helptext` no texto de ajuda de um campo: `".errorlist"`, `".nonfield"`, `".nonform"`, `".helptext"`.
- **O Rails** envolve um campo de formulário com erros em `<div class="field_with_errors">`: `".field_with_errors"`.
- **O htmx** adiciona `htmx-request` enquanto uma requisição roda, e `htmx-swapping`, `htmx-settling` e `htmx-added` enquanto troca o conteúdo novo: `".htmx-{request,swapping,settling,added}"`. O `htmx-indicator` é você quem escreve, então ele é encontrado.

O `$users->links()` do Laravel renderiza a paginação dele a partir de views em `vendor/laravel/framework`, que o `.gitignore` de um projeto Laravel deixa de fora, então as classes delas não são lidas. Nomeie no `content` a view que as suas páginas usam, como `"vendor/laravel/framework/src/Illuminate/Pagination/resources/views/tailwind.blade.php"` para a padrão, ou `bootstrap-5.blade.php`, na mesma pasta, depois de `Paginator::useBootstrapFive()`. Ou rode `php artisan vendor:publish --tag=laravel-pagination`, que copia as views para `resources/views/vendor/pagination`, onde elas são lidas como as suas.

## As rotas leem arquivos diferentes

O comando lê só o que você nomeia, ou o projeto inteiro quando você não nomeia nada. Os plugins leem o projeto inteiro e deixam você nomear mais.

### O comando

O `frisket build` lê os arquivos que as entradas de `--content` dele e o `content` da configuração nomeiam, menos os que uma entrada `!` deixa de fora, e nada mais. Uma entrada que não corresponde a nenhum arquivo, ou um arquivo que ele não consegue ler, faz o build falhar, nomeando-o.

Sem nenhuma entrada de nenhum dos dois, ou só com entradas `!`, ele lê o projeto: todos os arquivos sob a pasta em que roda, deixando de fora os mesmos arquivos que [os plugins](#os-plugins) deixam, e também a própria saída e o próprio relatório. O relatório nomeia cada seletor que o build removeu, então lê-lo manteria todos eles. Como o plugin de PostCSS, ele não conhece nenhuma saída de build além da própria: ignore a sua no `.gitignore`, como o `STATIC_ROOT` do Django, ou as classes dela mantêm as regras. Um arquivo ou uma pasta que ele não consegue ler interrompe o build do mesmo jeito, nomeando-o. Nomeie qualquer arquivo e o comando lê só o que você nomeou, então uma configuração que lista os templates dela lê os mesmos arquivos de sempre. O `frisket why` e o `frisket check` leem o que o `build` lê.

### Os plugins

O `frisket/vite` lê todos os arquivos sob a raiz do Vite, e o `frisket/postcss` todos os arquivos sob o diretório de trabalho, cada um do mesmo jeito. Eles deixam de fora:

- **O que o `.gitignore` exclui**, com as regras do próprio git: o `.gitignore` da raiz, o de cada pasta abaixo dela e o de cada pasta acima dela até a que contém o `.git`, cada um relativo à própria pasta; a última linha que casa vence, e um arquivo mais fundo sobrepõe um mais acima. A raiz em si é sempre lida, mesmo quando um `.gitignore` acima dela ignora a pasta dela. O `.git/info/exclude` e o seu arquivo global de exclusões não são lidos, então um build escreve a mesma folha de estilos em qualquer máquina. A comparação diferencia maiúsculas de minúsculas em todo lugar.
- **`node_modules` e `.git`**, em qualquer profundidade.
- **Folhas de estilos**: `.css`, `.less`, `.sass`, `.scss`, `.styl`, `.stylus`, `.pcss`, `.postcss` e `.sss`. O valor de uma propriedade também é uma palavra, e `border: 1px solid` manteria uma regra `.solid`. O bloco `<style>` de um arquivo Vue ou Svelte é ignorado pelo mesmo motivo. Com o [`dropUnreferenced`](configuration.md#dropunreferenced), os dois também são lidos, em busca das custom properties e dos nomes de animação e de fonte que eles mencionam, nunca em busca de classes.
- **Arquivos binários**: um arquivo com um byte NUL nos primeiros 8.000 bytes, a menos que comece com uma marca de ordem de bytes UTF-16. Só esses bytes são lidos, então um vídeo em `public/` não custa nada.
- **Só no Vite, a saída do build e o cache**: `build.outDir` (e o de cada ambiente, no Vite 6 e mais recentes), a pasta de cache do Vite e a do próprio plugin. O plugin de PostCSS não tem como saber qual é a sua saída de build, então só a deixa de fora quando o `.gitignore` deixa. Ignore a sua saída de build, ou as classes dela mantêm as regras.

Um link para um arquivo é lido; um link para uma pasta não é seguido, então um ciclo de links não tem como travar a leitura. Um arquivo ou uma pasta que o plugin não consegue ler interrompe o build, nomeando-o, em vez de entregar uma folha de estilos sem as classes dela. A mensagem diz para corrigir as permissões ou adicioná-lo ao `.gitignore`.

O `content` acrescenta arquivos por cima. Um arquivo que ele nomeia é lido seja o que for que digam as regras acima, inclusive uma folha de estilos ou um arquivo que o `.gitignore` exclui. Uma entrada que começa com `!`, como `!**/*.stories.*`, deixa arquivos de fora, para arquivos que um projeto versiona e que nenhuma página usa, como stories e testes; [Deixando arquivos de fora](configuration.md#deixando-arquivos-de-fora) traz as regras.

## Cópias são ignoradas

Uma cópia de um arquivo que um source entrega nomeia todas as classes que esse source tem, então lê-la manteria todas. O `collectstatic` do Django, por exemplo, copia as folhas de estilos de cada pacote para uma pasta de arquivos estáticos para a qual é fácil apontar o `--content`. Todas as rotas ignoram dois tipos de cópia:

- **Um arquivo que o `frisket build` escreveu**, reconhecido pelo comentário com que começa, `/*! frisket */`. Ler a saída do último build manteria as classes do último build para sempre. O comando também nunca lê o próprio `--output`, seja qual for o glob que o alcance.
- **Um arquivo que um source reconhece como dele**, pelo `isCopy` do source. O `css(file)` reconhece um arquivo cujo texto é exatamente o da folha de estilos; o `@codenhub/styles` reconhece as folhas de estilos e as tabelas dele.

Uma cópia que um source não reconhece, como uma folha de estilos que você editou depois de copiar, é lida como qualquer outro arquivo.

## A seguir

[O comando](command.md) põe isso em prática: o `frisket build`, as opções dele e o que ele escreve.
