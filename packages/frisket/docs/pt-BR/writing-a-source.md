---
title: Escrevendo um source
description: A interface Source, como o frisket chama cada membro, como funciona o delivery e os helpers de CSS com que o source de um pacote escreve as regras dele.
order: 7
source: 723c2ac2acf460a0cc46bee9909572d34edb94e0
---

# Escrevendo um source

Esta página é para quem é autor de um pacote cujo CSS deve participar de um build do `frisket`. Um projeto que só usa sources pode pulá-la.

A maioria dos pacotes não precisa de source nenhum. Se o seu pacote distribui uma folha de estilos comum, um projeto a reduz, ou reduz uma cópia dela, com `css("node_modules/your-package/dist/style.css")`, e você não escreve nada, que é o source mais fácil de manter. Um source serve para regras que uma folha de estilos não consegue listar de antemão: o `@codenhub/icons` monta a regra de um ícone a partir dos dados SVG dele, e uma classe como `ic-heart/1.5` nomeia uma espessura de traço que nenhuma folha de estilos conseguiria enumerar. O `@codenhub/styles` posiciona cada utilitário entre as próprias regras numa ordem fixa, o que exige dados que uma folha de estilos não tem.

## O formato de um source

Um source é um objeto simples. O seu pacote exporta uma função que recebe as opções dele e devolve um, como faz `icons({ families: [lucide] })`, e o projeto lista o resultado em `sources`.

```js
// @acme/badges/frisket.js
import { classSelector } from "frisket/source";

const COLORS = { new: "gold", hot: "tomato", sale: "seagreen" };

export default function badges() {
  return {
    name: "@acme/badges",
    delivery: { replaces: ["@acme/badges"] },
    isClass(word) {
      return word.startsWith("badge-") && Object.hasOwn(COLORS, word.slice(6));
    },
    css(found) {
      return [...found]
        .toSorted()
        .map((name) => `${classSelector(name)}{background:${COLORS[name.slice(6)]}}`)
        .join("");
    },
  };
}
```

Um projeto com `<span class="badge-hot">` num template e `@import "@acme/badges";` na folha de estilos agora recebe `.badge-hot{background:tomato}` ali, e nada para `new` ou `sale`.

`name`, `delivery`, `isClass` e `css` são obrigatórios. O `frisket` confere se cada source tem um `name` string, um `delivery` em um dos dois formatos abaixo e as funções `isClass` e `css`, e se `css` devolve uma string. Todo o resto é seu: o `frisket` não conhece nenhuma opção, classe ou arquivo do seu pacote, e não passa nada para a sua função.

## Cada membro, e quando ele é chamado

### `name`

Uma string que nomeia o source nas mensagens, geralmente o nome do pacote. Todo erro que o seu source lança chega ao usuário com ela na frente, como `@acme/badges: …`, para quem usa saber qual dos sources falhou.

### `delivery`

Para onde vai o seu CSS. Ele tem um de dois formatos, e os plugins de [Vite](vite.md) e de [PostCSS](../postcss.md) (em inglês) implementam os dois para todo source:

- **`{ replaces: [...] }`**: o seu CSS toma o lugar de cada import listado. No Vite, cada import resolve para um arquivo com o seu CSS para ele; no PostCSS, cada `@import` vira as suas regras. O import de um pacote é reconhecido pelo nome exato, então liste cada entrypoint que você quer reduzido, como `["@acme/badges", "@acme/badges/dark"]`. Uma entrada que nomeia um arquivo que existe, como `./src/x.css`, resolvido a partir do diretório de trabalho, é reconhecida em vez disso pelo arquivo a que um import chega, que é como o `css(file)` funciona.
- **`{ module, after }`**: o seu CSS é uma folha de estilos própria, ao lado de um import que fica. O Vite a serve como o módulo virtual `module`, como `virtual:badges.css`, e a vincula em todas as páginas; um nome sem `.css` ganha a extensão, já que o Vite reconhece um módulo como CSS pela extensão. O PostCSS a anexa a cada folha de estilos que importa `after`, como `@acme/badges`, que o projeto continua importando e que você continua distribuindo como as suas regras base.

O `frisket build` escreve qualquer um dos dois tipos no único arquivo de saída dele, na posição do source em `sources`.

### `isClass(word)`

Se `word` é uma das suas classes. Ela é chamada de forma síncrona, uma vez para cada palavra distinta do projeto, e a resposta é guardada, então ela pode ler os seus dados na primeira vez que é chamada e guardá-los.

Uma palavra chega inteira, com variante e tudo: `badge-hot`, `md:badge-hot`, `hover:badge-hot` ou `badge-hot/50`. Reivindique exatamente as formas para as quais você escreve regras. Uma palavra que você não reivindica, e que nenhum outro source reivindica, é lida de novo pelas partes em volta de cada `:`, `.` e `/`, como explica [Encontrando classes](finding-classes.md#palavras-e-suas-partes), então deixar `md:badge-hot` sem reivindicar ainda encontra `badge-hot`.

Reivindique com parcimônia. Um source que reivindica toda palavra que começa com `b` recebe `button`, `body` e `break`, e escreve regras que ninguém pediu.

### `isCopy(text)` (opcional)

Se `text`, o conteúdo de um arquivo do projeto, é uma cópia de um arquivo que o seu pacote distribui. Devolva `true`, ou uma promise disso, e o `frisket` pula esse arquivo por completo. Uma cópia da sua folha de estilos inteira nomeia cada classe que você tem, então lê-la, digamos, de uma pasta do `collectstatic`, manteria todas.

Ela é consultada para cada arquivo que o `frisket` lê, antes de lê-lo atrás de palavras, até um source dizer que sim, então deixe-a barata: compare o tamanho ou um banner no início antes de comparar o texto inteiro.

### `css(found, entry)`

O CSS para `found`, o conjunto de classes que o seu source reivindicou no projeto. Ela pode devolver uma string ou uma promise de uma.

- Para um source `{ replaces }`, os plugins a chamam uma vez para cada import em `replaces`, com esse import como `entry`, então cada entrypoint ganha o próprio CSS reduzido. O `frisket build` a chama sem `entry`, e espera o CSS de tudo o que o source escreve numa folha de estilos só.
- Para um source `{ module, after }`, ela é chamada sem `entry`.
- O `found` pode estar vazio. Devolva o que um projeto vazio precisa, que podem ser as suas regras base, ou `""`.

O plugin de Vite só a chama de novo quando as classes que o seu source reivindicou mudam, então devolva o mesmo CSS para o mesmo conjunto: nada de timestamps ou ids aleatórios. Lance um `Error` com uma mensagem que diga o que corrigir; o `frisket` coloca o seu `name` na frente.

### `compose(name)` (opcional)

As regras de `name`, uma das suas classes, para um projeto que escreve `@compose name` na folha de estilos dele, como descreve [Composing classes](../composing.md) (em inglês). Devolva uma string ou uma promise de uma, ou `undefined` para uma classe que você não oferece, e o `frisket` pergunta ao próximo source.

Escreva cada regra da classe com `&` onde a classe é o sujeito, dentro da `@layer` a que ela pertence, se as suas regras usam camadas, e o `frisket` coloca a classe do projeto no lugar. Para os badges acima:

```js
compose(name) {
  return this.isClass(name) ? `&{background:${COLORS[name.slice(6)]}}` : undefined;
},
```

Com `.hot-deal { @compose badge-hot; }` na folha de estilos de um projeto, o projeto recebe `.hot-deal{background:tomato}`. O `frisket` só substitui `&` em seletores, e só confere se a resposta é uma string. Devolva todas as regras que a classe tem, os estados e as media queries dela entre elas, e nada que seja de outra classe: você sabe quais regras são da própria classe, coisa que um seletor sozinho não diz. O `name` nunca contém variante: para `@compose md:badge-hot`, o `frisket` pede `badge-hot` e envolve as suas regras como diz a sua tabela [`variants`](#variants-opcional), como faz com uma classe composta escrita sob uma variante.

Ela é chamada uma vez para cada classe que uma folha de estilos compõe, a cada build da folha de estilos. Deixe-a de fora, e o `@compose` de um projeto com as suas classes falha, nomeando a classe.

Cada classe é pedida sozinha, mesmo quando uma regra compõe várias das suas, então dê a cada classe regras que nomeiam só ela. Uma regra que precisa de duas das suas classes num mesmo elemento, como `.badge.hot`, chega a um projeto que compõe as duas como `&.hot` para uma e `.badge&` para a outra, e um elemento que tenha só a classe que compõe não casa com isso. As classes de uma folha de estilos de [`css(file)`](../composing.md#a-plain-stylesheet) (em inglês) são diferentes: o `frisket` lê o arquivo inteiro, então as classes que uma regra compõe a partir dela se compõem juntas.

### `variants` (opcional)

As variantes que a classe composta de um projeto aceita, como `md:btn-save`: o CSS de cada variante pelo nome, com `$s` para o seletor e `$b` para o corpo, a tabela que o `writeCandidate` recebe em [Camadas e variantes](#camadas-e-variantes). Forneça-a quando as suas classes aceitam variantes, para que uma classe composta a partir delas aceite as mesmas:

```js
variants: {
  md: "@media (width >= 48rem){$s{$b}}",
  hover: "$s:hover{$b}",
},
```

O `frisket` só escreve uma forma onde um arquivo do projeto a nomeia, depois da folha de estilos do projeto, na ordem da sua tabela, então uma variante posterior sobrescreve uma anterior. Essa ordem é a das propriedades como o JavaScript as enumera, o que põe um nome que é um número inteiro, como `2`, antes de todos os outros: dê uma letra a uma variante assim, como `x2`, para mantê-la no lugar. Um nome vazio, ou que contém dois-pontos ou espaço, falha, já que nenhuma classe pode ser escrita sob ele.

Quando dois sources dão CSS diferente a uma variante, uma classe escrita sob ela falha, nomeando os dois, então dê o mesmo CSS que os outros pacotes que um projeto usa junto com o seu.

## Empacotando um source

Exporte a função a partir de um entrypoint próprio, como `@acme/badges/frisket`, para que um projeto que nunca faz build com o `frisket` nunca a carregue. Depois, declare o `frisket` como peer dependency opcional, com a faixa de versões com que você testou:

```json
{
  "exports": { "./frisket": "./dist/frisket.js" },
  "peerDependencies": { "frisket": "^0.8.0" },
  "peerDependenciesMeta": { "frisket": { "optional": true } }
}
```

Como peer, o `frisket` é a cópia que o projeto instalou, então o seu source e o build compartilham um mesmo conjunto de helpers. Opcional quer dizer que um projeto que usa as suas folhas de estilos sem o `frisket` não instala nada a mais, e um gerenciador de pacotes avisa quando o `frisket` do projeto fica fora da sua faixa. A interface de source e os helpers são experimentais, então uma versão minor pode mudá-los, mesmo depois da 1.0: limite a faixa na próxima minor.

## Os helpers

O `frisket/source` exporta as peças que o próprio `frisket` usa, para que um source escreva regras do mesmo jeito que todos os outros, e o tipo `Source`. Cada uma está listada na [referência da API](../reference/source.md) (em inglês) com a assinatura completa. A configuração de um projeto nunca precisa delas, e é por isso que elas ficam separadas do próprio `frisket`.

### Lendo e reduzindo CSS

- **`parse(css)`** lê CSS numa árvore de objetos `Node`, e **`serialize(nodes)`** o escreve de volta byte a byte. **`format(nodes)`** escreve uma declaração por linha e indenta os blocos dentro de at-rules, como faz o [`frisket build --no-minify`](command.md#o-que-ele-escreve). O parser lê qualquer folha de estilos, minificada ou escrita à mão: cada bloco é uma regra, uma at-rule de agrupamento que contém regras (`@media`, `@supports`, `@layer`, `@container`, `@scope`, `@starting-style`), ou uma at-rule mantida inteira, como `@keyframes`. Uma regra aninhada fica no corpo da regra pai, onde o `purge` e o `classesOf` a leem por conta própria.
- **`purge(nodes, used)`** devolve a árvore sem as regras que não podem casar com `used`, incluindo as aninhadas, pelos critérios que [Configuração](configuration.md#uma-folha-de-estilos-sua-cssfile) lista para `css(file)`. O `used` é um `ClassSet`: um `Set`, ou qualquer objeto com um método `has(name)`.
- **`canMatch(selector, used)`** diz se um seletor pode casar, e responde que não para um que exclui o que ele mesmo exige, como `.btn:not(.btn)`, e **`classesOf(nodes)`** junta cada nome de classe que os seletores de uma árvore leem.
- **`classSelector(name)`** escreve o seletor de uma classe com escape, como `.\32 xl\:flex` para `2xl:flex`. Monte com ele todo seletor a partir de um nome de classe, já que uma classe pode conter `:`, `.` ou `/`.
- **`splitTop(text, separator)`** divide em cada separador fora de parênteses, colchetes e chaves, strings e comentários, como uma lista de seletores nas vírgulas dela.
- **`findClasses(text, known)`** produz cada classe de `known` que `text` nomeia, pelas regras de palavras com que o `frisket` lê os arquivos. Um script de build pode usá-lo para encontrar classes do mesmo jeito fora de um build.

### Camadas e variantes

O `frisket` não guarda ordem de camadas nem tabela de variantes: em quais camadas um source escreve, e o que `md:` ou `dark:` significa, cabe ao source dizer. Um source cujo CSS pode ser o primeiro a usar as camadas dele numa página declara primeiro a ordem delas, como `@layer theme,base,components,utilities;`, já que um navegador ordena as camadas na ordem em que as encontra pela primeira vez, e nomeia as subcamadas também, como `@layer utilities.families,utilities.icons;`. Nem o comando nem os plugins escrevem uma declaração de camadas.

Uma variante é um nome e o CSS em que ela envolve uma regra, onde `$s` é o seletor e `$b` o corpo, como `{ hover: "@media (hover:hover){$s:hover{$b}}", md: "@media (min-width:48rem){$s{$b}}" }`. Um texto antes de `$s`, como em `:is(:where(.group):hover $s)`, envolve cada seletor de uma lista separadamente quando o `writeCandidate` o escreve. O `@codenhub/styles` e o `@codenhub/icons` compartilham uma tabela, então uma variante significa o mesmo nos dois.

### Escrevendo regras

- **`writeRule(selector, body, template?)`** escreve `selector{body}`, ou, com o template de uma variante, a regra envolvida nele.
- **`writeCandidate(candidate, css, variants)`** escreve um candidato como `md:badge-hot` a partir das regras simples da classe dele, `.badge-hot{…}`, e de `variants`, a tabela acima: o texto antes do primeiro `:` nomeia a variante. Ele renomeia a classe em cada seletor e envolve cada regra na variante, mantendo dentro de uma at-rule de agrupamento, como um `@media` de movimento reduzido, a regra que já estava dentro dela. As regras de um candidato simples voltam inalteradas. Ele lança um `RangeError` para uma variante que falta na tabela, quando um seletor não nomeia a classe, ou para uma at-rule sem regras dentro, como `@keyframes`, à qual nenhuma variante se aplica: escreva essas uma vez, fora do candidato.
- **`insertByKey(children, keys, written)`** intercala as regras escritas, cada uma um `KeyedRule` de `key` e `css`, entre as regras da própria camada pela chave de ordenação, sem alterar `children`. O `keys` tem uma chave por filho, ou `null` para um filho cuja posição não importa. Ele lança um `RangeError` quando as contagens diferem.

Com isso, o source de badges acima ganha variantes em poucas linhas:

```js
// @acme/badges/frisket.js
import { classSelector, writeCandidate } from "frisket/source";

const COLORS = { new: "gold", hot: "tomato", sale: "seagreen" };
const VARIANTS = { hover: "@media (hover:hover){$s:hover{$b}}", md: "@media (min-width:48rem){$s{$b}}" };

// A classe que um candidato nomeia, ou "" para um prefixo que não é variante, como `class:`.
function classOf(word) {
  const colon = word.indexOf(":");

  return colon === -1 ? word : Object.hasOwn(VARIANTS, word.slice(0, colon)) ? word.slice(colon + 1) : "";
}

export default function badges() {
  return {
    name: "@acme/badges",
    delivery: { replaces: ["@acme/badges"] },
    isClass(word) {
      const name = classOf(word);

      return name.startsWith("badge-") && Object.hasOwn(COLORS, name.slice(6));
    },
    css(found) {
      return [...found]
        .toSorted()
        .map((candidate) => {
          const name = classOf(candidate);

          return writeCandidate(candidate, `${classSelector(name)}{background:${COLORS[name.slice(6)]}}`, VARIANTS);
        })
        .join("");
    },
  };
}
```

O `md:badge-hot` agora escreve `@media (min-width:48rem){.md\:badge-hot{background:tomato}}`. Um source de verdade também ordena as regras para que as de uma variante venham depois das simples, e o `insertByKey` ajuda nisso.

## A seguir

[Solução de problemas](troubleshooting.md) reúne o que dá errado num build, do lado do projeto, com cada correção.
