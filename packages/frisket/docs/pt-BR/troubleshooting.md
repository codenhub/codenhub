---
title: Solução de problemas
description: Uma regra que falta, uma regra que deveria ter saído, uma entrada de content que não casa com nada, e onde cada erro é explicado.
order: 8
source: 277e53bb3cce08dc0440266e969e8fe970aeda29
---

# Solução de problemas

Saiu no build algo que não devia, ou ficou de fora algo que devia. Esta página parte do sintoma e volta até a causa, já que o sintoma é o que você tem em mãos. A página de cada rota lista as mensagens de erro dela por completo: [o comando](command.md#erros), [o plugin de Vite](vite.md#erros) e [o plugin de PostCSS](postcss.md#erros).

## Uma classe não tem regra

Comece com [`frisket why .card`](command.md#por-que-uma-regra-ficou-ou-saiu), passando a mesma configuração, as mesmas folhas de estilos e o mesmo content do seu build. Ele mostra quem reivindicou a classe e o que faltou a cada seletor descartado. Se a regra nem chegou até ali, confira, nesta ordem:

1. **O arquivo é lido?** O comando só lê os arquivos que `--content` e `content` nomeiam, ou o projeto inteiro quando eles não nomeiam nenhum; uma pasta de templates que você esqueceu é invisível para ele. Os plugins leem a raiz do projeto, mas pulam o que o `.gitignore` exclui, o `node_modules`, as folhas de estilos e tudo o que está fora da raiz. Adicione o arquivo ou a pasta dele ao `content`. [Encontrando classes](finding-classes.md#as-rotas-leem-arquivos-diferentes) lista todas as regras.
2. **O nome está escrito por inteiro?** Uma classe montada em tempo de execução, como `` `btn-${size}` ``, nunca é encontrada, porque o `frisket` lê texto e não roda nada. O build avisa quando vê um código assim, como mostra [Encontrando classes](finding-classes.md#nomes-montados-em-tempo-de-execução), e o `frisket why .btn-lg` nomeia o arquivo. Nomeie os tamanhos no [`keep`](configuration.md#keep), como `keep: [".btn-{sm,lg}"]`, ou escreva cada nome completo nos seus arquivos.
3. **O source está em `sources`?** Instalar um pacote não faz nada até a configuração listar o source dele.
4. **É uma variante que o `css(file)` não consegue escrever?** O `md:card` só ganha regra de uma folha de estilos comum quando essa folha de estilos já compila o `.md\:card` ela mesma. [Configuração](configuration.md#o-que-ela-não-faz) explica por quê.
5. **Ela está dentro de uma regra aninhada?** Uma regra aninhada em outra também precisa das classes da regra de fora: `.card { .title { … } }` é `.card .title`, então um template que só nomeia `title` não mantém nada. É o que o navegador faz também; a regra nunca teria como se aplicar.
6. **No PostCSS, o import ainda está lá quando o `frisket` roda?** Se o `postcss-import` rodar primeiro, ele coloca a folha de estilos inteira no lugar do import e o `frisket` não encontra nada para substituir. Ponha o `frisket(config)` primeiro em `plugins`.
7. **No Vite, um alias seu mapeia o import?** O plugin avisa uma vez na inicialização, `resolve.alias already maps …`, e deixa esse import sem redução. Remova o alias.

## Falta a regra de um elemento, id ou atributo

Tente primeiro [`frisket why table`](command.md#por-que-uma-regra-ficou-ou-saiu), `frisket why "#main"` ou `frisket why "[data-state]"`, com as entradas do seu build.

Uma regra como `table { … }`, `#main { … }` ou `[data-state] { … }` só vai para a saída quando um arquivo que o `frisket` lê mostra o nome no papel dele: uma tag `<table>` ou uma string `"table"`, um `id="main"`, um atributo `data-state`. HTML que só chega à página em tempo de execução, vindo de um CMS, de um banco de dados ou de um componente dentro de `node_modules`, nunca é lido, e nem um atributo definido por `setAttribute` com um nome montado em tempo de execução. Um comentário ou texto corrido não conta mais, como explica [Encontrando classes](finding-classes.md#cada-arquivo-pela-linguagem-dele). Nomeie-o no [`keep`](configuration.md#keep), como `keep: ["table", "#main", "[data-state]"]`, ou escreva-o como string ao lado do código que o renderiza.

## Uma regra falta só no site gerado

Se um CMS ou um componente escreve HTML que os seus templates nunca mencionam, [confira as páginas geradas](command.md#conferindo-as-páginas-geradas). Com `sources` e `content` na sua configuração, rode:

```sh
npm install -D htmlparser2 css-select
npx frisket check --pages "dist/**/*.html"
```

Se ele listar `.article table` e disser para manter `"table"`, abra a página que ele nomeia. Se a tabela deve mesmo estar ali, adicione `"table"` ao [`keep`](configuration.md#keep) e refaça o build. Se o check passar mas a regra continuar faltando, olhe o HTML no disco. Uma tabela que um script insere depois que a página carrega também precisa do `keep`; no Vite, [o servidor de desenvolvimento a nomeia](vite.md#pegando-o-que-um-script-adiciona) quando o script roda.

## Uma regra que nada usa é entregue

Comece com [`frisket why .card`](command.md#por-que-uma-regra-ficou-ou-saiu), com as entradas do seu build. Siga o arquivo e a linha que ele dá, ou confira a entrada de `keep` que ele nomeia. Se a lista de convidados for comprida, pergunte por um seletor só, como em `frisket why ".nav .dropdown-menu"`.

O `frisket` mantém uma regra sempre que não consegue provar que ela não é usada. Os motivos de sempre:

- **Um arquivo mostra o nome.** Uma string que por acaso é `"card"` mantém `.card`, o `<table>` de uma fixture de teste mantém `table { … }`, e qualquer arquivo Markdown mantém os elementos que o Markdown renderiza, `table` e `pre` entre eles. Um arquivo lido como palavras, como `.json`, `.yaml` ou `.py`, mostra cada palavra que contém. É o preço de ler sem rodar: uma regra a mais, nunca uma a menos. Deixe o arquivo de fora com uma entrada `!` no `content`, como `"!**/*.stories.*"` para stories, ou estreite os seus globs de `--content`.
- **A saída do build é lida de volta.** No PostCSS, uma pasta de build que o `.gitignore` não exclui é lida como qualquer outra, e ela nomeia cada classe que o seu último build manteve. Ignore-a. O comando nunca lê a própria saída, e pula qualquer arquivo que comece com `/*! frisket */`.
- **Uma cópia da folha de estilos de um pacote é lida.** Uma cópia que o source não reconhece, como uma que você editou, nomeia cada classe que contém. Deixe essa pasta fora do `--content`, ou deixe-a de fora com uma entrada `!`, como `"!vendor/**"`.
- **A regra não precisa de nada que o `frisket` confira.** `body`, `:root`, `[open]`, `@font-face`, `@keyframes` e `@property` sempre ficam, já que toda página tem um body e uma raiz, e o próprio navegador define o `open`.
- **Uma classe dentro de `:not()` ou `:where()`.** O `.card:not(.flush)` só precisa de `card`. Uma regra só é descartada quando falta uma classe que ela exige.
- **O import não acerta o source.** Importe um pacote pelo nome que o source dele substitui, como `@codenhub/styles`. Um caminho para dentro da pasta `dist/` dele não acerta. No PostCSS, o Sass compila para dentro o que um `@use` carrega antes de o plugin rodar, então liste o seu próprio arquivo Sass, ou escreva ali um `@import` de CSS puro com `.css`, como explica [o plugin de PostCSS](postcss.md#quais-imports-ele-substitui). Para `css(file)`, confira se o import chega a esse mesmo arquivo. Se o PostCSS processa o arquivo diretamente, passe o caminho dele como `from` para o plugin conseguir reconhecê-lo.

## Uma folha de estilos listada vai inteira no Vite

```text
frisket/vite: no import reached node_modules/bootstrap/dist/css/bootstrap.css, so nothing was trimmed for it; import the file sources lists, as an import of another copy of it, such as a .min.css, ships whole.
```

O plugin reduz o arquivo que `sources` lista e mais nada. Um import de `bootstrap.min.css` com `bootstrap.css` listada chega a outro arquivo, que vai inteiro. Importe o arquivo que você lista, e deixe o Vite minificá-lo. Se nada importa a folha de estilos, ela nunca fez parte do build: remova-a de `sources`. [O plugin de Vite](vite.md#quando-nenhum-import-chega-a-uma-folha-de-estilos-listada) traz o resto. No PostCSS, o mesmo import vai inteiro sem aviso, então confira qual arquivo a folha de estilos importa.

```text
frisket/vite: no import reached src/scss/_buttons.scss, so nothing was trimmed for it; list the stylesheet a script or page imports, which Sass, Less, or Stylus compiles the files it uses into.
```

Um partial de Sass é compilado dentro da folha de estilos que o puxa com `@use`, e só essa folha de estilos chega ao Vite. Liste a folha de estilos que o seu script ou a sua página importa, como `src/styles.scss`, no lugar do partial.

## Um build diz que nada foi reduzido

```text
frisket/vite: no import reached a .css file of the project, so nothing was trimmed; import the stylesheet to trim, or list a package's in sources.
```

Sem `sources`, os plugins reduzem as folhas de estilos do seu projeto a que um import chega, e este build não chegou a nenhuma. Veja como a folha de estilos chega:

- **Ela vem de um pacote,** como a do Bootstrap. A folha de estilos de um pacote só é reduzida depois de listada: adicione-a a `sources` pelo caminho dela, como `"./node_modules/bootstrap/dist/css/bootstrap.css"`.
- **Ela está em `public/`,** que o Vite copia como está, sem import. Mova-a para perto dos seus scripts e importe-a, como `import "./app.css";`.
- **Ela é Sass, Less ou Stylus.** Sem `sources`, só um arquivo `.css` é reduzido. Liste a sua folha de estilos, como `sources: [css("./src/app.scss")]`, e o plugin reduz o CSS em que ela é compilada, como descreve [Uma folha de estilos Sass, Less ou Stylus](configuration.md#uma-folha-de-estilos-sass-less-ou-stylus).

O PostCSS nunca fica sabendo que um build terminou, então ele só diz `the project holds no .css file outside node_modules, so nothing was trimmed; list the stylesheet to trim in sources.` quando a pasta em que roda não tem nenhum arquivo `.css`, deixando de fora o `node_modules` e o que o `.gitignore` exclui. Rode o build a partir da raiz do projeto, ou liste a folha de estilos.

## Uma folha de estilos em sources é recusada ou não pode ser lida

```text
css(./src/app.scss): the frisket command and build() compile no Sass, Less, or Stylus; list the .css file it compiles to instead, or trim it with the Vite or PostCSS plugin, which trims the CSS your build compiles from it.
```

O comando e o `build()` leem uma folha de estilos como ela está no disco, e um arquivo Sass, Less ou Stylus só vira CSS quando o seu build o compila. Liste o arquivo `.css` em que ele é compilado, ou a folha de estilos compilada do pacote. Ou mantenha o arquivo e rode o plugin de [Vite](vite.md#uma-folha-de-estilos-sass-less-ou-stylus) ou de [PostCSS](postcss.md#uma-folha-de-estilos-sass-less-ou-stylus), que reduz o CSS que o seu build compila a partir dele.

```text
css(./src/card.module.scss): frisket trims a CSS module only as a .module.css file; leave this one out of sources, and it ships whole.
```

A etapa que compila um CSS module escrito em Sass, Less ou Stylus também renomeia as classes dele, antes de qualquer plugin vê-las. Deixe-o fora de `sources`.

```text
css(./src/app.scss): text is CSS, so it names a .css file; the CSS of a Sass, Less, or Stylus file is the one its build compiles.
```

O `css(file, { text })` recebe CSS. Nomeie a folha de estilos guardada em memória com um arquivo `.css`, como `css("./src/app.css", { text })`.

```text
cannot read bootstrap/dist/css/bootstrap.css; a package's stylesheet is listed by its path, as "./node_modules/bootstrap/dist/css/bootstrap.css": ENOENT: …
```

Um caminho em `sources` é lido a partir do diretório de trabalho, não resolvido como nome de pacote. Escreva-o a partir da raiz do projeto, começando com `./node_modules/`.

## Uma configuração não lista nenhum source

```text
frisket.config.mjs lists no sources, and no page of the project links one of its stylesheets; name the stylesheet to build, as in frisket build src/app.css --bundle, which trims each stylesheet it imports too.
```

O comando não encontrou nenhuma folha de estilos para reduzir: o `sources` da configuração está ausente ou vazio, nenhuma foi passada depois de `build`, e nenhuma página que ele leu vincula um arquivo `.css` do projeto por um caminho escrito por extenso. Um link escrito com código de template, como o `{% static 'app.css' %}` do Django, não nomeia nenhum arquivo que o comando consiga encontrar, e nem uma página que ele não lê, fora do `content`. Nomeie a folha de estilos que o seu layout vincula, e adicione `--bundle` para reduzir também as folhas de estilos do seu projeto que ela importa. A folha de estilos de um pacote só é reduzida depois de listada em `sources`, como explica [Sem nenhum source](configuration.md#sem-nenhum-source). O `build()` e o `frisket/browser` falham com `build() lists no sources` no lugar, já que nada lhes nomeia uma folha de estilos: passe `sources`.

## O comando não faz o build do que uma página vincula

```text
the stylesheets the project's pages link need a folder to be written to; name it, as in frisket build -o dist.
```

Sem folha de estilos nomeada e sem `sources`, o comando faz o build de cada folha de estilos que as suas páginas vinculam, cada uma no próprio arquivo, então o `-o` nomeia a pasta que as guarda, como `-o dist`, em vez de um arquivo. Defina o `output` da configuração como essa pasta para não precisar mais passá-lo.

```text
--report names one file, and the project's pages link 2 stylesheets; name the stylesheet to build, as in frisket build src/app.css --bundle.
```

Um relatório cobre uma folha de estilos, e as suas páginas vinculam várias. Passe depois de `build` a folha de estilos do relatório, ou dê a cada uma a própria configuração, com o próprio `report`, numa [lista de configurações](configuration.md#várias-folhas-de-estilos).

```text
the project's pages link css/app.css, which lies inside the output folder css; name another folder with -o.
```

O comando escreve cada folha de estilos que as suas páginas vinculam dentro da pasta de saída, no caminho dela no projeto, então ignora uma folha de estilos que já está dentro dessa pasta: escrevê-la substituiria o arquivo que ele lê. Aqui todas as folhas de estilos que as suas páginas vinculam estão dentro da pasta de saída, como `css/app.css` com `-o css` ou `-o .`. Passe uma pasta que não guarde nenhuma delas, como `-o dist`.

## Um plugin recusa o arquivo de configuração

O `frisket()`, sem configuração, carrega `frisket.config.js`, `.mjs`, `.ts` ou `.mts` da pasta em que o build roda. Ele falha, nomeando o arquivo:

- **`exports a list of configs, which only the frisket command builds`.** Um plugin reduz um conjunto de folhas de estilos, então recebe uma configuração. Passe a que é para ele, como `frisket(configs[0])`, ou exporte um objeto só. [Várias folhas de estilos](configuration.md#várias-folhas-de-estilos) explica a lista.
- **`cannot load frisket.config.mjs: it awaits at its top level, so pass its config to the plugin instead`.** O plugin de Vite carrega o arquivo de uma vez, como o `require` faz, o que um arquivo com `await` no nível superior recusa. Importe a configuração no `vite.config.mjs` e passe-a, como `frisket(config)`.
- **`no frisket.config.js, … in /home/me/app`.** O build roda a partir de outra pasta, ou o arquivo ainda não foi escrito. Rode a partir da raiz do projeto, ou passe a configuração.

## Uma chave da configuração é desconhecida

```text
frisket: frisket.config.mjs: unknown key "keeps"; did you mean "keep"?
```

Toda rota, o comando, o `build()` e os dois plugins, para numa chave que a configuração não tem, em vez de ignorá-la: um `keep` escrito errado não manteria nada, e um `dropUnreferenced` escrito errado não descartaria nada, os dois sem dar um pio. Renomeie a chave para a que a mensagem sugere. Ela sugere uma que difere só em maiúsculas e minúsculas, como `Content`, ou por uma ou duas letras, como `dropUnrefrenced`. Quando nenhuma é parecida, a mensagem lista em vez disso todas as chaves que uma configuração tem.

O `guard` não é uma delas, e a mensagem diz onde ele vai: ele é uma opção só do plugin de Vite e vai no segundo argumento dele, como `frisket(config, { guard: false })`, já que o comando e o plugin de PostCSS não têm uso para ele.

## Uma entrada de keep é recusada

```text
frisket: frisket.config.mjs: keep holds "table td", which is not one element, class, id, attribute, or custom property name; …
```

Uma entrada de [`keep`](configuration.md#keep) é um nome que um arquivo poderia mostrar: um elemento, uma classe, um id, um atributo sem valor ou uma custom property, como `"table"`, `".prose"`, `"#app"`, `"[data-theme]"` ou `"--brand"`. Um seletor inteiro como `"table td"` nomeia dois, então escreva cada um como uma entrada própria, ou `".prose *"` para manter tudo dentro de `.prose`.

O [`--keep`](command.md#opções) aceita as mesmas entradas, e a mensagem dele começa com `--keep: keep holds`. Ele recusa um padrão:

```text
frisket: --keep "/^modal-/" is a pattern, which the command line cannot give; …
```

O shell entrega texto ao `frisket`, que o `keep` leria como um nome. Nomeie cada classe em vez disso, com chaves para várias, como `--keep ".modal-{open,backdrop}"`, ou coloque o padrão no `keep` da configuração, como `keep: [/^modal-/]`.

## Uma entrada de content não corresponde a nenhum arquivo

Toda rota falha em vez de fazer o build sem os arquivos que você nomeou, e a mensagem nomeia a entrada. Quando o `frisket` consegue identificar o motivo, ele o diz em vez do genérico "check the path":

- **`is a folder … not a file; name the files in it, as in "templates/**/*"`.** Uma entrada nomeia arquivos, não pastas. Adicione um glob para os arquivos de dentro.
- **`a * or ** does not enter node_modules, so name the folder to read one`.** Um curinga nunca se aventura pelo `node_modules`, então as páginas de demonstração de uma dependência não conseguem manter classes. Nomeie a pasta na entrada: `"node_modules/@acme/ui/dist/**/*.js"`.
- **`a [ in a glob starts a set of characters, so write [[] for a bracket in a name`.** Um arquivo de rota como `src/routes/[slug]/page.svelte` é lido como glob. Escreva `src/routes/[[]slug]/page.svelte`, ou nomeie o arquivo exatamente, já que um caminho literal que existe é lido como está.
- **`matches only files a ! entry leaves out`.** Todo arquivo que a entrada nomeia, uma entrada `!` deixa de fora, então ela não lê nada. Remova a entrada, ou estreite a entrada `!`.
- **`is a folder, and leaves out no file`**, para uma entrada `!`. Um glob nomeia arquivos, então `!stories` não casa com nenhum dos arquivos dentro da pasta. Escreva `!stories/**`.
- **`check the path, or run from the project root`**, do comando, e **`check the path, which is read from the Vite root`** ou **`… the working directory`**, dos plugins. A entrada é relativa a essa pasta, então a mesma entrada funciona a partir de uma pasta e não de outra. Rode a partir da raiz do projeto, ou corrija o caminho.

No Vite, uma entrada que casava na inicialização e depois não casa com nada, porque o último arquivo dela foi apagado, não derruba o servidor; ela não lê nada até aparecer um arquivo.

## Um bloco nunca é fechado

```text
frisket: src/widgets.css:4: a block opened here is never closed; frisket closed it at the end of the file.
```

Procure o `{` de abertura na linha 4 de `src/widgets.css`. Adicione o `}` correspondente onde o bloco deveria terminar. Se o bloco for uma query `@media`, por exemplo, as regras que vêm depois dele podem agora só se aplicar quando a query casa.

O build continua. Para cada bloco aberto numa [folha de estilos de `css(file)`](configuration.md#uma-folha-de-estilos-sua-cssfile), o comando imprime um aviso no stderr e o [`build()`](command.md#a-partir-de-código-build) o devolve em `notices`. O Vite registra um aviso e o PostCSS o inclui em `result.warnings()`. A linha se refere ao arquivo original, mesmo que a regra seja removida.

## Uma folha de estilos aninha níveis demais

```text
frisket: src/widgets.css:1002: nests more than 1000 levels deep
```

O frisket lê uma folha de estilos de até 1.000 níveis de profundidade. Cada bloco conta um nível, seja uma regra, uma at-rule como `@media` ou uma regra aninhada em outra. Os seletores aninhados uns nos parênteses dos outros, como em `:is(:not(.a))`, contam à parte, até 1.000 num mesmo seletor. Uma folha de estilos escrita por uma pessoa fica muito abaixo dos dois limites, então procure na linha 1002 de `src/widgets.css` o que uma ferramenta gerou ali, como uma regra aninhada nela mesma várias vezes, ou muitos blocos abertos e nunca fechados.

O build para e não escreve nada. Os plugins de Vite e PostCSS falham com a mesma mensagem, depois de `frisket/vite:` ou `frisket/postcss:`. Quando o source de um pacote escreve CSS que aninha níveis demais, a mensagem nomeia o source no lugar de um arquivo, como em `@acme/ui:1: nests more than 1000 levels deep`; reporte ao pacote.

## Um seletor aninhado é longo demais

```text
frisket: src/widgets.css:18: a nested selector, with its parents written in, passes 1,000,000 characters
```

O frisket julga uma regra aninhada pelo seletor dela com os dos pais escritos dentro: cada `&` representa os seletores do pai, e um seletor sem `&` vem depois deles. Cada lista de seletores aninhada em outra multiplica o comprimento dos seletores abaixo dela. `.a,.b{` aninhado nele mesmo 20 níveis ocupa 149 bytes, e os seletores dele passam de 1.000.000 de caracteres no 18º nível. Além desse comprimento, reduzir a folha levaria minutos ou esgotaria a memória, então o frisket para.

Só uma folha de estilos hostil ou gerada chega a esse limite. Procure na linha 18 de `src/widgets.css`, a da regra cujo seletor passa dele, uma lista de seletores aninhada nela mesma várias vezes. A linha é a do arquivo como você o escreveu, antes de o `@compose` expandi-lo. Escreva essas regras sem aninhar a lista nela mesma, ou remova-as se uma ferramenta as gerou.

O build para e não escreve nada, como no caso de [uma folha de estilos que aninha níveis demais](#uma-folha-de-estilos-aninha-níveis-demais). Os plugins de Vite e PostCSS falham com a mesma mensagem, depois de `frisket/vite:` ou `frisket/postcss:`. Quando o source de um pacote escreve esse CSS, a mensagem nomeia o source no lugar de um arquivo, como em `@acme/ui:18: a nested selector, with its parents written in, passes 1,000,000 characters`; reporte ao pacote.

## Um comentário de keep não tem início ou fim

```text
frisket: src/widgets.css:12: /* frisket keep start */ has no end; frisket kept every rule after it to the end of its block.
frisket: src/widgets.css:30: /* frisket keep end */ has no start; frisket ignored it.
```

O início e o fim de um [comentário de keep](configuration.md#mantendo-uma-regra-pela-própria-folha-de-estilos) só formam par no mesmo nível: um início dentro de um bloco `@media` ou de uma regra termina no primeiro fim dentro desse mesmo bloco. Adicione o `/* frisket keep end */` que falta onde as regras mantidas terminam, ou remova o fim que sobrou de uma edição anterior. Até lá, um início mantém cada regra depois dele até o fim do bloco, o jeito seguro de errar, e um fim não faz nada.

O build continua, e o aviso chega até você como no caso de [um bloco nunca fechado](#um-bloco-nunca-é-fechado): no stderr pelo comando, em `notices` pelo `build()`, como aviso do Vite, ou em `result.warnings()` do PostCSS.

## O `@compose` recusa uma variante

```text
frisket/vite: src/app.css:4: no source gives the variant "sm" in "sm:primary"
frisket/vite: src/app.css:4: @compose takes one variant per class, not "md:hover:btn"
```

Uma classe dentro de `@compose` aceita as variantes que os seus sources listam na tabela `variants` deles, uma por classe. Para o primeiro, confira a grafia, e se o source que lista `sm` está em `sources`: uma folha de estilos de [`css(file)`](configuration.md#uma-folha-de-estilos-sua-cssfile) não lista nenhuma. Para o segundo, componha `hover:btn` numa classe própria e componha essa sob `md`. [Compondo classes](composing.md#erros) lista todos os erros de `@compose`.

## O comando não escreve a saída

`holds something this command did not write` quer dizer que o arquivo em `--output` não começa com o cabeçalho que o `frisket build` ou o `chs build` escreve, e não está vazio. O comando não substitui um arquivo que ele não consegue reconhecer como build, então um caminho digitado errado nunca apaga um template. Se for um build antigo, como a saída do `chi build`, que não tem cabeçalho, apague-o ou mova-o uma vez.

## Um import é ignorado ou recusado no PostCSS

`follows @import …, which frisket replaces with rules` e `has conditions (…), which frisket cannot keep` são o plugin protegendo você da regra do próprio CSS de que um `@import` depois de uma regra é ignorado em silêncio. [Plugin de PostCSS](postcss.md#as-regras-de-ordem-de-import) mostra cada um com a correção: mova o outro import para cima, e tire a condição do import de um pacote.

`which frisket cannot write around the @import "…"` quer dizer que uma folha de estilos listada que você importa com uma condição, como `layer(vendor)`, começa com um `@import` próprio, que cairia dentro de `@layer vendor { … }`, onde os navegadores o ignoram. No comando, liste esse arquivo em `sources` também, para que as regras dele vão para lá no lugar. No PostCSS, importe a folha de estilos sem condição, ou importe você mesmo o arquivo que ela importa, acima dela, com a mesma condição.

## Um bundle para num import

`names no file frisket can find to bundle` quer dizer que, com o [`bundle`](configuration.md#bundle) ligado, um `@import` não chega a nada no disco, e o comando não escreve uma folha de estilos cujo import daria 404. Confira o caminho, que é relativo à folha de estilos que contém o import, ou instale o pacote que ele nomeia. Um import de uma URL, como `https://…`, ou de um caminho a partir da raiz do seu site, como `/print.css`, nunca é procurado, então não é ele que está falhando.

`would follow the rules of src/base.css in the output … import src/fonts.css before src/base.css` quer dizer que um arquivo que o bundle incorpora à saída contém um `@import` de uma URL, e os arquivos importados antes dele trazem as regras deles primeiro, então o navegador o pularia. Importe primeiro o arquivo que o contém, ou mova o `@import` da URL para o topo da sua primeira folha de estilos. Com uma condição no import de fora, como `@import "./fonts.css" print`, o import da URL cairia dentro de `@media print { … }`, onde os navegadores também o ignoram: importe esse arquivo sem condição.

`names a file outside its package` quer dizer que, com o [`bundle`](configuration.md#bundle) ligado, uma folha de estilos em `node_modules` importa um arquivo fora do próprio pacote, e `resolves to …, outside the package` quer dizer que o `style`, o `exports` ou o `main` de um pacote leva para fora do pacote. O bundle escreveria esse arquivo na sua folha de estilos, então o comando para e não escreve nada. Reporte ao pacote. `is not a .css file; the bundle imports only CSS` quer dizer que um `@import` chega a um arquivo que não termina em `.css`, que o bundle não incorpora. Importe a própria folha de estilos.

## Uma cópia em assets/ é recusada

`cannot copy src/img/dot.png to static/assets/dot-1a2b3c4d.png: a file there holds other bytes` quer dizer que, com o [`bundle`](configuration.md#bundle) ligado, um arquivo que um `url()` nomeia seria copiado por cima de um arquivo diferente que já está em `assets/` ao lado da saída. Uma cópia é nomeada pelos bytes dela, então uma cópia antiga nunca colide com uma nova: o arquivo que está ali foi escrito por outra coisa, ou editado depois que o build o copiou. O comando nunca o substitui, já que ele pode ser seu, e não escreve nada. Mova ou renomeie esse arquivo, ou apague-o se você sabe que é uma cópia antiga.

`url() names src/img/missing.png, which is no file, so the bundle leaves it as written` é um aviso, não uma falha: o caminho é reescrito para chegar ao mesmo lugar a partir da saída, e nada é copiado. Isso está certo quando o seu servidor serve o caminho de outro lugar, como uma pasta que o `collectstatic` do Django reúne; caso contrário, corrija o caminho na folha de estilos.

`node_modules/kit/kit.css: url(../../.env) names a file outside its package node_modules/kit` quer dizer que, com o `bundle` ligado, uma folha de estilos em `node_modules` nomeia num `url()` um arquivo fora do próprio pacote, que o bundle copiaria para onde o seu site o serve. O comando para e não escreve nada. As suas próprias folhas de estilos podem nomear qualquer arquivo, e as de um pacote só os dele, então reporte ao pacote.

`src/app.css: @compose btn from node_modules/kit/kit.css: url(../../.env) names a file outside its package node_modules/kit` quer dizer o mesmo para uma regra que o `@compose` copia da folha de estilos de um pacote para a sua. A sua folha de estilos pode nomear qualquer arquivo, então o `url()` é julgado a partir do arquivo do pacote em que foi escrito, e só numa regra que a redução mantém. O comando para e não escreve nada. Pare de compor essa classe a partir do pacote, ou reporte ao pacote.

## Um erro nomeia um arquivo que o frisket não consegue ler

`cannot read "…" (EACCES); fix its permissions or add it to .gitignore.` Os plugins leem o projeto inteiro, e o comando também, quando nenhum `content` nomeia os arquivos dele, então um arquivo ilegível em qualquer lugar do projeto, como o volume de um banco de dados ou um socket que um container deixou para trás, para o build em vez de deixar as classes dele de fora em silêncio. Corrija as permissões dele, ou adicione-o ao `.gitignore` para ele não ser lido. Para um arquivo de `content`, a sugestão é removê-lo do `content`, e para um `.gitignore` ilegível, que é lido antes de qualquer regra se aplicar, remover o arquivo.

## O Node.js é antigo demais

`needs Node.js 24 or newer; this is Node.js …` vem do comando e dos dois plugins igualmente, antes de qualquer outra coisa rodar. O Vite 5 ainda roda no Node.js 18, então um projeto pode atender ao mínimo do Vite e ficar abaixo do mínimo do `frisket`. Atualize o Node.js.

## Ainda sem solução

Escreva um [relatório](configuration.md#report), como `frisket build --report frisket-report.json`: ele lista cada seletor removido e os nomes que faltaram a ele, então procurar nele o seletor da regra diz qual nome mostrar num arquivo ou adicionar ao `keep`. Ou faça o build com `frisket build --no-minify` e leia a saída: ela contém exatamente o que foi mantido, uma declaração por linha, o que mostra se uma classe foi encontrada. A [referência da API](../reference/index.md) (em inglês) tem a assinatura exata de cada export.
