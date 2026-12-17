---
title: O comando
description: Gere uma folha de estilos reduzida com o frisket build, descubra por que uma regra ficou ou saiu com o frisket why, e teste o que a redução removeu contra o seu HTML gerado com o frisket check.
order: 3
source: 1c1ceb6e38b8ec7fecf8a24d85b533d4f4bfcd54
---

# O comando

O `frisket build` é para um projeto sem bundler onde se conectar: um site Django, Rails ou estático simples que serve uma folha de estilos a partir de uma pasta. Ele lê os arquivos que você nomeia, ou o projeto inteiro quando você não nomeia nenhum, pede o CSS aos sources da sua [configuração](configuration.md) e escreve uma folha de estilos. Rode-o antes do deploy, ou a partir de um script do `package.json`.

```sh
npx frisket build --content "templates/**/*.html" --output static/app.css
```

Uma folha de estilos nomeada na linha de comando também é um source, reduzida depois dos da configuração, como um `css(file)` seria. Com uma nomeada, a configuração é opcional:

```sh
npx frisket build node_modules/bootstrap/dist/css/bootstrap.css -c "templates/**/*.html" -o static/app.css
```

Sem `sources` na configuração, ou sem configuração, adicione `--bundle` e as folhas de estilos do seu projeto que ela importa também são reduzidas, cada uma onde estava o import dela, enquanto a de um pacote é escrita inteira ([Sem nenhum source](configuration.md#sem-nenhum-source)):

```sh
npx frisket build src/app.css --bundle -o static/app.css
```

Também sem nenhuma folha de estilos nomeada, o comando procura nas suas páginas: cada `<link rel="stylesheet">` cujo `href` seja um caminho escrito por extenso para um arquivo `.css` do seu projeto. Ele faz o build de cada uma que encontra separadamente, na pasta que `-o` nomeia, no caminho dela dentro do projeto, para que uma página servida a partir dessa pasta a encontre pelo mesmo `href`:

```sh
npx frisket build --bundle -o dist
```

Com um `index.html` vinculando `css/site.css`, isso escreve `dist/css/site.css`. Uma página é um arquivo que o comando lê como markup: HTML, os [templates](finding-classes.md#templates-html), Vue, Svelte e Astro. Um `href` que começa com `/` é lido a partir da pasta em que o comando roda, e a query dele, como `?v=3`, é descartada. Um com esquema, como `https:`, ou com código de template, como o `{% static 'app.css' %}` do Django, não nomeia nenhum arquivo, então nomeie essa folha de estilos no lugar. A folha de estilos de um pacote é deixada de lado, como sem sources, assim como uma que esteja dentro da pasta de saída. Quando nenhuma página vincula uma, o comando para e pede a folha de estilos em vez de chutar, e quando todas as que elas vinculam estão dentro da pasta de saída, ele para e diz isso.

Um argumento só é tomado por folha de estilos quando termina em `.css`, então um glob de `--content` que o seu shell expandiu continua falhando, como mostra [Erros](#erros).

O `--content` também é opcional. Sem ele, e sem `content` na configuração, o comando lê todos os arquivos da pasta em que roda, como fazem os plugins, menos o que o `.gitignore` exclui, o `node_modules`, folhas de estilos, binários e a própria saída e o próprio relatório. [Encontrando classes](finding-classes.md#o-comando) traz as regras. Nomeie os arquivos quando o projeto tiver páginas que essa folha de estilos nunca serve:

```sh
npx frisket build node_modules/bootstrap/dist/css/bootstrap.css -o static/app.css
```

As duas opções podem ficar na [configuração](configuration.md#output), como `content` e `output`, o que deixa o comando sem nada:

```json
{
  "scripts": {
    "build:css": "frisket build"
  }
}
```

Dentro de um script, o `frisket` já está no path; fora de um, o `npx frisket` roda a cópia instalada no projeto. Rode-o a partir da raiz do projeto: o arquivo de configuração, cada argumento de folha de estilos, cada entrada de `--content`, o `--output` e cada caminho de `css(file)` são lidos a partir da pasta em que ele roda.

Quando dá certo, ele imprime numa linha o caminho completo e o tamanho da saída, `/home/me/site/static/app.css 4127 bytes`, e sai com `0`. Com um [relatório](configuration.md#report), uma segunda linha dá o caminho dele e o que foi removido: `/home/me/site/frisket-report.json: Dropped 812 selectors and 34 custom properties.`

Depois, cada folha de estilos comum ganha uma linha dizendo quanto dela a redução manteve, nomeada a partir da pasta em que o comando roda: `assets/site.css: kept 5210 of 48900 bytes, 89% trimmed`. Os dois tamanhos são da folha de estilos como a saída a escreve: com os caminhos relativos reescritos, cada [`@compose`](composing.md) expandido, e minificada, ou organizada como o `--no-minify` a organiza. O primeiro é o que a redução manteve, o segundo é a folha de estilos inteira, então a porcentagem é o que a redução removeu, não o que o minificador economizou, e ela nunca fica abaixo de `0%`. O source de um pacote não imprime essa linha, já que ele gera o próprio CSS e não tem original com que comparar.

Uma folha de estilos nomeada na linha de comando e também listada na configuração é reduzida uma vez só, no lugar dela na configuração, seja qual for a grafia do caminho em cada um.

## Por que uma regra ficou ou saiu

O seu site não tem um único dropdown. O que essa regra de dropdown está fazendo na bagagem? Pergunte sobre a classe, com as mesmas entradas que você deu ao `build`:

```sh
npx frisket why .dropdown-menu bootstrap.css -c "templates/**/*.html"
```

```text
.dropdown-menu found in templates/demo.html:14
Claimed by bootstrap.css
bootstrap.css: .dropdown-menu kept
  .dropdown-menu from templates/demo.html:14
bootstrap.css: .nav .dropdown-menu dropped (missing .nav)
```

Aí está o passageiro clandestino. Estreite o glob se a demo não faz parte do site. Para perguntar só sobre o segundo seletor, coloque-o entre aspas para o shell entregá-lo inteiro:

```sh
npx frisket why ".nav .dropdown-menu" bootstrap.css -c "templates/**/*.html"
```

Escreva um nome como um seletor o escreve. `table` pergunta sobre o elemento, `.table` sobre a classe, `"#main"` sobre o id e `"[data-state]"` sobre o atributo. Escape a pontuação como no CSS, como em `'.md\:flex'`: sem escape, `.md:flex` é a classe `md` com uma pseudoclasse `:flex`, e `.btn:hover` pergunta sobre esse seletor inteiro. Quando um seletor assim não casa com nada, o `why` imprime como perguntar sobre a classe. Uma palavra sem nada é o elemento, então, quando `card` não aparece em nenhuma folha de estilos como elemento, mas `.card` aparece, o `why` diz `card appears in no stylesheet, as an element; .card does, so ask about it, as in frisket why .card.`

Para um nome, você vê até três arquivos com a linha em que cada um o mostra pela primeira vez, depois quantos arquivos a mais o mostraram, ou a entrada de [`keep`](configuration.md#keep) que o forneceu, ou `not found`. Um arquivo só conta onde mostra o nome naquele papel, então `id="btn"` não conta para `.btn`. Um arquivo lido com um leitor seu, por meio de [`languages`](configuration.md#languages), é listado sem linha, já que um leitor pode falhar em parte de um arquivo. Depois vem cada seletor que o nomeia, `:not()` incluído, com o que aconteceu com ele:

- `kept`, seguido de cada nome de que ele precisava e de onde esse nome veio. `kept by styles` quer dizer que o próprio source manteve a classe, como o `@codenhub/styles` mantém as classes que um script de fora do seu projeto define. Um nome depois de um que uma entrada de `keep` como `".prose *"` nomeia mostra essa entrada, como em `td from keep ".prose *"`. Uma regra que um [comentário de keep](configuration.md#mantendo-uma-regra-pela-própria-folha-de-estilos) manteve mostra esse comentário e a linha dele, como em `kept by /* frisket keep */ at src/widgets.css:12`. Uma classe de um [CSS module](configuration.md#css-modules) mostra os arquivos que o importam e leem a classe, como em `.primary read in src/Button.jsx`, com `(the whole object)` depois de um arquivo que usa o objeto de um jeito que mantém todas as classes; as linhas do próprio nome começam com `.primary read from src/Button.module.css in src/Button.jsx`.
- `dropped (missing .nav)`, com os nomes que nenhum arquivo mostrou, como o [relatório](configuration.md#report) os lista.
- `dropped (can never match)`, para um seletor como `.btn:not(.btn)`.

Um seletor inteiro casa com os espaços em branco normalizados, e imprime só as regras dele.

O `why` confere cada folha de estilos e o CSS que o source de cada pacote de fato escreveu. Ele não tem como mostrar uma regra que o pacote nunca mandou. Ele lê a mesma configuração, as mesmas folhas de estilos e o mesmo conteúdo que o `build`, incluindo o `--config` e globs `-c` extras, e deixa a saída de fora dos arquivos que lê, como faz o `build`. Ele não escreve arquivo nenhum, mesmo com `output` e `report` na configuração, e ignora `--report` e `--no-minify`. Seja qual for a resposta, ele sai com `0`.

Com um arquivo de configuração que exporta [uma lista de configurações](configuration.md#várias-folhas-de-estilos), o `why` responde para cada configuração, sob o rótulo dela, com cada linha recuada:

```text
frisket.config.mjs, config 1:
  .b not found
  Claimed by src/site.css
  src/site.css: .b dropped (missing .b)
frisket.config.mjs, config 2:
  .b not found
  .b appears in no stylesheet.
```

## Opções

| Opção                    | O que faz                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `-c`, `--content <glob>` | Um arquivo ou glob a ler em busca de classes, acrescentado ao `content` da configuração. Repita-a para mais: `-c "templates/**/*.html" -c "app/**/*.py"`. Uma que começa com `!` deixa arquivos de fora, como em `-c '!**/*.test.*'` ([Deixando arquivos de fora](configuration.md#deixando-arquivos-de-fora)). Sem nenhuma aqui nem na configuração, o comando lê o projeto.                                                                 |
| `--keep <name>`          | Um nome a manter mesmo que nenhum arquivo o mostre, acrescentado ao [`keep`](configuration.md#keep) da configuração e escrito como uma entrada dele é escrita: `table`, `.show`, `#app`, `[data-theme]` ou `--brand`, com `" *"` depois ou com chaves para vários, como em `--keep ".col-{1..12}"`. Repita-a para mais: `--keep .show --keep .fade`. Uma expressão regular vai na configuração, já que o shell só entrega texto ao `frisket`. |
| `--pages <glob>`         | HTML gerado a conferir, para cada configuração que não nomeia `pages`. O `check` precisa de um dos dois; o `build` a recusa. Repita-a para mais globs.                                                                                                                                                                                                                                                                                        |
| `-o`, `--output <file>`  | A folha de estilos a escrever, no lugar do `output` da configuração, ou a pasta em que escrever as folhas de estilos que as suas páginas vinculam. O `build` exige um dos dois. As pastas-mãe que faltam são criadas.                                                                                                                                                                                                                         |
| `--bundle`               | Escreve cada arquivo que um `@import` alcança no lugar dele, como faz o [`bundle`](configuration.md#bundle) da configuração, para todas as configurações.                                                                                                                                                                                                                                                                                     |
| `--config <file>`        | O arquivo de configuração a ler. Por padrão, o primeiro entre `frisket.config.js`, `.mjs`, `.ts` e `.mts` na pasta atual.                                                                                                                                                                                                                                                                                                                     |
| `--report <file>`        | Também escreve o que foi removido, e por quê, como JSON, no lugar do [`report`](configuration.md#report) da configuração.                                                                                                                                                                                                                                                                                                                     |
| `--no-minify`            | Escreve uma declaração por linha, para ler a saída, em vez de minificá-la.                                                                                                                                                                                                                                                                                                                                                                    |
| `--watch`                | Faz o build de novo a cada vez que um arquivo que ele leu muda, até o `Ctrl+C`. Veja [Modo watch](#modo-watch).                                                                                                                                                                                                                                                                                                                               |
| `--help`                 | Imprime o modo de uso e sai.                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `--version`              | Imprime a versão instalada do `frisket` e sai.                                                                                                                                                                                                                                                                                                                                                                                                |

**Coloque todo glob entre aspas.** Sem aspas, o seu shell expande `templates/**/*.html` numa lista de arquivos antes de o `frisket` vê-lo, e o comando para no segundo com `unexpected argument`. Com aspas, o próprio `frisket` o expande, do mesmo jeito em qualquer shell e sistema.

Um valor que começa com hífen precisa de `=`: `--output=-draft.css`, ou `--keep=--brand` para uma custom property. Sem ele, o `frisket` lê `-draft.css` como uma opção e diz que falta o valor.

Com um arquivo de configuração que exporta [uma lista de configurações](configuration.md#várias-folhas-de-estilos), o `build` escreve a folha de estilos de cada configuração, uma de cada vez, imprimindo as linhas dela antes das da configuração seguinte. `-c`, `--keep`, `--bundle`, `--no-minify` e `--watch` valem para todas as configurações. `--output`, `--report` e uma folha de estilos passada depois de `build` são recusados, já que nenhum deles diz para qual configuração é.

Rode o `build` de novo depois que os seus templates mudarem, ou rode-o com [`--watch`](#modo-watch) durante o desenvolvimento.

## Conferindo as páginas geradas

O seu CMS escreve `<aside class="note">` num post. Nenhum template nomeia `note`, então a redução descarta `.note` e `.note:hover`. Para pegar isso antes do deploy, instale uma vez os dois peers opcionais:

```sh
npm install -D htmlparser2 css-select
```

Depois que o seu site tiver escrito o HTML dele, dê ao `check` as mesmas folhas de estilos, a mesma configuração e as mesmas entradas `-c` que ao `build`, e as páginas geradas separadamente:

```sh
npx frisket check app.css -c "templates/**/*.html" --pages "dist/**/*.html"
```

```text
.note (app.css) matches dist/post.html (2 pages). Add to keep: [".note"]
.note:hover (app.css) matches dist/post.html (2 pages). Add to keep: [".note"]
Checked 3 pages: 2 removed selectors match an element.
To keep every selector above, add to keep: [".note"]
```

Cada linha nomeia a primeira página e conta uma vez cada página que casa. Um seletor que uma folha de estilos repete, como em cada uma das media queries dela, é listado uma vez. A última linha reúne numa única lista de `keep` todos os nomes de que os casamentos precisam, para copiar para a configuração quando cada casamento for um que você quer manter. Repita o `--pages` para outra pasta. Cada glob precisa corresponder a um arquivo. Deixe as páginas geradas fora do `content`, ou o markup delas vai manter justamente as regras que você quer conferir.

O `check` reduz em memória e não escreve nada, mesmo com `output` e `report` na configuração, e recusa `--output`, `--report`, `--watch` e `--no-minify`. Com uma página ou um casamento, a última linha diz `1 page` e `1 removed selector matches`. Ele sai com `1` se algum seletor removido casar, para que o CI possa barrar o deploy, e com `0` se nenhum casar. Aqui, adicione `keep: [".note"]` à [configuração](configuration.md#keep) e refaça o build. As [`pages`](configuration.md#pages) de uma configuração tomam o lugar do `--pages` para ela. Com um arquivo de configuração que exporta [uma lista de configurações](configuration.md#várias-folhas-de-estilos), o `check` testa os seletores removidos de cada configuração contra as próprias `pages` dela, ou contra o `--pages` quando ela não nomeia nenhuma, imprime as linhas de cada configuração sob o rótulo dela, como faz o `why`, e sai com `1` se qualquer configuração tiver um casamento.

O `check` lê arquivos, não URLs. Para um site cujo servidor renderiza cada página, como Django ou Rails, salve antes as páginas que você quer conferir, como com `curl -o dist/post.html http://localhost:8000/blog/post/`, e dê ao `check` a pasta em que você as salvou.

Ele testa os seletores do [relatório](configuration.md#report), com o aninhamento resolvido. Ele confere filhos, valores de atributo, `:not()`, `:has()`, `:nth-child()` e outras estruturas, e atributos de formulário como `:disabled`. Ele ignora condições como `@media`, pseudoelementos, estados que um visitante pode mudar, como `:hover` e `:checked`, e pseudoclasses que não conhece, sempre no sentido que deixa o seletor casar: `.note:not(:hover)` é conferido como `.note`. Um seletor que ele não consegue ler conta como casamento e diz por quê. Um casamento é um motivo para olhar a página. Um check limpo cobre só o HTML que você deu a ele. Ele não roda scripts e não tem como testar uma classe para a qual o source de um pacote nunca escreveu regra.

## O que ele escreve

A saída contém, em ordem:

1. **O comentário de cabeçalho `/*! frisket */`.** Ele marca o arquivo como um que este comando escreveu, para que um build posterior possa substituí-lo e para que nenhuma rota o leia de volta em busca de classes. O `!` impede que um minificador o remova.
2. **O CSS de cada source**, na ordem em que `sources` os lista. Um source que uma folha de estilos listada importa é escrito uma vez, onde estava esse `@import`, como os plugins o colocam: uma folha de estilos listada, reduzida, dentro dos blocos que as condições do import dela nomeiam, como `@layer vendor { … }` para `@import "./vendor.css" layer(vendor)`, e o source de um pacote do jeito que ele escreve o próprio CSS. Então um `@import "./vendor.css"` ou `@import "bootstrap"` no seu `app.css`, com ou sem o `~` do webpack, o `npm:` do Parcel ou o `pkg:` do Sass antes do nome do pacote, não carrega uma segunda cópia sem redução, e o `@import "@codenhub/styles"` não chega a um navegador que iria procurá-lo em `/@codenhub/styles` e encontrar um 404. Com [`bundle`](configuration.md#bundle), cada outro `@import` que alcança um arquivo segue o mesmo caminho, com o arquivo escrito inteiro quando `sources` não o lista, então só sobra um import de URL.

Ele não escreve mais nada, nem uma ordem de camadas de cascata própria, então reduzir uma folha de estilos deixa as camadas dela na ordem em que ela as definiu. O source de um pacote que escreve em camadas declara a ordem delas no próprio CSS, como fazem o `@codenhub/styles` e o `@codenhub/icons`.

Com [`bundle`](configuration.md#bundle), ele também copia cada arquivo que uma regra mantida nomeia num `url()` ou num `image-set()`, uma fonte ou um ícone, para `assets/` ao lado da saída, e aponta o caminho para a cópia: `url(../node_modules/kit/icons.svg#home)` vira `url(./assets/icons-1a2b3c4d.svg#home)`, com o nome dado pelo que o arquivo contém, então um arquivo alterado ganha um nome novo. As cópias vão primeiro, então uma que falha deixa a última folha de estilos no lugar. Uma cópia nunca substitui um arquivo ali que contenha outros bytes, e um `url()` que não alcança nenhum arquivo fica como foi escrito, com uma linha no stderr. Um caminho dentro de um comentário não é copiado nem reescrito.

A folha de estilos de um pacote, uma que fica em `node_modules`, só pode nomear num `@import` ou num `url()` arquivos do próprio pacote, um `@import` de um pacote pelo nome só chega a um arquivo desse pacote, e o bundle só importa arquivos `.css`. Uma regra que o [`@compose`](composing.md) copia da folha de estilos de um pacote para a sua mantém esse limite: cada `url()` nela só pode nomear arquivos desse pacote. Qualquer outra coisa faz o build falhar antes de escrever qualquer coisa, e o erro nomeia a folha de estilos e o `@import` ou o `url()`, e, para uma regra copiada, também a folha de estilos do pacote.

O comando minifica o arquivo inteiro com o [Lightning CSS](https://lightningcss.dev) quando o seu projeto o tem instalado:

```sh
npm install -D lightningcss
```

O `frisket` o lista como peer opcional em vez de dependência, então um projeto que faz o build pelo Vite ou pelo PostCSS, que minificam por conta própria, nunca instala o binário nativo dele. Sem ele, o comando escreve o CSS de cada source como o source o devolve, minificado no caso do `@codenhub/styles` e do `@codenhub/icons` e como foi escrito no caso de uma folha de estilos `css(file)`, e avisa disso no stderr a cada build, ainda saindo com `0`:

```text
frisket: the stylesheet is not minified, since lightningcss is not installed; add it to the project's dev dependencies to minify it.
```

Uma folha de estilos que o Lightning CSS não consegue interpretar faz o build falhar com o erro dele. Para ver o que foi mantido, use `--no-minify`. Ele deixa o Lightning CSS de fora e escreve uma declaração por linha, como em `color: red;`. Ele preserva o espaço depois dos dois-pontos de uma custom property, porque esse espaço pode ser o valor. Ele também recua os blocos dentro de at-rules, para você conseguir ler cada passo de uma animação.

```css
@keyframes fade {
  to {
    opacity: 0;
  }
}
```

Os caminhos relativos de uma folha de estilos `css(file)` são reescritos para alcançar os mesmos arquivos a partir da saída, como explica [Configuração](configuration.md#para-onde-vai-o-css-dela).

Se um bloco dessa folha de estilos [ainda estiver aberto no fim do arquivo](troubleshooting.md#um-bloco-nunca-é-fechado), o comando o fecha ali e imprime no stderr o arquivo e a linha da chave de abertura. Esse aviso também aparece com `--no-minify`.

O arquivo é escrito num arquivo temporário ao lado da saída e depois renomeado por cima dela, então um build que falha no meio, num disco cheio, digamos, deixa a folha de estilos anterior inteira, em vez de uma truncada que o seu deploy entregaria. Fora do Windows, o arquivo novo mantém as permissões do antigo.

## Modo watch

O `frisket build --watch` faz o build e depois faz de novo a cada vez que muda um arquivo que o build leu: um arquivo de `content`, uma folha de estilos `css(file)` ou uma nomeada na linha de comando, um arquivo que o [bundle](configuration.md#bundle) incluiu ou copiou, ou um arquivo novo que um glob de `content` casa. Rode-o ao lado do servidor do seu próprio framework durante o desenvolvimento, num segundo terminal:

```sh
frisket build --watch
```

Para iniciar os dois a partir de um único script npm em qualquer sistema, use um executor como o [`concurrently`](https://www.npmjs.com/package/concurrently); o `&` de um shell os roda um depois do outro no `cmd.exe` do Windows:

```json
{
  "scripts": {
    "dev": "concurrently \"frisket build --watch\" \"python manage.py runserver\""
  }
}
```

- Ele imprime a linha da saída depois de cada build, e antes espera um instante as mudanças se acomodarem, então salvar vários arquivos gera um build só.
- Um build que falha imprime o erro e continua observando, deixando no lugar a última folha de estilos que escreveu. Corrija o arquivo e ele faz o build de novo. Só uma falha no primeiro build encerra, com `1`.
- Ele carrega a configuração uma vez. Quando o arquivo de configuração muda, ele imprime `frisket: frisket.config.mjs changed; restart the command to use it.` e continua fazendo o build com a configuração que carregou.
- Ele nunca refaz o build por causa da própria saída, do próprio relatório ou das cópias que o bundle escreve em `assets/`, mesmo dentro de uma pasta que observa.
- Com [uma lista de configurações](configuration.md#várias-folhas-de-estilos), cada configuração observa as próprias pastas, e uma mudança refaz o build só das configurações que leem aquela pasta, uma de cada vez.
- Com as folhas de estilos que as suas páginas vinculam, ele refaz o build das que o primeiro build encontrou, cada uma no próprio arquivo. Um link que você adiciona enquanto ele observa é seguido quando você o inicia de novo.
- O `Ctrl+C` o encerra, com `0`.

Ele observa a pasta a partir da qual cada entrada de `content` começa, como `templates` para `templates/**/*.html`, com todas as pastas dentro dela, e, com `bundle`, a pasta de cada arquivo que o último build incluiu ou copiou, inclusive a de um pacote no `node_modules`, então um arquivo que você passa a importar é observado a partir do build que o alcança. Uma entrada a partir da raiz do projeto, como `**/*.html`, observa o projeto inteiro, `node_modules` incluído; nomeie no lugar as pastas em que os seus templates ficam. Sem `content`, ele observa a pasta em que roda e só refaz o build por um arquivo que o build lê, então uma mudança no `node_modules` ou numa pasta que o `.gitignore` exclui não gera build nenhum.

## Vinculando a folha de estilos

O comando escreve a folha de estilos e não mexe nas suas páginas: vincule-a uma vez, a partir do layout que todas as páginas estendem, pelo caminho em que o seu servidor a serve. Escreva-a onde o seu framework já serve arquivos estáticos, para que a tag do próprio framework a encontre e adicione a impressão digital de cache-busting dela:

| Projeto                       | `output`                    | O link                                                      |
| ----------------------------- | --------------------------- | ----------------------------------------------------------- |
| HTML simples                  | `static/app.css`            | `<link rel="stylesheet" href="/static/app.css">`            |
| Django                        | `static/app.css`            | `<link rel="stylesheet" href="{% static 'app.css' %}">`     |
| Rails, Propshaft ou Sprockets | `app/assets/builds/app.css` | `<%= stylesheet_link_tag "app" %>`                          |
| Laravel                       | `public/css/app.css`        | `<link rel="stylesheet" href="{{ asset('css/app.css') }}">` |

O Django encontra `static/app.css` quando `static` está em `STATICFILES_DIRS` ou é a pasta `static` de um app, e o template precisa de `{% load static %}`. O layout que contém o link é um template como qualquer outro, então liste-o também no `content`.

O comando não escreve o link nas suas páginas ele mesmo. Ele não tem como saber a tag que o template de um framework quer, e nunca altera um arquivo que não escreveu. Os seus templates continuam sendo seus.

## Quando ele se recusa a sobrescrever

Mais cedo ou mais tarde, toda ferramenta de build recebe o caminho de saída errado. A saída é substituída inteira, então o comando só substitui um arquivo que não tem nada a perder:

- um arquivo que ele escreveu, começando com `/*! frisket */`;
- um arquivo que o `chs build` do `@codenhub/styles` escreveu, começando com o comentário de cabeçalho desse pacote, para que um projeto que está saindo do `chs` mantenha o caminho de saída dele;
- um arquivo vazio, ou um só com espaços em branco.

Qualquer outra coisa é recusada com `--output static/app.css holds something this command did not write; move it or name another file.` Isso protege um template ou uma folha de estilos escrita à mão que foi nomeada como saída por engano. A saída antiga do `chi build` do `@codenhub/icons` não traz comentário de cabeçalho, então também é recusada: apague-a ou mova-a uma vez, e o `frisket build` passa a ser dono do caminho a partir daí.

Uma pasta, um pipe, um socket ou um dispositivo no caminho de saída também é recusado, assim como uma saída que também seja um dos arquivos de `--content`.

## A partir de código: `build()`

`build(config, options)`, exportado de `frisket`, roda o mesmo build a partir de um script seu, ou de um plugin para uma ferramenta para a qual o `frisket` não tem plugin, e devolve a folha de estilos em vez de escrevê-la, junto com o que ele removeu:

```js
import { writeFile } from "node:fs/promises";
import { build } from "frisket";

import config from "./frisket.config.mjs";

const { css, report } = await build(config, { content: ["templates/**/*.html"], output: "static/app.css" });

await writeFile("static/app.css", css);
console.log(report.summary);
```

Ele recebe a configuração que o comando lê, conferida do mesmo jeito, e opções no lugar das do comando:

| Opção     | O que faz                                                                                                                                                                                                                                                                                                      |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `content` | Arquivos ou globs a ler em busca de classes, acrescentados ao `content` da configuração, como o `--content`. Diferente do comando, o `build()` nunca lê o projeto sozinho: sem `content` e sem `files`, ele falha.                                                                                             |
| `files`   | Arquivos em memória, como `[{ path: "page.html", text: "<b class=\"btn\">" }]`, lidos em busca de classes ao lado do `content`. Cada `path` escolhe como o `text` dele é lido, como faz a extensão de um arquivo. Com `files`, o `content` pode ficar de fora.                                                 |
| `cwd`     | A pasta a partir da qual `content`, `files`, `output` e cada caminho de `sources` da configuração são lidos. Por padrão, o diretório de trabalho. Um caminho de `css(file)` continua sendo lido a partir do diretório de trabalho.                                                                             |
| `output`  | Onde você vai escrever a folha de estilos. Ele nunca é lido em busca de classes, e os caminhos relativos de uma folha de estilos `css(file)` são reescritos para alcançar os arquivos deles a partir dele. Sem ele, é usado o `output` da configuração, e sem nenhum dos dois, eles ficam como foram escritos. |
| `minify`  | `false` organiza a folha de estilos com uma declaração por linha, como o `--no-minify`. `true`, o padrão, a minifica com o Lightning CSS quando ele está instalado.                                                                                                                                            |

Ele devolve um objeto com três campos:

- **`css`**: a folha de estilos que o comando escreveria. Ela começa com o mesmo comentário de cabeçalho, então nenhuma rota a lê de volta em busca de classes, onde quer que você a escreva.
- **`report`**: o que o build removeu e por quê, no formato do arquivo de [relatório](configuration.md#report), quer a configuração nomeie `report` ou não.
- **`notices`**: as linhas que o comando imprimiria no stderr sem falhar, como as de um bloco não fechado ou de um `lightningcss` ausente, para que o seu script decida para onde elas vão. Vazio quando não há nada a dizer.

Com `files`, e cada folha de estilos passada como `css(file, { text })`, como mostra [Configuração](configuration.md#uma-folha-de-estilos-sua-cssfile), um build não lê nada do disco:

```js
import { build, css } from "frisket";

const { css: trimmed } = await build({ sources: [css("widgets.css", { text: ".card{padding:1rem}.unused{margin:0}" })] }, { files: [{ path: "page.html", text: '<div class="card"></div>' }] });
// trimmed contém .card{padding:1rem} depois do comentário de cabeçalho.
```

O `build()` não escreve arquivo, então nunca recusa um: conferir o que ele sobrescreve fica a cargo do script. Com [`bundle`](configuration.md#bundle), ele também não copia arquivo de `url()` nenhum, e cada `url()` alcança o próprio arquivo a partir de `output`. Ele falha como o comando falha, lançando o erro que o comando imprime, numa entrada de `content` que não corresponde a nenhum arquivo ou num arquivo que ele não consegue ler. Um `output` que termina em `/` ou `\`, passado ou na configuração, nomeia uma pasta, como `-o static/` no comando, então ele lança `build(): output static/ is a folder, not a file; name the stylesheet's file, as static/app.css.`

### No navegador: `frisket/browser`

O `frisket/browser` exporta `build()` e `css()` para uma página que reduz CSS sem Node.js, como um playground. É o mesmo build, só a partir de texto:

```js
import { build, css } from "frisket/browser";

const { css: trimmed, report } = await build({ sources: [css("widgets.css", { text: stylesheet })] }, { files: [{ path: "page.html", text: markup }] });
```

- **Ele só recebe texto.** `files` é obrigatório, e `content` não é uma opção; `css(file)` precisa do `text` dele. Uma configuração cujo `content` nomeia arquivos, uma com `bundle: true` ou um source passado como nome de arquivo falha, já que não há arquivo para ler. Cada caminho ainda nomeia o arquivo dele em todas as mensagens, e o `output` ainda reescreve os caminhos relativos de uma folha de estilos, lidos como caminhos POSIX, como `dist/app.css`. Um `output` que termina em `/` ou `\` lança um erro, como no `build()`.
- **Ele não minifica.** A folha de estilos sai como `minify: false` a organiza, com uma declaração por linha, e `minify` não é uma opção: um minificador acrescentaria megabytes à página, e um playground mostra o que foi mantido, que fica mais legível sem minificação.
- **Um source roda no navegador quando o código dele roda.** O source de um pacote que lê os próprios arquivos com Node.js falha ali com o erro dele.
- **Ele devolve o que o `build()` devolve**: `css`, `report` e `notices`.

## Erros

Toda falha imprime uma linha na saída de erro padrão, começando com `frisket:`, não escreve nada e sai com `1`. Cada mensagem diz o que fazer; aqui está cada uma com a causa dela.

**A linha de comando**

- `missing command; run "frisket build --content <glob> --output <file>".` — passe `build`, `why` ou `check`.
- `unknown command "watch"; use "build", "why" or "check".`
- `missing query; run "frisket why .card".` — passe um nome ou coloque um seletor inteiro entre aspas.
- `the query ".btn[" is not a name or a selector; write one name, as in .card, or quote a whole selector, as in ".nav .dropdown-menu".` — um colchete, um parêntese ou uma aspa ficou aberto, ou a consulta contém `{`, `}` ou `;`.
- `--watch works only with build; run "frisket why" again after a change.`
- `missing --pages`, `--pages "dist/**/*.html" matches no file …` ou `pages "dist/**/*.html" matches no file …` — faça o build do site primeiro e nomeie o HTML que ele escreveu, com `--pages` ou nas `pages` da configuração.
- `frisket check needs htmlparser2 and css-select` — rode `npm install -D htmlparser2 css-select` no projeto.
- `--output is for frisket build; check writes nothing.` — tire a opção do comando `check`. `--pages is for frisket check` é o mesmo erro no sentido contrário.
- `unexpected argument "templates/about.html"; quote each --content glob …` — um glob sem aspas que o seu shell expandiu. Coloque-o entre aspas. Um argumento que termina em `.css` é lido como folha de estilos.
- `unknown option "--minify"; run "frisket --help" for the options.`
- `option "--output" is missing its value; run "frisket --help" for the options.` — a opção é a última, ou vem seguida de outra opção. Quando o próprio valor começa com hífen, a mensagem diz para escrever `--output=<value>`.
- `--output is given more than once; name one stylesheet to write.` e o mesmo para `--config`.
- `--keep "/^modal-/" is a pattern, which the command line cannot give; …` — nomeie cada classe, com chaves para várias, como em `--keep ".modal-{open,backdrop}"`, ou coloque o padrão no `keep` da configuração. Uma entrada que não é um único nome falha como no `keep` da configuração, abaixo, começando com `--keep: keep holds`.
- `missing --output; name the stylesheet to write, as in --output static/app.css, or set output in the config.` — nem a linha de comando nem a configuração nomeiam uma. Um `--output` só de espaços conta como ausente.
- `--output - would write a file named -; …` — o comando não escreve na saída padrão. Nomeie um arquivo.
- `this command needs Node.js 24 or newer; this is Node.js 22.11.0.` — atualize o Node.js.

**A configuração**

- `no frisket.config.js, frisket.config.mjs, frisket.config.ts, or frisket.config.mts in /home/me/site; write one that lists the sources, name it with --config, or name a stylesheet, as in frisket build app.css.` — você o rodou a partir de outra pasta, ou ainda não escreveu um.
- `--config build/frisket.mjs names no file in /home/me/site.`
- `cannot load frisket.config.mjs: …` — o Node.js não conseguiu importá-lo, seguido do motivo dado pelo Node.js: um erro de sintaxe, um import que ele não consegue resolver, ou sintaxe de módulo ES num arquivo `.js` de um projeto sem `"type": "module"`. No último caso, renomeie-o para `.mjs`.
- `frisket.config.mjs exports no default object; export default { sources: [...] }, or a list of them.`
- `frisket.config.mjs exports an empty list; export default [{ sources: [...], output: "..." }, ...], one config for each stylesheet to write.`
- `frisket.config.mjs, config 2 is no object; export default [{ sources: [...], output: "..." }, ...].`
- `frisket.config.mjs, config 2 has no output; each config of a list writes its own stylesheet, so name it, as in output: "dist/admin.css".`
- `frisket.config.mjs, config 1 and config 2 both write static/site.css, as their output; give each its own output, or list their stylesheets in one config to write them as one.` — e `… as their report; give each file its own name.` para um `report` compartilhado.
- `frisket.config.mjs exports a list of configs, so --output names no one config's file; set output in each config instead.` — e o mesmo para `--report`. Uma folha de estilos nomeada na linha de comando dá `… so extra.css belongs to no one config; list it in the sources of the config it is for.`
- Qualquer outra mensagem de uma configuração de uma lista começa com o rótulo dela, como `frisket.config.mjs, config 2: cannot read ./src/admin.css: ENOENT: …`.
- `frisket.config.mjs: unknown key "keeps"; did you mean "keep"?` — uma chave que a configuração não tem, normalmente digitada errado. Renomeie-a. Quando nenhuma chave é parecida, a mensagem lista as chaves que uma configuração tem, como `… unknown key "minify"; a config holds sources, content, keep, languages, dropUnreferenced, report, output, bundle, and pages.`
- `frisket.config.mjs lists no sources, and no page of the project links one of its stylesheets; name the stylesheet to build, as in frisket build src/app.css --bundle, which trims each stylesheet it imports too.` — nada nomeia uma folha de estilos: nem a configuração, nem a linha de comando, nem o link de uma página. Sem configuração, ela começa com `no stylesheet is named`.
- `the stylesheets the project's pages link need a folder to be written to; name it, as in frisket build -o dist.` e `--report names one file, and the project's pages link 2 stylesheets; name the stylesheet to build, as in frisket build src/app.css --bundle.` — as folhas de estilos que as suas páginas vinculam são escritas cada uma no próprio arquivo, então `-o` nomeia uma pasta, e um relatório, que nomeia um arquivo, precisa de uma única folha de estilos. Uma configuração de uma lista, que não recebe nenhuma da linha de comando, dá `frisket.config.mjs, config 2 lists no sources; export default [{ sources: [...], output: "..." }, ...], as in sources: ["./app.css"].`
- `the project's pages link css/app.css, which lies inside the output folder css; name another folder with -o.` — todas as folhas de estilos que as suas páginas vinculam estão dentro da pasta que o `-o` nomeia, e escrever uma ali substituiria o arquivo que ele lê. Passe uma pasta que não guarde nenhuma delas, como `-o dist`.
- `frisket.config.mjs: source 2 is not a source; it needs a name, isClass, and css.` — normalmente a função de source de um pacote listada sem ser chamada, como `styles` onde se queria `styles()`.
- `frisket.config.mjs: source 1, @acme/badges, has no delivery; give it { replaces: ["…"] } or { module: "…", after: "…" }.` — um source escrito sem [`delivery`](writing-a-source.md#delivery).
- `frisket.config.mjs: content is not a list of paths or globs.` e `frisket.config.mjs: content holds an empty entry; remove it or name a path or glob.`
- `frisket.config.mjs: keep holds "table td", which is not one element, class, id, attribute, or custom property name; …` — uma entrada é um seletor inteiro, ou um atributo com valor. Escreva cada nome separadamente, como `"table"` ou `"[data-theme]"`.
- `frisket.config.mjs: output is not a file to write; name a stylesheet, as in output: "static/app.css".` — `output` não é uma string, está vazio ou é `-`.
- `frisket.config.mjs: bundle is not true or false; …` — como em `bundle: "yes"`. Escreva `bundle: true`.

**Os arquivos**

- `missing --content; name the files to read, …, or list them as content in the config.` — uma entrada de `--content` está vazia, como quando `-c "$TEMPLATES"` expande uma variável não definida, ou, a partir do [`build()`](#a-partir-de-código-build), nem `content` nem `files` nomeiam um arquivo.
- `cannot read "data/db" (EACCES); fix its permissions or add it to .gitignore.` — sem `content`, o comando lê o projeto inteiro, e um arquivo ou uma pasta dele não pode ser lido, como o volume de banco de dados que um container deixou para trás. Para um `.gitignore` ilegível, o conselho é removê-lo.
- `--content "templates/**/*.htm" matches no file in /home/me/site; check the path, or run from the project root.` — e, quando ele consegue dizer, uma causa mais provável no lugar: a entrada é uma pasta (nomeie os arquivos dentro dela, como em `"templates/**/*"`), um curinga que só casaria dentro do `node_modules` (nomeie essa pasta na entrada), ou um `[` num nome de arquivo, que um glob lê como início de um conjunto (escreva `[[]` no lugar dele).
- `--content "static/**/*" matches only --output static/app.css, which is never read for classes; name the files to read.`
- Um arquivo que o comando não consegue ler falha com o motivo dado pelo Node.js, como `EACCES: permission denied, open '…'`. Corrija as permissões dele, ou estreite o glob que o alcança.

**A saída**

- `--output static/app.css holds something this command did not write; move it or name another file.` — veja [Quando ele se recusa a sobrescrever](#quando-ele-se-recusa-a-sobrescrever).
- `--output static is a folder, not a file; name a stylesheet to write.` — ou um pipe, um socket ou um dispositivo. Um valor que termina em `/` ou `\`, como `-o static/`, nomeia uma pasta mesmo que ela ainda não exista. Quando você nomeia uma folha de estilos, ou a configuração lista uma, `-o` nomeia o arquivo a escrever.
- `--output templates/home.html is also a --content file; name a stylesheet to write.`
- `cannot read --output static/app.css to check it is a stylesheet this command wrote: …`
- `cannot write --report app/views/show.html: it holds something other than a report frisket wrote; name another file, or delete it first.` — o relatório nomeia um arquivo que um build não escreveu. A conferência roda antes do build, então nada é escrito.
- `cannot write --output static/app.css: permission denied (EACCES); check that you can write to it and to its folder, or name another file.` — ou, para um disco cheio, `free some space, or name a file on another disk.`
- `cannot copy src/img/dot.png to static/assets/dot-1a2b3c4d.png: a file there holds other bytes; move it, or delete it.` — com [`bundle`](configuration.md#bundle), um arquivo que um `url()` nomeia cairia em cima de um arquivo diferente em `assets/`. Veja [Uma cópia em assets/ é recusada](troubleshooting.md#uma-cópia-em-assets-é-recusada). Nada é escrito.
- `cannot copy src/img/dot.png to static/assets/dot-1a2b3c4d.png: permission denied (EACCES).` — a cópia não pôde ser escrita. Confira se você consegue escrever em `assets/`.

**Um source**

- Uma folha de estilos `css(file)` que não pode ser lida falha com `cannot read ./src/widgets.css: ENOENT: …`. Corrija o caminho. Um caminho que começa com o nome de um pacote, como `bootstrap/dist/css/bootstrap.css`, acrescenta, quando o `node_modules` contém esse arquivo, `a package's stylesheet is listed by its path, as "./node_modules/bootstrap/dist/css/bootstrap.css"`.
- `css(./src/app.scss): the frisket command and build() compile no Sass, Less, or Stylus; list the .css file it compiles to instead, or trim it with the Vite or PostCSS plugin, which trims the CSS your build compiles from it.` — um arquivo Sass, Less ou Stylus em `sources`, que só os plugins reduzem. Nomeado depois de `build`, como em `frisket build src/app.scss`, ele falha do mesmo jeito, começando com `src/app.scss:`. Liste o arquivo `.css` para o qual ele compila, como explica [Configuração](configuration.md#uma-folha-de-estilos-sass-less-ou-stylus).
- O source de um pacote que falha enquanto escreve o CSS dele é nomeado primeiro, como em `@acme/ui: …`. Corrija a opção que a mensagem nomeia, ou reporte ao pacote dele.
- O source de um pacote que rejeita as próprias opções falha antes, enquanto a configuração carrega, então a mensagem dele vem depois de `cannot load frisket.config.mjs:`, como em `cannot load frisket.config.mjs: unknown aesthetic "glas"; choose from …`.
- `@acme/ui: its CSS is undefined, not a string.` — um source devolveu algo que não é texto CSS, o que é um bug nesse source; reporte ao pacote dele.
- `./src/app.css: @import "./other.css" would follow the rules of ./src/vendor.css in the output, where browsers ignore it; list ./src/app.css before ./src/vendor.css in sources.` — um navegador ignora um `@import` depois de uma regra, então o comando para em vez de escrever um que ele pularia. Liste primeiro a folha de estilos que importa, ou liste também em `sources` o arquivo que ela importa.
- `./src/app.css: @import "./other.css" follows @import "./vendor.css", which frisket replaces with rules, …` e `@import "@codenhub/styles" has conditions (layer(base)), which frisket cannot keep; import it plainly.` — um import que um source substitui vira as regras dele, como no [plugin de PostCSS](postcss.md), então as mesmas duas regras valem. Uma folha de estilos listada recebe as condições do import dela, escritas como os blocos que elas nomeiam, como `@layer base { … }`; o source de um pacote ordena as próprias camadas, que esses blocos aninhariam.
- `./src/app.css: @import "./vendor.css" has conditions (layer(base)), which frisket cannot write around the @import "./reset.css" in ./src/vendor.css; list that file in sources too, or import "./vendor.css" plainly.` — um `@import` dentro do bloco que uma condição escreve é ignorado pelos navegadores. Listar `reset.css` escreve as regras dele ali no lugar.
- `./src/app.css: @import "./bsae.css" names no file frisket can find to bundle; fix the path, or install the package it names.` — com `bundle`, um import precisa alcançar um arquivo para ser escrito no lugar dele. Corrija um erro de digitação no caminho, ou instale o pacote, como em `npm install normalize.css`.
- `src/fonts.css: @import "https://fonts.googleapis.com/css2?family=Inter" would follow the rules of src/base.css in the output, where browsers ignore it; import src/fonts.css before src/base.css.` — com `bundle`, as regras de cada arquivo caem onde estava o import dele, então um import de URL num arquivo importado depois cai depois delas. Importe esse arquivo primeiro, ou mova o `@import` da URL para o topo da primeira folha de estilos. Um erro de condições que nomeia um import desses diz para importar o arquivo externo sem condições, já que uma URL não pode ser listada em `sources`.
- `./src/app.css:4: no source composes "btn"` — um `@compose` numa folha de estilos `css(file)` que o comando não consegue expandir. [Compondo classes](composing.md#erros) lista cada mensagem.
- `./src/app.css:1002: nests more than 1000 levels deep` — uma folha de estilos aninhada além de 1.000 níveis, ou um seletor com mais de 1.000 parênteses, gerados por uma ferramenta. Veja [Uma folha de estilos aninha níveis demais](troubleshooting.md#uma-folha-de-estilos-aninha-níveis-demais). Nada é escrito.
- `./src/app.css:18: a nested selector, with its parents written in, passes 1,000,000 characters` — listas de seletores aninhadas umas nas outras, geradas por uma ferramenta, multiplicam o comprimento dos seletores abaixo delas. Veja [Um seletor aninhado é longo demais](troubleshooting.md#um-seletor-aninhado-é-longo-demais). Nada é escrito.

**Minificação**

- `lightningcss cannot minify the stylesheet: …` — seguido do motivo dado pelo Lightning CSS, normalmente um source que devolveu CSS que ele não consegue interpretar. Faça o build com `--no-minify` para ler o que os sources devolveram.
- `cannot load lightningcss: …` — o pacote está instalado, mas não carrega, como quando falta o binário nativo dele para esta plataforma. Reinstale-o, ou remova-o para escrever a folha de estilos sem minificação.

## A seguir

[Plugin de Vite](vite.md) cobre o mesmo build dentro do Vite, onde o projeto é lido para você e a folha de estilos se atualiza enquanto você trabalha. Se você não usa o Vite, pule para [Plugin de PostCSS](postcss.md) ou [Escrevendo um source](writing-a-source.md).
