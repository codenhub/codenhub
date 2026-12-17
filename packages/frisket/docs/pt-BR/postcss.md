---
title: Plugin de PostCSS
description: Configuração, o lugar dele antes do postcss-import, uma folha de estilos Sass, Less ou Stylus, as regras de ordem de import que ele impõe e o que ele lê a cada execução.
order: 5
source: 5a55426b79b047536dc54ad4125d54bfc5c4eb15
---

# Plugin de PostCSS

O `frisket/postcss` é para um build que roda o PostCSS mas não o Vite, como o `postcss-cli`, um `postcss-loader` do webpack ou um framework que lê o `postcss.config.mjs`. Ele reduz uma folha de estilos que você lista com `css(file)` quando o PostCSS processa esse arquivo. Ele também coloca as regras reduzidas onde estava um `@import` que um source substitui, então a saída é CSS puro, rode ou não depois dele um plugin que coloca os imports inline.

## Configuração

```js
// postcss.config.mjs
import frisket from "frisket/postcss";
import postcssImport from "postcss-import";

import config from "./frisket.config.mjs";

export default {
  plugins: [frisket(config), postcssImport()],
};
```

O `frisket(config)` recebe o mesmo objeto que um [arquivo de configuração](configuration.md) exporta. O `postcss` 8.1.0 ou mais recente precisa estar instalado no projeto, no Node.js 24 ou mais recente.

**Ele vem antes do `postcss-import`.** O `postcss-import` coloca inline cada `@import` que consegue resolver, então, depois que ele roda, não sobra nenhum import para o `frisket` substituir, e a folha de estilos vai inteira. O próprio `postcss-import` é opcional: sem ele, os imports que o `frisket` não substitui ficam como regras `@import` para o navegador ou a próxima ferramenta carregar.

Se o seu JavaScript importa `./app.css`, liste `css("./src/app.css")` em `sources` e mantenha esse import. O plugin reduz o `src/app.css` no lugar. Com a API do PostCSS, passe o caminho do arquivo como `from` para o plugin saber qual arquivo tem em mãos.

Sem `sources`, o plugin lista cada arquivo `.css` do projeto fora do `node_modules` quando inicia, e reduz cada um que ele processa ou a que um import chega, como explica [Sem nenhum source](configuration.md#sem-nenhum-source). O CSS compilado a partir de um arquivo Sass, Less ou Stylus não está entre eles: ele passa inteiro até você listar esse arquivo, como mostra [Uma folha de estilos Sass, Less ou Stylus](#uma-folha-de-estilos-sass-less-ou-stylus). Quando o projeto não tem nenhum arquivo `.css`, o plugin adiciona um aviso a `result.warnings()`:

```text
the project holds no .css file outside node_modules, so nothing was trimmed; list the stylesheet to trim in sources.
```

A própria folha de estilos pode importar outro arquivo listado.

```css
/* src/app.css */
@import "./vendor/widgets.css";

.page {
  max-width: 60rem;
}
```

Com `css("./src/vendor/widgets.css")` entre os sources, o `@import` vira as regras de `widgets.css` que os seus arquivos usam. Liste os dois arquivos e o plugin reduz cada um uma vez, mantendo `.page` só se os seus arquivos a usarem ou se o `keep` a nomear.

### Um framework que nomeia plugins

O Next.js e o Angular recebem um plugin de PostCSS pelo nome, com opções que eles leem de JSON ou repassam como foram dadas, então uma configuração com sources não pode ser escrita ali. Nomeie o plugin com opções vazias, e ele carrega o [arquivo de configuração](configuration.md#o-arquivo-de-configuração) que o comando lê, a partir do diretório de trabalho, na primeira vez que roda:

```js
// postcss.config.mjs, no Next.js
export default {
  plugins: { "frisket/postcss": {} },
};
```

O `frisket()` sem argumento faz o mesmo em qualquer lugar. Um arquivo de configuração ausente faz o processamento da folha de estilos falhar, nomeando os arquivos procurados, e o mesmo acontece com um que exporta uma [lista de configurações](configuration.md#várias-folhas-de-estilos), que só o comando sabe processar. O `require("frisket/postcss")` devolve o próprio plugin, do jeito que o `postcss-load-config` e o build de webpack do Next.js o chamam, então ele funciona quer o host o importe, quer o carregue com `require`: o JavaScript nunca chegou a um acordo sobre um jeito só de carregar um módulo.

### Uma folha de estilos Sass, Less ou Stylus

Um build que compila Sass, Less ou Stylus roda o PostCSS no CSS compilado e nomeia o arquivo de origem como o processado, como fazem o `postcss-loader` do webpack, o Next.js e o Angular. O Turbopack, o bundler padrão do Next.js, o nomeia com um `.css` a mais, só por garantia, como `app/globals.scss.css`, e o plugin toma esse nome como o do arquivo Sass. Liste esse arquivo, e o plugin reduz o CSS compilado dele no lugar, como reduz um arquivo `.css` listado:

```js
// frisket.config.mjs
export default {
  sources: ["./src/styles.scss"],
};
```

As classes dele são lidas do CSS que cada execução entrega, nunca do Sass. O mesmo vale para as classes que o [`@compose`](composing.md#as-classes-da-sua-própria-folha-de-estilos) de uma folha de estilos Sass tira dela mesma, quer você a liste, quer não. O plugin não substitui nenhum `@import` nela, já que o pré-processador já compilou ali dentro o que o arquivo usa. Com a API do PostCSS, passe o caminho do arquivo Sass como `from`. [Configuração](configuration.md#uma-folha-de-estilos-sass-less-ou-stylus) lista o que vale em todas as rotas.

## Quais imports ele substitui

- **O import de um pacote**, pelo nome exato: `@import "@codenhub/styles";` é substituído, `@import "@codenhub/styles/tw";` não, a menos que o source também o liste. Tanto `@import "…"` quanto `@import url("…")` contam, assim como o `~` do webpack, como em `@import "~@codenhub/styles"`, o `npm:` do Parcel, como em `@import "npm:@codenhub/styles"`, e o `pkg:` do Sass, como em `@import "pkg:@codenhub/styles"`.
- **O import de uma folha de estilos**, pelo arquivo a que ele chega a partir da folha de estilos que importa, seja qual for a grafia. Com `"./node_modules/bootstrap/dist/css/bootstrap.css"` em `sources`, cada um destes é substituído:

  ```css
  @import "bootstrap/dist/css/bootstrap.css";
  @import "bootstrap/dist/css/bootstrap"; /* .css é acrescentado a um caminho que não o tem */
  @import url("bootstrap/dist/css/bootstrap.css");
  @import "~bootstrap/dist/css/bootstrap.css";
  @import "npm:bootstrap/dist/css/bootstrap.css"; /* o prefixo do Parcel */
  @import "bootstrap"; /* a folha de estilos do próprio pacote */
  ```

  Um pacote é encontrado como o Node.js o encontra, no `node_modules` mais próximo acima da folha de estilos que importa, e também por um link do pnpm. O nome dele sozinho chega ao arquivo que o `exports` dele dá sob a condição `style`, senão ao do campo `style` dele, como o `postcss-import` e o `css-loader` do webpack o leem. Um caminho relativo ou absoluto, como `./vendor/widgets.css` ou `../vendor/widgets`, chega ao arquivo dele do mesmo jeito, com `.css` acrescentado quando o caminho não tem um arquivo assim. Qualquer outro arquivo fica como está, mesmo um chamado `widgets.css` em outro lugar, ou o `bootstrap.min.css` ao lado do `bootstrap.css` listado.

- **A partir do Sass, liste o arquivo Sass, ou importe CSS puro.** O Sass compila para dentro uma folha de estilos que carrega por `@use`, `@forward` ou um `@import` sem `.css` antes de o PostCSS rodar, incluindo uma URL `pkg:` do Sass como `@use "pkg:bootstrap/dist/css/bootstrap"`, então não sobra import para substituir: com só o `bootstrap.css` listado, a folha de estilos inteira vai sem aviso nenhum. Liste em vez disso o seu próprio arquivo Sass, como `css("./src/styles.scss")`, e o plugin reduz tudo o que foi compilado dentro dele, as regras do Bootstrap junto com as suas, como descreve [Uma folha de estilos Sass, Less ou Stylus](#uma-folha-de-estilos-sass-less-ou-stylus). Para continuar listando o `bootstrap.css`, escreva um `@import` com `.css`, que o Sass deixa como está escrito para o plugin: `@import "bootstrap/dist/css/bootstrap.css"`, ou `@import "pkg:bootstrap/dist/css/bootstrap.css"`, que chega ao arquivo a que o importer de pacotes do Sass chegaria.

O import de uma folha de estilos listada pode trazer condições, e as regras reduzidas caem dentro dos blocos que elas nomeiam, como um navegador as aplica ao arquivo que importa. `@import "./vendor/widgets.css" layer(vendor) print;` vira `@media print { @layer vendor { … } }`: `@media` por fora, depois `@supports`, depois `@layer`, aninhados do jeito que o `postcss-import` os aninha. Uma camada que a folha de estilos declara cai dentro de `vendor`, como `vendor.base`, que é o que o seu navegador também faz com o import nativo.

Os caminhos relativos de `@import` e `url()` das regras reduzidas continuam chegando aos mesmos arquivos, reescritos a partir da pasta da folha de estilos que importa. Para isso, o PostCSS precisa saber qual arquivo está processando, o que todo bundler informa a ele; com a API do PostCSS, passe `from`.

Quando você ativa os source maps no PostCSS, por exemplo com `map: { inline: false }` no `process()`, as regras e declarações de `css("./src/widgets.css")` apontam para as linhas e colunas originais delas em `src/widgets.css`. Uma regra produzida por `@compose` aponta para a regra que pediu por ela. É o PostCSS que decide se o map inclui a folha de estilos original. Sources que geram CSS a partir de código não têm folha de estilos original para mapear.

Diferente do [comando](command.md) e do [plugin de Vite](vite.md), este plugin não diz quanto de cada folha de estilos manteve: o PostCSS só dá a um plugin avisos para se expressar, que ferramentas como o Next.js mostram como problemas a corrigir, e uma folha de estilos menor não é problema nenhum. Para ver os números, rode o comando com a mesma configuração. Ele só lê os arquivos que você nomeia e precisa de um arquivo para escrever, então nomeie os arquivos em que o seu markup vive e uma saída fora dos arquivos do projeto:

```sh
npx frisket build -c "src/**/*.{html,js,jsx,ts,tsx}" -o node_modules/.cache/frisket/figures.css
```

O comando minifica com o Lightning CSS quando ele está instalado, então os números dele são os tamanhos minificados, próximos do que o seu build entrega, mas não iguais.

Um source com uma folha de estilos própria, como o `@codenhub/icons`, tem o CSS dele anexado ao fim de cada folha de estilos que importa o import que ele acompanha, ali o `@codenhub/icons`. Importe-o a partir de uma folha de estilos só, e o CSS dele chega uma vez só.

Uma folha de estilos não listada que não importa nada que um source substitua ou acompanhe dispensa a varredura do projeto. A sua folha de estilos global pode ser reduzida enquanto o CSS module de um componente fica inteiro; liste o module também, e ele mantém as classes que os arquivos que o importam leem, como explica [CSS modules](configuration.md#css-modules).

## As regras de ordem de import

Um import substituído vira regras, e o CSS ignora um `@import` que vem depois de uma regra, tanto nos navegadores quanto no `postcss-import`. Então o plugin para o build em vez de deixar um import sumir em silêncio. Estes falham:

**Um `@import` depois de um substituído.**

```css
@import "@codenhub/styles";
@import "./theme.css";
```

```text
frisket/postcss: @import "./theme.css" follows @import "@codenhub/styles", which frisket replaces with rules, and an @import after a rule is ignored; move it above @import "@codenhub/styles".
```

Mova o outro import para cima do substituído. Para o `@codenhub/styles` e o `@codenhub/icons`, isso não muda nada: as regras deles ficam em camadas de cascata, então o lugar delas no arquivo não muda qual regra vence. Dois imports substituídos podem vir um depois do outro, e qualquer import pode vir antes deles.

Isso pega também o import que um source acompanha, já que ele continua sendo um `@import`. Um projeto com os dois pacotes importa o `@codenhub/icons` primeiro:

```css
@import "@codenhub/icons";
@import "@codenhub/styles";
```

**O import de um pacote com condições.**

```css
@import "@codenhub/styles" layer(vendor);
```

```text
frisket/postcss: @import "@codenhub/styles" has conditions (layer(vendor)), which frisket cannot keep; import it plainly.
```

O source de um pacote ordena as próprias camadas, e envolver as regras dele em `layer(vendor)` as aninharia sob as suas e mudaria qual regra vence, então o plugin recusa. Tire a condição. Uma folha de estilos listada aceita as condições dela, como acima.

**Condições em volta de uma folha de estilos que mantém um `@import`.**

```css
@import "./vendor/widgets.css" layer(vendor); /* e o widgets.css começa com @import "./reset.css"; */
```

```text
frisket/postcss: @import "./vendor/widgets.css" has conditions (layer(vendor)), which frisket cannot write around the @import "./vendor/reset.css" it holds; import it plainly.
```

Um `@import` dentro de `@layer vendor { … }` é ignorado, então o plugin recusa em vez de descartar o `reset.css` em silêncio. Importe-a sem condições, ou importe você mesmo o `reset.css`, acima dela, com as mesmas condições.

Cada erro aponta para a linha do import, como o PostCSS relata um erro de sintaxe.

## O que ele lê, e quando

O plugin lê todos os arquivos sob o diretório de trabalho, pelas regras de [Encontrando classes](finding-classes.md#os-plugins), e os arquivos que o `content` nomeia, cada entrada lida em relação ao diretório de trabalho. Rode o build a partir da raiz do projeto: até onde o plugin sabe, o diretório de trabalho é o projeto.

A cada execução, e para cada folha de estilos que o plugin altera, ele lista de novo os arquivos do projeto, mas só lê os que mudaram desde a última leitura, pelo tamanho e pela data de modificação, e os arquivos criados desde então. Um arquivo alterado nos dois segundos antes de o plugin lê-lo é lido mais uma vez na próxima execução, já que o relógio de um sistema de arquivos pode não registrar uma segunda edição tão rápida. Quando uma folha de estilos de `css(file)` muda as classes que define, o plugin lê todos os arquivos de novo, já que são elas que decidem quais palavras são classes; uma mudança que as deixa como estavam, como uma cor nova, não lê nenhum arquivo de novo.

Ele não tem uma pasta de saída do build para deixar de fora, como o plugin de Vite tem. Se a saída do seu build está dentro do projeto e não está no `.gitignore`, as classes dela são lidas e as regras delas mantidas. Adicione-a ao `.gitignore`.

Para que um bundler em modo watch rode a folha de estilos de novo quando um template muda, o plugin informa a ele, como dependências de diretório, a pasta de cada entrada de `content` e cada pasta no topo do projeto que contém um arquivo que ele leu, como `src`. Cada outro arquivo que ele leu, como um `index.html` no topo ou um `.gitignore` acima do projeto, é uma dependência de arquivo. Um bundler que respeita as mensagens de dependência do PostCSS, como fazem o `postcss-loader` do webpack e o Vite, refaz o build sozinho.

Ele nunca informa a própria pasta do projeto, que contém a saída do build e o `node_modules`: um bundler de olho nela refaria o build por causa da própria saída, e o Angular entregaria cada arquivo dela ao esbuild. Então um arquivo criado no topo do projeto, ou numa pasta nova no topo, é lido no próximo build em vez de disparar um. Uma pasta que o plugin lê é observada, então mantenha a saída do build no `.gitignore`, e fora de uma entrada de `content` como `**/*.html`, que lê o que o `.gitignore` exclui.

Para o arquivo que o PostCSS está processando, o plugin reduz as regras que recebe, incluindo as mudanças que um plugin anterior fez. Ele lê de novo do disco as folhas de estilos importadas a cada execução.

Se uma folha de estilos de `css(file)` termina com [um bloco não fechado](troubleshooting.md#um-bloco-nunca-é-fechado), o plugin adiciona um aviso a `result.warnings()` e continua.

## Erros

A configuração é conferida quando o `frisket(config)` é chamado, com as mesmas mensagens do [plugin de Vite](vite.md#erros), começando com `frisket/postcss:`: um Node.js anterior ao 24, uma chave que a configuração não tem, como `frisket/postcss: the configuration: unknown key "keeps"; did you mean "keep"?`, uma entrada que não é um source, um source sem `delivery`, um `content` que não é um array de strings não vazias, ou uma entrada de `keep` que não é um nome só.

As demais interrompem o processamento da folha de estilos:

- sem `config`, nenhum arquivo de configuração no diretório de trabalho, como `frisket/postcss: no frisket.config.js, frisket.config.mjs, frisket.config.ts, or frisket.config.mts in /home/me/app; write one that lists the sources, or pass frisket({ sources: [...] }).`;
- sem `config`, um arquivo de configuração que falha numa das conferências acima, nomeado pelo arquivo, como `frisket/postcss: frisket.config.mjs: unknown key "keeps"; did you mean "keep"?`;
- sem `config`, um arquivo de configuração que exporta uma lista, como `frisket/postcss: frisket.config.mjs exports a list of configs, which only the frisket command builds, each as its own output; a plugin takes one config, so export one object, or pass frisket({ sources: [...] }).`;
- os dois erros de ordem de import acima;
- uma folha de estilos de `css(file)` que não pode ser lida, como `frisket/postcss: cannot read ./app/global.scss: ENOENT: …`. O plugin confere cada arquivo listado na primeira execução, inclusive um Sass, Less ou Stylus, então um erro de digitação em `sources` para o build mesmo quando nenhuma folha de estilos importa o arquivo, como nas outras rotas. Depois de uma falha, ele confere de novo na próxima execução, então criar o arquivo não exige reiniciar nada. O `css(file, { text })` não lê arquivo, então não é conferido. Um caminho que começa com um nome em vez de `./`, `../` ou `/` acrescenta uma dica quando o `node_modules` contém esse arquivo, como `frisket/postcss: cannot read bootstrap/dist/css/bootstrap.css; a package's stylesheet is listed by its path, as "./node_modules/bootstrap/dist/css/bootstrap.css": ENOENT: …`, já que um nome de pacote em `css()` é lido como uma pasta do projeto;
- `frisket/postcss: cannot write the report /home/me/app/dist/frisket.json: …`, seguido do motivo, quando o `report` nomeia um arquivo que ele não consegue escrever;
- `frisket/postcss: content "../shared/**/*.htm" matches no file in /home/me/app; check the path, which is read from the working directory.`, ou uma causa mais provável, como em [Solução de problemas](troubleshooting.md#uma-entrada-de-content-não-corresponde-a-nenhum-arquivo);
- `frisket/postcss: cannot read "src/secret.txt" (EACCES); fix its permissions or add it to .gitignore.`;
- um `@compose` que não pode ser expandido, como `frisket/postcss: src/app.css:4: no source composes "btn"`, que [Compondo classes](composing.md#erros) lista;
- uma folha de estilos aninhada além de 1.000 níveis, como `frisket/postcss: src/app.css:1002: nests more than 1000 levels deep`, que [Solução de problemas](troubleshooting.md#uma-folha-de-estilos-aninha-níveis-demais) explica;
- um seletor aninhado com mais de 1.000.000 de caracteres com os dos pais escritos dentro, como `frisket/postcss: src/app.css:18: a nested selector, with its parents written in, passes 1,000,000 characters`, que [Solução de problemas](troubleshooting.md#um-seletor-aninhado-é-longo-demais) explica;
- um source que falha, nomeado na mensagem.

## A seguir

[Compondo classes](composing.md) monta uma classe sua a partir das classes dos seus sources. [Escrevendo um source](writing-a-source.md) é para um autor cujo pacote deve participar de um build.
