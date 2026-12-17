---
title: Configuração
description: O arquivo de configuração, os sources, content, keep, languages e output que ele lista, e css(file) para uma folha de estilos sua.
order: 1
source: d43501ad22e068ceffaae711e5bd47b0a520757c
---

# Configuração

Todas as rotas leem a mesma configuração: quais sources participam e, opcionalmente, quais arquivos extras ler em busca de classes. Esta página cobre onde ela fica, o que ela guarda e como uma folha de estilos sua vira um source. Nada participa só por estar instalado; um build escreve apenas para os sources que você lista. O `frisket` não sai procurando serviço.

## O arquivo de configuração

O comando lê o primeiro que encontrar entre `frisket.config.js`, `frisket.config.mjs`, `frisket.config.ts` e `frisket.config.mts` na pasta em que você o roda, ou o arquivo que `--config` nomeia. O arquivo é um módulo ES cujo export padrão é a configuração:

```js
// frisket.config.mjs
export default {
  sources: ["./src/widgets.css"],
  content: ["../shared/templates/**/*.html"],
};
```

Use a extensão `.mjs`, a menos que o seu `package.json` defina `"type": "module"`, caso em que `.js` também funciona. O Node.js o carrega, então ele pode importar qualquer coisa que o seu projeto possa: o source de um pacote, uma família de ícones, um helper seu. Um arquivo que falha ao carregar interrompe o build com `cannot load frisket.config.mjs:` e o motivo dado pelo próprio Node.js.

Uma configuração em TypeScript, `frisket.config.ts` ou `.mts`, carrega do mesmo jeito: o Node.js remove os tipos dela e roda o resto, como faz com qualquer arquivo `.ts` a partir do Node.js 23.6. O Node.js só remove tipos, então o arquivo não pode usar o que o TypeScript compila para código, como um `enum` ou um `namespace`. Envolva a configuração em `defineConfig` para o seu editor conferir e completar as chaves dela, num arquivo `.ts` ou `.mjs`, tanto faz:

```ts
// frisket.config.ts
import { defineConfig } from "frisket";

export default defineConfig({
  sources: ["./src/widgets.css"],
  content: ["templates/**/*.html"],
});
```

`defineConfig` devolve a configuração como a recebeu; ele não muda nada em tempo de execução. O Vite exporta um `defineConfig` próprio, então, num arquivo que precisa dos dois, importe um deles com outro nome, como em `import { defineConfig as frisketConfig } from "frisket"`.

Sem um editor de olho, o próprio build confere as chaves. Uma chave que o `frisket` não conhece interrompe todas as rotas, em vez de ser ignorada: do contrário, `keeps: [".show"]` não manteria nada, e o primeiro sinal seria um dropdown que nunca abre. A mensagem nomeia a chave e, quando há uma parecida, a chave que você provavelmente quis dizer:

```text
frisket.config.mjs: unknown key "keeps"; did you mean "keep"?
```

Os plugins recebem o mesmo objeto como argumento. Mantenha-o no arquivo de configuração e importe-o, para que o comando e o plugin nunca discordem:

```js
// vite.config.mjs
import frisket from "frisket/vite";
import { defineConfig } from "vite";

import config from "./frisket.config.mjs";

export default defineConfig({ plugins: [frisket(config)] });
```

Ou escreva-o inline, como em `frisket({ sources: ["./src/widgets.css"] })`. Um projeto que só usa um plugin não precisa de arquivo de configuração nenhum.

Para o comando, o arquivo também pode exportar uma lista de configurações, uma para cada folha de estilos a escrever, como mostra [Várias folhas de estilos](#várias-folhas-de-estilos).

## `sources`

`sources` lista as entradas, na ordem em que o CSS delas é escrito: uma folha de estilos pelo caminho dela, ou o source de um pacote. O comando e os plugins podem passar sem ela, como explica [Sem nenhum source](#sem-nenhum-source); o `build()`, o `frisket/browser` e cada configuração de uma [lista](#várias-folhas-de-estilos) precisam de pelo menos um.

```js
import icons from "@codenhub/icons/frisket";
import lucide from "@codenhub/icons/data/lucide";
import styles from "@codenhub/styles/frisket";

export default {
  sources: [styles(), icons({ defaultPrefix: "lucide", families: [lucide] }), "./src/app.css"],
};
```

O source de cada pacote recebe as opções do próprio pacote: `styles()` recebe `aesthetics`, e `icons()` recebe `families`, `defaultPrefix`, `prefix`, `strokeWidth`, `injectBase` e `attribution`. A documentação desses pacotes explica cada uma; o `frisket` não passa nada para eles e não conhece nenhum desses nomes.

A ordem só importa onde o CSS cai num arquivo só, como na folha de estilos que o comando escreve. Os pacotes deste repositório escrevem em camadas de cascata, então a ordem deles no arquivo não muda o peso de nenhuma regra. Uma folha de estilos sua que não usa camadas vence as regras em camadas, seja qual for o lugar dela, e, entre as regras sem camada, a que vem depois vence, como em qualquer CSS.

Uma palavra que dois sources reivindicam como classe vai para os dois, então cada um escreve as suas regras para ela.

### Sem nenhum source

Com `sources` ausente ou vazio, as folhas de estilos do seu próprio projeto são reduzidas, e as dos pacotes ficam como estão.

- **O comando** reduz cada folha de estilos nomeada na linha de comando dele, como em `frisket build src/app.css`, e mantém os imports delas. Com [`bundle`](#bundle), ele também reduz cada arquivo `.css` que esses imports alcançam por um caminho, como `./base.css`, fora do `node_modules`, bem onde estava o import dele, e a cada build, então o `--watch` pega um import novo. A folha de estilos de um pacote, importada pelo nome dele, como `bootstrap`, é escrita inteira, mesmo quando um workspace a vincula a partir de outra pasta. Também sem nenhuma folha de estilos nomeada, ele faz o build de cada folha de estilos do projeto que as suas páginas vinculam, na pasta que `-o` nomeia, como mostra [O comando](command.md), e falha, nomeando a folha de estilos a passar e o `--bundle`, quando nenhuma página vincula uma.
- **Os plugins** listam cada arquivo `.css` do projeto quando iniciam, sob a raiz do Vite, ou sob o diretório de trabalho no caso do PostCSS, e reduzem cada um que um import alcança, ou que o PostCSS processa, bem onde ele estava. O plugin do Vite deixa de fora dessa lista a saída do build e a pasta de cache do Vite, então nunca lista uma folha de estilos que um build escreveu. Uma folha de estilos Sass, Less ou Stylus não está entre eles, já que só arquivos `.css` são listados por você: ela vai inteira até você listá-la em `sources`, como mostra [Uma folha de estilos Sass, Less ou Stylus](#uma-folha-de-estilos-sass-less-ou-stylus). Um arquivo `.css` que nada alcança fica como está, sem aviso. Uma folha de estilos que você adiciona enquanto o servidor de desenvolvimento roda vai inteira até você reiniciá-lo. Quando o build não reduziu nenhuma, o plugin diz isso numa linha, como mostra [Solução de problemas](troubleshooting.md#um-build-diz-que-nada-foi-reduzido).

A folha de estilos de um pacote só é reduzida depois que você a lista. As classes dela muitas vezes são escritas pelos próprios scripts do pacote dentro do `node_modules`, que nenhuma rota lê, como as de um seletor de datas, então reduzi-la sem você pedir quebraria os widgets dele no primeiro build.

## `content`

`content` lista arquivos extras a ler em busca de classes, como caminhos ou globs. Ele é para o `frisket` o que o `@source` é para o Tailwind CSS: onde procurar nomes de classe. `sources`, apesar do nome, é outra coisa: as folhas de estilos e os pacotes a partir dos quais escrever CSS. Ele é opcional, e o que ele acrescenta depende da rota:

- **O comando** lê só os arquivos que o `content` e a opção `--content` dele nomeiam. Sem nenhuma entrada de nenhum dos dois, ou só com entradas `!`, ele lê o projeto, como fazem os plugins, a partir da pasta em que roda. Nomear arquivos substitui essa varredura em vez de se somar a ela.
- **Os plugins** já leem todos os arquivos do projeto: sob a raiz do Vite, ou sob o diretório de trabalho no caso do PostCSS. O `content` acrescenta arquivos de fora dele, como uma pasta de templates compartilhada por vários apps num monorepo, ou uma biblioteca de componentes vinculada a partir de outra pasta.

```js
export default {
  sources: [css("./src/widgets.css")],
  content: ["../shared/templates/**/*.html", "node_modules/@acme/ui/dist/**/*.js"],
};
```

Uma entrada é, antes de tudo, um caminho literal: um arquivo cujo nome parece um glob, como um arquivo de rota chamado `[slug].astro`, é lido como esse arquivo quando ele existe. Do contrário, ela é um glob, em que `*` casa dentro de uma pasta e `**` atravessa pastas. Um curinga nunca entra no `node_modules`, a menos que a entrada nomeie essa pasta, como faz a segunda entrada acima, já que as páginas de demonstração de uma dependência manteriam classes que as suas páginas nunca usam.

Uma entrada é lida em relação à pasta em que o comando roda ou, para os plugins, em relação à raiz do Vite ou ao diretório de trabalho. Uma entrada que não corresponde a nenhum arquivo interrompe o build ou a inicialização do servidor, nomeando a entrada, em vez de entregar uma folha de estilos sem as classes dela. [Solução de problemas](troubleshooting.md#uma-entrada-de-content-não-corresponde-a-nenhum-arquivo) traz cada motivo que ela dá e a correção dele.

### Deixando arquivos de fora

Uma entrada que começa com `!` deixa de fora todos os arquivos que o glob dela casa, em todas as rotas: os arquivos que os plugins encontram no projeto e os arquivos que as outras entradas nomeiam. Stories, testes e fixtures nomeiam classes que nenhuma página usa, e as regras delas são entregues até que eles fiquem de fora. Uma story existe para mostrar todas as variantes, que é exatamente o que um redutor não deveria contar:

```js
export default {
  sources: ["./src/app.css"],
  content: ["!**/*.stories.*", "!**/*.{test,spec}.*", "!src/fixtures/**"],
};
```

O glob é comparado com o caminho de cada arquivo a partir da pasta da qual as entradas são lidas, então `!src/fixtures/**` deixa de fora essa pasta do projeto, e `!**/*.stories.*`, todas as stories dele. A ordem das entradas não importa, e nenhuma entrada traz de volta um arquivo que uma entrada `!` deixa de fora. `*` e `**` não casam um nome que começa com ponto, como nas outras entradas.

Uma entrada `!` não nomeia nenhum arquivo a ler, então, só com entradas `!`, o comando lê o projeto, como os plugins, e deixa de fora os arquivos que casam com elas. Uma entrada cujos arquivos uma entrada `!` deixa todos de fora falha, nomeando-a, assim como uma entrada `!` que nomeia uma pasta, já que um glob nomeia arquivos: escreva `!stories/**`, não `!stories`. Uma entrada `!` que não corresponde a nenhum arquivo não tem problema, então um mesmo arquivo de configuração serve a projetos que ainda não têm stories. Na linha de comando, coloque uma entrada `!` entre aspas simples, como em `-c '!**/*.stories.*'`, já que um Bash ou um Zsh interativo lê `!` entre aspas duplas como o histórico dele.

`content` precisa ser um array de strings, e nenhuma delas pode ser vazia; qualquer outra coisa falha, e o erro de um plugin mostra a forma certa. Um `!` sem glob depois dele, ou um segundo `!`, também falha.

## `keep`

`keep` nomeia o que tratar como encontrado mesmo que nenhum arquivo o mostre, para markup que o `frisket` não consegue ler: um componente dentro do `node_modules`, HTML vindo de um CMS ou de um banco de dados, ou um atributo que um script de outro pacote define, como o `data-theme` de um seletor de tema. Ele é opcional, e todas as rotas o leem. São os nomes que o `frisket` aceita confiando na sua palavra.

```js
export default {
  sources: [css("./src/widgets.css")],
  keep: ["table", ".prose", "#app", "[data-theme]"],
};
```

Cada entrada é um nome, escrito como um seletor o escreve: um elemento (`table`), uma classe (`.prose`), um id (`#app`) ou um atributo (`[data-theme]`, sem valor). Um escape é lido como num seletor, então `".md\\:flex"` mantém a classe `md:flex`, e elementos e atributos ignoram maiúsculas e minúsculas. Uma entrada mantém cada regra à qual só ela faltava, então `table` mantém `table { … }`, `table td { … }` quando um arquivo mostra `td`, e todas as outras regras que um `table` ausente teria descartado. Uma classe vai para o source que a reivindica, como acontece com uma classe que um arquivo nomeia.

Para uma classe montada em tempo de execução, coloque entre chaves as partes que variam:

```js
export default {
  sources: [css("./src/widgets.css")],
  keep: [".btn-{primary,danger}", ".col-{1..12}", ".gap-{x,y}-{0..4}"],
};
```

Isso dá os dois botões, as doze colunas e dez gaps, de `gap-x-0` a `gap-y-4`. Cada nome vai para os sources exatamente como se você o tivesse escrito por extenso, então isso funciona também para sources de pacotes. Intervalos aceitam inteiros, contam em qualquer sentido, mantêm zeros à esquerda (`{03..01}`) e aceitam um passo como terceiro número, como em `".w-{100..900..100}"` ou `".w-{900..100..100}"`. Uma lista pode conter outro par de chaves, como em `".btn-{plain,tone-{1..3}}"`, e uma opção vazia, como em `".btn{,-lg}"`, dá `btn` e `btn-lg`. Escreva `"\\{"`, `"\\}"` e `"\\,"` para uma chave ou vírgula literal num nome. Chaves inacabadas ou vazias, um passo que seja zero ou não seja um número inteiro, ou mais de 10.000 nomes vindos de uma única entrada, interrompem o build e nomeiam a entrada.

Para markup escrito num lugar que você não consegue listar, como um artigo que um CMS coloca dentro de `<div class="prose">`, coloque ` *` depois do nome para manter tudo o que está dentro dele:

```js
export default {
  sources: [css("./src/widgets.css")],
  keep: [".prose *"],
};
```

Isso mantém `.prose` e cada regra em que um espaço ou um `>` vem depois dele, seja o que for que venha em seguida: `.prose h2`, `.prose > ul li` e `.prose a.footnote` ficam todas. Um `+` ou um `~` depois dele é avaliado como de costume, já que um irmão não está dentro, então `.prose + .aside` ainda precisa de um arquivo que mostre `aside`. O que vem antes dele, como `.dark` em `.dark .prose h2`, também é avaliado como de costume. Funciona também com um elemento, um id ou um atributo, como em `"article *"`, e com chaves. O source de um pacote escreve só as classes sobre as quais é consultado, então ele é consultado só sobre `prose`: nomeie por extenso ou com chaves as classes que ele escreve lá dentro, enquanto os elementos, os ids e os atributos lá dentro são mantidos para todos os sources.

Uma entrada também pode ser uma expressão regular, para nomes que um script adiciona em tempo de execução, como `.modal-backdrop` e `.collapsing` do Bootstrap:

```js
export default {
  sources: [css("./vendor/bootstrap.css")],
  keep: [/^modal-/, /^collaps/],
};
```

Um padrão é testado contra cada nome puro, sem `.`, `#` ou `[ ]`, em todos os papéis: `/^modal-/` mantém igualmente a classe `modal-open`, o id `modal-root` e o atributo `modal-x`. Ele mantém as classes de uma folha de estilos [`css(file)`](#uma-folha-de-estilos-sua-cssfile). O source de um pacote reivindica as palavras sobre as quais é consultado sem listar o que consegue escrever, então nomeie as classes dele por extenso ou com chaves. As flags `g` e `y` do padrão são ignoradas.

Uma custom property, como `"--brand"`, fica protegida do [`dropUnreferenced`](#dropunreferenced), e um padrão também protege ali cada custom property, nome de keyframes e família de fonte que ele casa. Uma palavra simples, como `"spin"`, mantém o `@keyframes` e a família de `@font-face` com esse nome, como faz a palavra num arquivo. Uma classe, como `".spin"`, não: as regras que ela mantém já mantêm os keyframes com que elas animam.

`keep` precisa ser um array desses nomes e padrões. Um seletor inteiro, como `"table td"` ou `".prose > *"`, ou um atributo com valor, como `"[data-theme=dark]"`, falha nomeando a entrada.

O comando recebe mais entradas com [`--keep`](command.md#opções), como em `frisket build --keep .show --keep ".col-{1..12}"`, e as acrescenta a esta lista. Um padrão só pode ser escrito aqui.

### Mantendo uma regra pela própria folha de estilos

Uma regra que só um script usa pode ser mantida onde ela é escrita, ao lado do motivo dela, em vez de no `keep`. A próxima pessoa que for arrumar a folha de estilos vê então por que a regra fica, antes de apagá-la como sem uso. Numa folha de estilos [`css(file)`](#uma-folha-de-estilos-sua-cssfile), coloque `/* frisket keep */` antes da regra, ou `/* frisket keep start */` e `/* frisket keep end */` em volta de várias:

```css
/* frisket keep */
.tooltip.show {
  opacity: 1;
}

/* frisket keep start */
.toast.showing {
  opacity: 0.5;
}
.toast.hiding {
  opacity: 0;
}
/* frisket keep end */
```

- `/* frisket keep */` mantém inteira a regra ou at-rule que vem depois dele, com todos os seletores da lista dela e todas as regras aninhadas nela, então ele também mantém um bloco `@media` inteiro. Só espaços em branco e outros comentários podem ficar entre o comentário e a regra.
- `/* frisket keep start */` e `/* frisket keep end */` mantêm todas as regras e at-rules entre eles, no nível em que estão: dentro de um bloco `@media` ou de uma regra, os dois ficam dentro dele. Um início sem fim mantém tudo o que vem depois dele até o fim do bloco dele, e um fim sem início não faz nada; o build continua e avisa, como mostra [Solução de problemas](troubleshooting.md#um-comentário-de-keep-não-tem-início-ou-fim).
- O texto do comentário, sem os espaços das pontas, precisa ser exatamente `frisket keep`, `frisket keep start` ou `frisket keep end`. Qualquer outro texto, como `frisket: keep` ou `FRISKET KEEP`, é um comentário comum.
- Só as folhas de estilos `css(file)` são lidas em busca desses comentários. O source de um pacote escreve o próprio CSS para as classes sobre as quais é consultado.
- O que uma regra mantida lê, as custom properties, os keyframes e as fontes dela, continua sujeito ao [`dropUnreferenced`](#dropunreferenced), como em qualquer regra que fica.
- O [`frisket why`](command.md#por-que-uma-regra-ficou-ou-saiu) nomeia o comentário e a linha dele como o motivo de a regra ter ficado. O [relatório](#report) lista o que foi removido, então uma regra mantida não aparece nele.

[Frameworks CSS](frameworks/index.md) lista, para o Bootstrap e o Bulma, os nomes que os scripts deles adicionam e que a folha de estilos do framework estiliza, e quais componentes foram testados num navegador.

## `languages`

`languages` diz como ler os arquivos cujo nome termina de certo jeito, para uma linguagem de template que o `frisket` não conhece ou lê de um jeito diferente do que você precisa. Ele é opcional, e todas as rotas o leem.

```js
export default {
  sources: [css("./src/widgets.css")],
  languages: { ".tpl": "HTML", ".dat": "words", ".pug": readPug },
};
```

Cada chave é um final de nome de arquivo, em minúsculas e com o ponto, como `".tpl"` ou `".page.tpl"`; o próprio nome de um arquivo casa com ela em qualquer caixa. Cada valor é um destes:

- **Uma linguagem que o `frisket` lê**, pelo nome dela: `HTML`, `PHP`, `Blade`, `ERB`, `EJS`, `Jinja`, `Razor`, `Mustache`, `JSP`, `Go`, `EEx`, `HEEx`, `Nunjucks`, `Twig`, `Liquid`, `Handlebars`, `Vue`, `Svelte`, `Astro`, `JavaScript`, `TypeScript`, `Markdown` ou `MDX`, escrito com essa caixa. `".tpl": "HTML"` lê um arquivo `.tpl` como HTML.
- **`"words"`**, que lê todas as palavras em todos os papéis, como [Encontrando classes](finding-classes.md#cada-arquivo-pela-linguagem-dele) descreve para um arquivo sem linguagem.
- **Um leitor seu**: uma função que recebe o texto do arquivo e o nome dele e devolve, ou resolve para, o que o arquivo mostra, como [Uma linguagem sua](finding-classes.md#uma-linguagem-sua) mostra para o Pug.

```ts
type Reader = (text: string, file: string) => ReaderResult | Promise<ReaderResult>;

interface ReaderResult {
  classes: string[]; // texto no papel de classe, como o valor de um atributo class: "btn btn-primary"
  elements: string[]; // nomes de tag, como "table"
  ids: string[]; // ids, como "main"
  attributes: string[]; // nomes de atributo, como "data-state"
}
```

Cada palavra de `classes` que um source reivindica é mantida, lida pelas partes dela como as palavras de um valor de `class` são. Os nomes de elemento são tomados em minúsculas. O `frisket` exporta os dois tipos, como em `import type { Reader } from "frisket"`.

O final mais longo que casa com o nome de um arquivo escolhe como ele é lido, seja ele seu ou um que o `frisket` conhece: com `".php": "words"`, `card.blade.php` continua sendo Blade, e `".html": "words"` toma o lugar do `.html` do próprio `frisket`.

Uma chave que não é um final, como `"tpl"` ou `".TPL"`, ou um valor que não nomeia nenhuma linguagem, falha nomeando a entrada. Um leitor que lança ou rejeita, ou que devolve qualquer coisa além de quatro listas de strings, faz o build falhar nomeando o arquivo e o final, como em `cannot read "views/page.pug" with the reader for ".pug": …`, com a mensagem do próprio leitor.

## `dropUnreferenced`

`dropUnreferenced: true` também descarta as custom properties e as regras `@property`, `@keyframes` e `@font-face` que nada lê. Ela vem desligada por padrão, e todas as rotas a leem.

```js
export default {
  sources: [css("./vendor/bootstrap.css")],
  dropUnreferenced: true,
};
```

Uma delas fica quando um arquivo do projeto a menciona, ou quando um CSS que fica a lê: `var(--brand)` ou o nome `--brand` em qualquer lugar mantém `--brand`, e a palavra `spin` mantém `@keyframes spin`, assim como um `.loader { animation: spin 1s }` mantido. O que fica também lê, por sua vez, então `--brand: var(--blue-600)` mantém `--blue-600`. As folhas de estilos e os blocos `<style>` do próprio projeto contam, para isso e não para classes, com o [`@compose`](composing.md) de uma folha de estilos contando como as regras em que ele se transforma, e o CSS de todos os sources é avaliado em conjunto, então um token que um source declara e outro lê fica.

O que lê um token pode estar fora de vista: uma folha de estilos no `node_modules`, o estilo inline de um CMS ou um nome que um script monta, como `` `--${tone}` ``. Nomeie esses no `keep`, como `"--tone-info"` ou `/^--tone-/`, um nome de keyframes ou uma família de fonte como palavra simples, como `"spin"`, ou deixe a opção desligada. Uma família de várias palavras precisa de cada uma delas, como `"fira", "code"` para `"Fira Code"`, ou de um padrão, como `/^Fira Code$/`.

Uma lista descarta só os tipos que nomeia e mantém todas as regras dos outros: `"property"` para custom properties e regras `@property`, `"keyframes"` para `@keyframes` e `"font-face"` para `@font-face`, os mesmos nomes que o [relatório](#report) dá a cada `kind`. Um projeto cujo script monta nomes de token, mas cujas animações estão todas nos arquivos dele, descarta só estes:

```js
export default {
  sources: [css("./vendor/bootstrap.css")],
  dropUnreferenced: ["keyframes", "font-face"],
};
```

Não existe `"all"`: `true` descarta todos os tipos. `dropUnreferenced` precisa ser `true`, `false` ou uma lista de pelo menos um tipo, cada um nomeado uma vez.

## `report`

`report` nomeia um arquivo JSON em que escrever o que um build removeu, e por quê, para que "cadê a minha regra?" tenha resposta. Ele é opcional, relativo à pasta em que o comando roda, à raiz do Vite ou ao diretório de trabalho no caso do PostCSS, e as pastas que faltam são criadas. O `--report` do comando toma o lugar dele.

```json
{
  "frisket": "report",
  "summary": "Dropped 2 selectors and 1 custom property.",
  "selectors": [
    { "source": "./vendor/bootstrap.css", "selector": ".modal-backdrop", "missing": [".modal-backdrop"] },
    { "source": "./vendor/bootstrap.css", "selector": "table td", "missing": ["table", "td"] }
  ],
  "unreferenced": [{ "kind": "property", "name": "--bs-gutter-y" }]
}
```

- **`selectors`** lista cada seletor removido, como a folha de estilos o escreve, com cada nome dele que nenhum arquivo mostra: uma classe como `.name`, um elemento como `name`, um id como `#name` e um atributo como `[name]`. Um seletor que nunca pode casar, como `.btn:not(.btn)`, não tem nenhum nome faltando. Uma lista de seletores perde só os seletores que não podem casar, então uma regra pode aparecer aqui e continuar de pé com o resto da lista dela. O nome a adicionar ao `keep`, ou a um arquivo, está em `missing`.
- **`unreferenced`** lista o que o [`dropUnreferenced`](#dropunreferenced) removeu, cada `kind` sendo `property`, `keyframes` ou `font-face`.

O source de um pacote, como o `@codenhub/styles`, escreve só as classes que lhe foram pedidas, então as classes que ele nunca escreveu não são listadas; as regras que o `frisket` reduz do que ele escreveu, sim. O plugin de Vite escreve o relatório de novo depois de cada rebuild no servidor de desenvolvimento, e o plugin de PostCSS depois de cada folha de estilos que ele altera. Nenhuma rota lê um relatório de volta em busca dos nomes que ele lista, onde quer que ele seja escrito. Um build substitui um relatório anterior, ou um arquivo vazio, e recusa qualquer outro, então um `report` que nomeia uma página por engano falha em vez de sobrescrevê-la. O `build()` não escreve arquivo de relatório e, em vez disso, devolve o relatório, como mostra [A partir de código](command.md#a-partir-de-código-build).

## `output`

`output` nomeia a folha de estilos que o `frisket build` escreve, relativa à pasta em que ele roda. Ela é opcional: o `--output` do comando toma o lugar dela quando é passado, e um dos dois é obrigatório. Com `content` e `output` os dois no arquivo, o comando não precisa de opção nenhuma:

```js
export default {
  sources: [css("./src/widgets.css")],
  content: ["templates/**/*.html"],
  output: "static/app.css",
};
```

```sh
npx frisket build
```

Os plugins não escrevem arquivo próprio, então ignoram `output`, e um mesmo arquivo de configuração serve a todas as rotas. O [`build()`](./command.md#a-partir-de-código-build) também não escreve arquivo, mas sem uma opção `output` própria ele usa esta, e reescreve cada caminho relativo de `url()` e `@import` para alcançar o arquivo dele a partir dali, então um script pode escrever em `output` a folha de estilos que ele devolve. O `build()` do `frisket/browser` faz o mesmo. `output` precisa ser um caminho: qualquer outra coisa, uma string vazia ou `-` falha nomeando o arquivo de configuração.

## `bundle`

`bundle: true` faz o `frisket build` seguir cada `@import` que a saída dele manteria e escrever o que ele alcança no lugar do import, seja uma folha de estilos sua ou de um pacote, para que a página vincule um único arquivo e o navegador não tenha mais nada para ir buscar. O `--bundle` do comando também a liga. Ela vem desligada por padrão, já que um projeto que entrega a saída para outra ferramenta prefere que essa ferramenta faça o bundling.

```css
/* src/app.css */
@import "./base.css";
@import "normalize.css" layer(reset);

.card {
  padding: 1rem;
}
```

```js
export default {
  sources: ["./src/app.css"],
  content: ["templates/**/*.html"],
  output: "static/app.css",
  bundle: true,
};
```

`static/app.css` passa a ter `base.css`, depois `normalize.css` dentro de `@layer reset { … }`, depois o que `app.css` manteve das próprias regras.

- **Ele só reduz o que `sources` lista.** `app.css` é reduzido, como sempre. `base.css` e `normalize.css` são escritos inteiros, já que você nunca pediu ao `frisket` para reduzi-los; liste um deles em `sources` e ele é reduzido bem onde estava o import dele. Sem `sources`, e com `app.css` nomeado na linha de comando, `base.css` também é reduzido, por ser seu, e `normalize.css` continua escrito inteiro, como explica [Sem nenhum source](#sem-nenhum-source). Os caminhos relativos deles são reescritos para alcançar os mesmos arquivos a partir da saída, como acontece com os de uma folha de estilos listada.
- **Um arquivo é resolvido como o [plugin de PostCSS](postcss.md) o resolve.** Um caminho é relativo à folha de estilos que o importa, e o nome de um pacote é procurado no `node_modules`, pelos `exports` dele com a condição `style`, depois pelo campo `style` dele. O `~` do webpack, o `npm:` do Parcel e o `pkg:` do Sass antes do nome de um pacote são descartados, então `@import "npm:bootstrap/dist/css/bootstrap.css"` alcança o arquivo que `@import "bootstrap/dist/css/bootstrap.css"` alcança.
- **As condições de um import envolvem o que ele traz**, como o navegador as aplicaria: `layer(reset)` como `@layer reset { … }`, uma media query como `@media`, `supports(…)` como `@supports`.
- **Um arquivo que dois imports alcançam entra uma vez só**, no primeiro.
- **Um import de uma URL continua sendo um `@import`**, como o `@import url("https://fonts.googleapis.com/…")` do Google Fonts, e o mesmo vale para um caminho a partir da raiz do seu site, como `/print.css`: não há arquivo em disco para escrever no lugar deles. Um navegador ainda ignora um que venha depois de uma regra, então o build falha se isso fosse acontecer; coloque-o primeiro.
- **Um import que não alcança nenhum arquivo faz o build falhar**, nomeando a folha de estilos e o import, em vez de entregar um `@import` que dá 404.
- **O [`dropUnreferenced`](#dropunreferenced) deixa inteiro um arquivo incluído no bundle**, e mantém o que quer que ele use nas folhas de estilos que você listou.
- **Os arquivos que uma regra mantida nomeia num `url()` ou num `image-set()` vão junto.** Cada fonte, ícone ou imagem é copiado para `assets/` ao lado da saída, como `static/assets/dot-1a2b3c4d.png`, e o caminho aponta para a cópia, `url(./assets/dot-1a2b3c4d.png)`, em vez de para um caminho dentro do `node_modules` de que o seu servidor nunca ouviu falar. Uma regra que a redução removeu não copia nada, e um comentário também não.
- **Uma cópia recebe o nome pelos bytes dela**: o nome do arquivo dela, depois os 8 primeiros dígitos hexadecimais do SHA-256 do que ela contém. Mude a imagem e a cópia dela ganha um nome novo, então o seu servidor pode dizer aos navegadores para guardar `assets/` em cache para sempre. O `icon.svg` de dois pacotes ganha uma cópia cada; dois arquivos com os mesmos bytes compartilham uma.
- **Um `url()` que não nomeia nenhum arquivo em disco fica como foi escrito**: uma URL `data:`, uma URL como `https://…`, um caminho a partir da raiz do seu site, como `/static/logo.png`, ou um fragmento, como `#shape`. O mesmo vale para um relativo que não alcança nenhum arquivo, com uma linha no stderr avisando, já que o seu framework pode servir esse caminho de algum lugar que o build não enxerga.
- **Uma cópia nunca substitui um arquivo em `assets/` que contenha outros bytes**, já que essa pasta pode ser sua: o build falha antes de escrever a saída, nomeando os dois. O build também nunca apaga nada de `assets/`, então as cópias das versões anteriores de uma imagem se acumulam ali; limpe-as como você limparia qualquer outra saída de build.

Os plugins ignoram `bundle`, como ignoram `output`: o Vite e um pipeline PostCSS fazem o bundle por conta própria, assets incluídos. O [`build()`](command.md#a-partir-de-código-build) não escreve arquivo, então com `bundle` ele também não copia nenhum, e cada `url()` alcança o próprio arquivo. O [`frisket/browser`](command.md#no-navegador-frisketbrowser) a recusa, já que não lê arquivo. Qualquer coisa além de `true` ou `false` falha nomeando o arquivo de configuração.

## `pages`

`pages` lista o HTML gerado que o [`frisket check`](command.md#conferindo-as-páginas-geradas) lê, como caminhos ou globs relativos à pasta em que ele roda, para que o comando não precise de `--pages`. O `--pages` só é lido para uma configuração que não nomeia `pages`. Tudo além do `check` a ignora. Ela precisa ser uma lista de strings, não vazia, já que uma vazia não conferiria página nenhuma, e cada entrada precisa corresponder a um arquivo.

```js
export default {
  sources: ["./src/widgets.css"],
  content: ["templates/**/*.html"],
  output: "static/app.css",
  pages: ["dist/**/*.html"],
};
```

## Várias folhas de estilos

Um site que entrega uma folha de estilos às páginas públicas e outra às páginas de admin precisa de duas saídas: os visitantes nunca veem as tabelas de dados do admin, e os admins vivem muito bem sem a landing page. Exporte uma lista de configurações, e o `frisket build` escreve cada uma como uma folha de estilos própria, uma de cada vez:

```js
// frisket.config.mjs
export default [
  { sources: ["./src/site.css"], content: ["templates/site/**/*.html"], output: "static/site.css" },
  { sources: ["./src/admin.css"], content: ["templates/admin/**/*.html"], output: "static/admin.css" },
];
```

`defineConfig` também recebe a lista, como em `export default defineConfig([{ … }, { … }])`.

- **Uma configuração, um arquivo.** Duas folhas de estilos nos `sources` de uma configuração são reduzidas numa saída só. Duas configurações escrevem dois arquivos, cada um reduzido para o próprio `content`. Escolha pelo que as páginas carregam, não pelo jeito como os arquivos de origem estão divididos.
- **Cada configuração nomeia o próprio `output`**, e o próprio `report` quando tem um. Duas configurações que escrevem o mesmo arquivo falham, assim como `--output` ou `--report` na linha de comando, ou uma folha de estilos passada depois de `build`, já que nenhum deles diz a qual configuração pertence. O `--content` e as outras opções valem para todas as configurações.
- **As mensagens de cada configuração trazem o lugar dela na lista**, contado a partir de 1, como em `frisket.config.mjs, config 2 has no output; each config of a list writes its own stylesheet, so name it, as in output: "dist/admin.css".` Uma configuração que o arquivo escreve errado, como uma sem `output`, interrompe o comando com `1` antes de qualquer configuração passar pelo build; uma configuração cujo build falha o interrompe com `1` depois que as configurações anteriores a ela escreveram os arquivos delas, e as que vêm depois não passam pelo build.

O `frisket why` e o `frisket check` leem todas as configurações da lista e imprimem a resposta de cada uma sob o rótulo dela. Dê a cada configuração as [`pages`](#pages) que carregam a folha de estilos dela, como `pages: ["dist/admin/**/*.html"]` para a do admin, para que o `check` teste o que a redução do admin removeu só contra as páginas de admin: uma página de admin que usa uma classe que só a redução do site removeu não é uma quebra. Os plugins recebem uma única configuração, então recusam um arquivo que exporta uma lista: passe ao plugin a configuração que é para ele, como em `frisket(configs[0])`.

## Uma folha de estilos sua: `css(file)`

Um caminho em `sources` lista uma folha de estilos comum: uma sua, ou uma de terceiros que você copiou para o projeto. Ele é a forma curta de `css(file)`, que o `frisket` exporta e pelo qual o resto destas páginas o chama. Ele reivindica cada classe que os seletores da folha de estilos nomeiam e, dadas as classes encontradas, escreve as regras que podem casar com o que os arquivos do projeto mostram.

```js
export default {
  sources: ["./src/vendor/widgets.css"],
};
```

Como uma regra é avaliada:

- Uma regra fica quando cada classe que o seletor dela exige é usada. `.card .title` precisa tanto de `card` quanto de `title`.
- Uma classe dentro de `:not()` nunca é exigida, e um dos seletores dentro de `:is()`, `:where()` ou `:has()` basta.
- Um seletor que exclui o que ele mesmo exige, como `.btn:not(.btn, .primary)`, não casa com nenhum elemento e sai, seja o que for que se use.
- Uma lista de seletores mantém só os seletores dela que podem casar, então `.a, .b` vira `.b` quando só `b` é usada. Uma lista cuja regra mantém uma regra aninhada fica inteira, já que `&` assume a especificidade da lista inteira.
- Uma regra aninhada é avaliada com o seletor da regra externa no lugar de `&`, ou na frente dela quando ela não tem `&`, como o navegador a lê. Em `.card { color: red; .title { … } &:hover { … } }`, a regra `.title` precisa tanto de `card` quanto de `title`, e sai quando `title` não é usada, enquanto o resto de `.card` fica. Uma regra externa que fica sem nenhuma declaração e sem nenhuma regra aninhada também sai. A cópia mantém o aninhamento como foi escrito.
- Um nome de elemento, id ou atributo num seletor também precisa aparecer nos arquivos do projeto, no papel dele: `table td` precisa das tags `table` e `td`, `#main` precisa de `id="main"` e `[data-state=open]` precisa de um atributo `data-state`, nunca do valor dele. Uma string mostra todos os papéis, [Encontrando classes](finding-classes.md#cada-arquivo-pela-linguagem-dele) lista o que cada tipo de arquivo mostra, e o [`keep`](#keep) nomeia o que nenhum arquivo consegue mostrar. Elementos e atributos casam sem diferenciar maiúsculas de minúsculas, então o `readOnly` do JSX mostra `[readonly]`. `el.dataset.state` e `el.dataset["state"]` mostram `data-state`, `el.readOnly` mostra `readonly` e `el.ariaDisabled` mostra `aria-disabled`, como o navegador os chama.
- `*`, `html`, `body`, `:root`, uma pseudoclasse ou um pseudoelemento como `:hover` ou `::before`, e `[open]`, que o próprio navegador define num `<details>` ou num `<dialog>` aberto, não precisam de nada. Então uma regra como `body { … }` ou `:root { … }` sempre fica, assim como `@font-face`, `@keyframes` e `@property`.
- Dentro de `@media`, `@supports`, `@layer` ou `@container`, cada regra é avaliada do mesmo jeito. Um bloco `@layer` que fica vazio permanece, porque o lugar em que uma camada aparece pela primeira vez fixa a posição dela na cascata.

`file` é lido em relação ao diretório de trabalho: onde você roda o `frisket build`, o `vite` ou o build com PostCSS. Rode-os a partir da raiz do projeto, ou o caminho vai nomear outro arquivo. Um arquivo que não pode ser lido interrompe o build com `cannot read ./src/vendor/widgets.css: ENOENT: …`.

O source acompanha as edições: ele lê a folha de estilos na primeira vez em que é consultado sobre uma classe. O plugin de Vite a lê de novo quando ela muda, e o plugin de PostCSS a cada execução, então uma edição na própria folha de estilos chega à cópia reduzida como uma edição num template. O comando a lê a cada execução.

A folha de estilos de um pacote é listada pelo caminho dela dentro do `node_modules`, como `./node_modules/bootstrap/dist/css/bootstrap.css`. `file` é um caminho, não um nome de pacote, então `bootstrap/dist/css/bootstrap.css` nomeia uma pasta `bootstrap` no projeto, e falha quando ela não existe, com uma dica quando o `node_modules` contém esse arquivo:

```text
cannot read bootstrap/dist/css/bootstrap.css; a package's stylesheet is listed by its path, as "./node_modules/bootstrap/dist/css/bootstrap.css": ENOENT: …
```

Um arquivo Sass, Less ou Stylus é listado do mesmo jeito, e só os plugins o reduzem, como explica [Uma folha de estilos Sass, Less ou Stylus](#uma-folha-de-estilos-sass-less-ou-stylus).

Um caminho em `sources` pode ser um glob, lido do jeito que o [`content`](#content) lê um. Ele lista cada folha de estilos que casa, em ordem de caminho, como um `css(file)` próprio, então `"./src/**/*.module.css"` lista todos os CSS modules em `src`. Um caminho que nomeia um arquivo existente é esse arquivo, mesmo com `[` e `]` no nome, como `./src/[slug]/page.css`. Um glob que não casa com nada interrompe o build e é nomeado, como acontece com uma entrada de `content` sem correspondência. O `css()` em si continua recebendo um único arquivo.

Escreva o próprio `css(file)`, importado de `frisket`, só para passar uma opção a ele. `css(file, { text })` recebe a folha de estilos como texto, para uma que está em memória, como num playground ou num teste. O arquivo nunca é lido e não precisa existir; ele ainda nomeia o source, os imports que um plugin substitui e o ponto de partida dos caminhos relativos da folha de estilos:

```js
css("./src/widgets.css", { text: ".card{padding:1rem}" });
```

Elementos, ids e atributos são avaliados do mesmo jeito no CSS de todos os sources, inclusive no de um pacote, depois que o source o escreve. As classes continuam cabendo a cada source avaliar, já que um pacote sabe quais das classes dele um script de fora do projeto define.

### Para onde vai o CSS dela

O source de uma folha de estilos _substitui_ a folha de estilos: onde quer que ela fosse ser entregue, a cópia reduzida é entregue no lugar.

- **O comando** escreve a cópia reduzida no único arquivo de saída dele, onde outra folha de estilos listada a importa, ou então no lugar do source em `sources`.
- **O plugin de Vite** resolve cada import do arquivo, vindo de JavaScript ou de CSS, para a cópia reduzida. Um import é identificado pelo arquivo que ele alcança, então `./vendor/widgets.css` a partir de uma pasta e `../vendor/widgets.css` a partir de outra recebem os dois a cópia, enquanto um arquivo diferente que por acaso se chame `widgets.css` fica como está.
- **O plugin de PostCSS** reduz o arquivo no lugar quando o PostCSS o processa diretamente. Ele também substitui cada `@import` que alcança o arquivo a partir de outra folha de estilos pelas regras reduzidas.

Em todas as rotas, cada caminho relativo que a folha de estilos nomeia num `@import`, num `url()`, numa string que um `image-set()` lista, como em `image-set("./a.png" 1x)`, ou no `composes: … from` de um CSS module é reescrito para continuar alcançando o mesmo arquivo a partir de onde a cópia cai. Um `url(./badge.svg)` ao lado de `widgets.css` continua encontrando `badge.svg` a partir de `static/app.css`. Uma URL `data:`, um caminho a partir da raiz como `/fonts/a.woff2`, uma URL completa como `https://…` e um caminho dentro de um comentário ficam como foram escritos.

### Uma folha de estilos Sass, Less ou Stylus

Os plugins de [Vite](vite.md#uma-folha-de-estilos-sass-less-ou-stylus) e de [PostCSS](postcss.md#uma-folha-de-estilos-sass-less-ou-stylus) reduzem uma folha de estilos que o seu build compila a partir de Sass, Less ou Stylus. Liste o próprio arquivo, pelo final `.scss`, `.sass`, `.less`, `.styl` ou `.stylus` dele:

```js
export default {
  sources: ["./src/styles.scss"],
};
```

O plugin reduz o CSS que o seu build compila a partir do arquivo, no ponto em que o build o entrega, e lê as classes dele desse CSS a cada vez que o arquivo compila. Ele nunca lê o Sass como CSS, coisa que os imports, as variáveis e o aninhamento dele não são.

- **Liste a folha de estilos que os seus scripts ou páginas importam.** Um partial que outro arquivo puxa com `@use` é compilado dentro desse arquivo, então listar o partial não reduz nada. O plugin de Vite avisa sobre isso depois de um build.
- **O `frisket build`, o `why`, o `check` e o `build()` não compilam nada**, então a recusam, nomeando as rotas que funcionam:

  ```text
  css(./src/styles.scss): the frisket command and build() compile no Sass, Less, or Stylus; list the .css file it compiles to instead, or trim it with the Vite or PostCSS plugin, which trims the CSS your build compiles from it.
  ```

  Para o comando, liste o arquivo `.css` que o pré-processador escreve, ou a folha de estilos compilada do pacote.

- **Um [`@compose`](composing.md) dentro dela** compõe as classes dos sources e as dela mesma, como num arquivo `.css`: as dela vêm do CSS que o build compilou, juntas quando uma regra nomeia duas delas, e também sob uma variante. No Vite, é listar o arquivo que dá ao `@compose` as classes dele, já que lá uma folha de estilos Sass não listada não oferece nenhuma. Nenhuma outra folha de estilos pode compor as classes dela, já que depende da ordem em que o build roda se ele já a compilou ou não.
- **Um CSS module escrito em Sass, Less ou Stylus, como `card.module.scss`, é recusado.** Deixe-o fora de `sources`, e ele vai inteiro.
- **`css(file, { text })` recebe CSS**, então recusa um desses nomes. Nomeie a folha de estilos em memória com um arquivo `.css`.
- **Com o [`dropUnreferenced`](#dropunreferenced)**, o texto do próprio arquivo conta como menções, como o de qualquer folha de estilos do projeto. Uma custom property que outra folha de estilos listada declara e que esta só lê por um nome que o Sass monta, como `var(--#{$prefix}primary)`, pode ser descartada daquela outra folha de estilos. Nomeie-a no `keep`.

Um projeto Sass que importa o CSS de um pacote pode continuar fazendo isso: com `css("./node_modules/bootstrap/dist/css/bootstrap.css")` listado, o [plugin de Vite](vite.md#como-um-import-é-substituído) substitui `@use "bootstrap/dist/css/bootstrap";` num arquivo `.scss` pela cópia reduzida.

### CSS modules

Uma folha de estilos cujo nome termina em `.module.css` é avaliada pelos arquivos que a importam, já que os nomes de classe dela são reescritos no build e só chegam à página pelo objeto que o import entrega. Liste-as como qualquer folha de estilos, normalmente com um glob:

```js
export default {
  sources: ["./src/**/*.module.css"],
};
```

Um arquivo importa um module quando tem um `import` estático dele, por um caminho relativo que o alcança, ou por qualquer outro especificador cujo último segmento seja o nome do arquivo dele, como `@/components/Button.module.css` para `Button.module.css`. Todo arquivo que o build lê conta, inclusive o de um componente Vue, Svelte ou Astro. Nesses arquivos, uma classe aparece por:

- uma propriedade do objeto importado, como `styles.primary` ou `styles["icon-only"]`;
- uma desestruturação dele, como `const { primary, ghost: g } = styles`;
- um import nomeado, como `import { primary } from "./Button.module.css"`.

Cada nome também mostra a classe cujos hifens ele escreve em camelCase, então `styles.iconOnly` mantém `.icon-only`. Uma classe que os importadores não mostram sai, mesmo quando outro arquivo a nomeia, como `ghost` num `class="ghost"` de uma página.

Qualquer outro uso do objeto mantém todas as classes do module: uma chave computada, como `styles[variant]`; o objeto passado, devolvido, espalhado ou guardado; `import * as styles`; um `import()` dinâmico ou um `require()`; um re-export; ou uma desestruturação com rest, como `const { primary, ...rest } = styles`. Um module que nenhum arquivo importa é avaliado como qualquer folha de estilos, contra o projeto inteiro.

Dentro do module:

- `composes: a b` mantém `a` e `b` do mesmo module quando a classe que os compõe fica.
- `composes: x from "./other.module.css"` mostra `x` naquele module, quando ele também está listado.
- Uma classe dentro de `:global(…)`, como em `:global(.dark) .primary`, é avaliada contra o projeto inteiro, já que o nome dela não é reescrito.
- Elementos, ids e atributos são avaliados como em qualquer folha de estilos, e o [`keep`](#keep) também mantém as classes de um module.

A cópia reduzida do plugin de Vite mantém o final `.module.css`, então o Vite continua reescrevendo os nomes de classe dela e o importador recebe o mesmo objeto. O [`frisket why`](command.md#por-que-uma-regra-ficou-ou-saiu) nomeia os arquivos que importam um module e leem a classe.

### O que ela não faz

- **Ela não escreve nenhuma variante.** Uma classe sob uma variante só é reivindicada quando a própria folha de estilos a compila: `md:card` é encontrada quando a folha de estilos tem uma regra `.md\:card`, e nunca é inventada a partir de `.card`. Um seletor não diz a qual classe uma regra pertence, então renomear uma classe dentro dele daria à variante regras que a classe simples nunca teve.
- **Os plugins não a minificam.** Eles escrevem as regras mantidas como a folha de estilos as escreveu, com comentários e espaçamento, para o seu bundler minificar. O comando minifica a saída inteira dele quando o projeto tem o `lightningcss` instalado, como explica [O que ele escreve](command.md#o-que-ele-escreve).

## A seguir

[Encontrando classes](finding-classes.md) explica como o `frisket` transforma os seus arquivos em palavras, quais palavras contam e quais arquivos cada rota lê e ignora.
