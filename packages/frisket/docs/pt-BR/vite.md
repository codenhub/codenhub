---
title: Plugin de Vite
description: Configuração, como os imports são substituídos, uma folha de estilos Sass, Less ou Stylus, a folha de estilos do próprio source, atualização ao vivo, como pegar o que um script adiciona, vite build --watch e os erros do plugin.
order: 4
source: acef1c54a996c6677fd7c7ecc14d1269b36b8031
---

# Plugin de Vite

O `frisket/vite` roda o build dentro do Vite. Ele lê todos os arquivos sob a raiz do Vite quando o Vite inicia, troca cada folha de estilos que um source substitui pela cópia reduzida dela e reescreve essa cópia enquanto você edita, então uma classe que você adiciona a um componente já tem a regra dela na página antes de você tirar os olhos do teclado.

## Configuração

```js
// vite.config.mjs
import frisket from "frisket/vite";
import { defineConfig } from "vite";

import config from "./frisket.config.mjs";

export default defineConfig({
  plugins: [frisket(config)],
});
```

O `frisket(config)` recebe o mesmo objeto que um [arquivo de configuração](configuration.md) exporta, importado como acima ou escrito ali mesmo. O `content` é opcional aqui: o plugin já lê o projeto inteiro, e o `content` adiciona arquivos de fora da raiz do Vite, com cada entrada lida em relação a essa raiz. O `sources` também é: sem nenhum, o plugin reduz cada arquivo `.css` do seu projeto a que um import chega, como explica [Sem nenhum source](configuration.md#sem-nenhum-source), enquanto uma folha de estilos Sass, Less ou Stylus vai inteira até você listá-la, como mostra [Uma folha de estilos Sass, Less ou Stylus](#uma-folha-de-estilos-sass-less-ou-stylus).

O `frisket()` sem argumento lê ele mesmo o arquivo de configuração: o primeiro entre `frisket.config.js`, `.mjs`, `.ts` e `.mts` na pasta de onde você roda o Vite. O Vite precisa dos plugins antes de iniciar, então o arquivo é carregado do jeito que o `require()` carrega um módulo ES, coisa que o Node.js 24 faz. Isso descarta uma coisa só: um arquivo de configuração que usa `await` no nível superior falha com `cannot load frisket.config.mjs: it awaits at its top level, so pass its config to the plugin instead`. Importe-o e passe-o, como acima, e o `await` não é problema.

Depois, importe as suas folhas de estilos exatamente como antes. Nada muda no seu código:

```js
// src/main.js
import "./vendor/widgets.css";
```

Com `css("./src/vendor/widgets.css")` entre os sources, esse import agora carrega a cópia reduzida. O `frisket` e o `vite` precisam estar instalados no projeto; o `vite` 5.0.0 ou mais recente funciona, no Node.js 24 ou mais recente.

Um segundo argumento guarda o que só o plugin de Vite lê. Hoje é o `guard`, que [pega o que um script adiciona](#pegando-o-que-um-script-adiciona) no `vite dev`, ligado a menos que você passe `frisket(config, { guard: false })`.

## Como um import é substituído

Um source que substitui imports, como fazem o `css(file)` e o `@codenhub/styles`, lista os imports que substitui. Para cada um, o plugin escreve o CSS reduzido num arquivo na pasta de cache dele e aponta cada import do original para esse arquivo.

**O import de um pacote** é reconhecido pelo nome exato, por meio do `resolve.alias`. O `@codenhub/styles` é substituído e o `@codenhub/styles/tw` não, a menos que o source também o liste. Uma query, como em `@codenhub/styles?inline`, é mantida.

**O import de uma folha de estilos** é reconhecido pelo arquivo a que ele chega, seja qual for a grafia do import. Com `"./node_modules/bootstrap/dist/css/bootstrap.css"` em `sources`, cada um destes carrega a cópia reduzida:

```js
// src/main.js
import "bootstrap/dist/css/bootstrap.css";
```

```css
/* src/app.css */
@import "bootstrap/dist/css/bootstrap.css";
@import url("bootstrap/dist/css/bootstrap.css");
@import "~bootstrap/dist/css/bootstrap.css";
@import "bootstrap"; /* o arquivo que o campo "style" do pacote nomeia */
```

```scss
// src/app.scss
@use "bootstrap/dist/css/bootstrap"; // também @forward, sem .css
@import "bootstrap/dist/css/bootstrap.css"; // um import de CSS puro, com .css
```

Um caminho relativo, como `./vendor/widgets.css` a partir de `src/main.js` ou `../vendor/widgets.css` a partir de `src/app/app.css`, um caminho a partir da raiz, um nome sem caminho que uma folha de estilos dá para um arquivo ao lado dela, como `@import "widgets.css"`, e um alias seu contam todos do mesmo jeito, exceto um alias no `@import` de uma folha de estilos que nomeia o arquivo com outro nome, como `@import "@theme"` para `vendor/widgets.css`, o que faz o arquivo ir inteiro; escreva ali o nome do arquivo, como `@vendor/widgets.css`. O nome de um pacote sozinho é lido como o Vite o lê para uma folha de estilos: a entrada `exports["."]` dele sob a condição `style`, senão o campo `style` dele. Uma query, como em `?inline`, é mantida.

Qualquer outro arquivo fica inteiro, mesmo um com o mesmo nome ou as mesmas regras. Isso inclui outra cópia da folha de estilos listada: com `bootstrap.css` listada, `import "bootstrap/dist/css/bootstrap.min.css"` carrega o arquivo minificado inteiro. Liste o arquivo que o seu código importa, ou importe o arquivo que você listou.

Os caminhos relativos de `@import` e `url()` da cópia reduzida são reescritos para chegar aos mesmos arquivos a partir da pasta de cache, então as fontes e imagens dela continuam resolvendo e o Vite continua empacotando-as. Um `@import` de outra folha de estilos que `sources` lista chega, em vez disso, à cópia reduzida dessa folha de estilos, então, com `app.css` e `base.css` listadas, `@import "./base.css"` em `app.css` faz o `base.css` ir reduzido também, em qualquer profundidade. Um `@import` de um pacote, como `@import "bootstrap-icons/font/bootstrap-icons.css"`, fica como está escrito, e o comentário `sourceMappingURL` do original é descartado, já que esse map descreve o arquivo sem redução.

### Quando nenhum import chega a uma folha de estilos listada

Depois de um build, o plugin avisa sobre cada folha de estilos de `css(file)` a que nenhum import chegou, já que nada foi reduzido para ela:

```text
frisket/vite: no import reached node_modules/bootstrap/dist/css/bootstrap.css, so nothing was trimmed for it; import the file sources lists, as an import of another copy of it, such as a .min.css, ships whole.
```

Ou o projeto importa outra cópia, como acima, e ela vai inteira, ou não importa nenhuma e a folha de estilos nem faz parte do build. Importe o arquivo que `sources` lista, ou remova-o de `sources`. O source de um pacote a que nenhum import chegou ganha uma linha própria, `no import of "@codenhub/styles" reached the build, so none of its CSS was written.` Um build do lado do servidor, como a passada de SSR de um framework, não avisa nada, já que é o build do cliente que faz os imports; nem um source cujo import [o seu próprio alias](#o-seu-próprio-alias-vence) mantém, sobre o qual o aviso já veio quando o Vite iniciou.

Sem `sources`, uma folha de estilos do projeto a que nenhum import chega não ganha linha. Um build que não chegou a nenhuma delas imprime uma:

```text
frisket/vite: no import reached a .css file of the project, so nothing was trimmed; import the stylesheet to trim, or list a package's in sources.
```

### Source maps em desenvolvimento

Ative os source maps de CSS no Vite com `dev: { sourcemap: { css: true } }` no Vite 8.4 e posteriores, ou `css: { devSourcemap: true }` nas versões anteriores. Com `css("./src/widgets.css")`, clicar numa regra no DevTools abre a linha original dela em `src/widgets.css`, mesmo quando a redução removeu regras acima dela. Uma regra produzida por `@compose` aponta para a regra que pediu por ela.

O map inclui a folha de estilos original, com as regras que a redução tirou. Sources que geram CSS a partir de código não têm folha de estilos original para mapear. O build de produção do Vite não emite map para o CSS extraído, mesmo com `build.sourcemap` ativado.

### O seu próprio alias vence

Quando o seu `resolve.alias` já mapeia o import de um pacote que um source substituiria, o plugin mantém o seu alias e não mexe nesse import. Ele avisa uma vez quando o Vite inicia, e o build segue com a folha de estilos sem redução:

```text
frisket/vite: resolve.alias already maps "@codenhub/styles", so that import keeps your alias and is not replaced; remove the alias to replace it.
```

Um alias para um nome mais longo, como `@codenhub/styles-extra`, não conta. Os outros imports que o source lista continuam sendo substituídos.

### Uma URL `pkg:` do Sass

O importer de pacotes do próprio Sass, que você adiciona a `css.preprocessorOptions.scss.importers` como `new NodePackageImporter()`, carrega uma URL `pkg:` sem perguntar ao Vite. Então o plugin reescreve a URL antes de o Sass compilar, para o arquivo que esse importer carregaria: `@use "pkg:bootstrap/dist/css/bootstrap"` chega ao `bootstrap.css` listado, e `@use "pkg:@codenhub/styles"` à cópia reduzida, como faz `@use "@codenhub/styles"`.

O nome de um pacote sozinho é lido como o Sass o lê, não como o Vite: a primeira das condições `sass`, `style` e `default` que o `exports` dele lista, senão o campo `sass` dele antes do campo `style`. Um pacote cuja entrada Sass vem primeiro entrega o Sass dele, e o CSS listado dele não faz parte do build. Uma URL que o plugin lê de um jeito diferente do Sass, como `pkg:kit/dist` para o `index.css` de uma pasta, faz a folha de estilos ir inteira, e o build [avisa que nenhum import chegou a ela](#quando-nenhum-import-chega-a-uma-folha-de-estilos-listada). Nos dois casos, liste em vez disso o arquivo Sass que contém o `@use`, como `css("./src/styles.scss")`: o plugin então reduz tudo o que o Sass compilou dentro dele, incluindo o Sass ou o CSS do pacote, como descreve [Uma folha de estilos Sass, Less ou Stylus](#uma-folha-de-estilos-sass-less-ou-stylus).

## Uma folha de estilos Sass, Less ou Stylus

Liste a folha de estilos que o seu código importa pelo caminho dela, e mantenha o import:

```js
// frisket.config.mjs
export default {
  sources: ["./src/styles.scss"],
};
```

```js
// src/main.js
import "./styles.scss";
```

O Vite compila o `styles.scss` como sempre, e o plugin reduz o CSS que o Vite compilou antes de ele chegar à página. O import não é reescrito, e nada é escrito na pasta de cache para ele.

- **Cada compilação é lida de novo.** Em dev, uma edição no `styles.scss` ou num partial que ele usa aparece reduzida, assim como uma classe que você adiciona a um componente. Um build entrega o CSS reduzido e registra a linha que diz quanto ficou, medida no CSS compilado, como `frisket/vite: src/styles.scss: kept 5210 of 48900 bytes, 89% trimmed`.
- **O `?inline` é reduzido.** O `?raw` e o `?url` ficam como estão, já que entregam o próprio Sass ou a URL dele em vez de CSS.
- **O guard** em dev testa também os seletores removidos dela, e o [relatório](configuration.md#report) os lista.
- **O [`@compose`](composing.md) nela compõe as próprias classes dela**, lidas do CSS que o Vite compilou. É listá-la que faz isso: uma folha de estilos Sass, Less ou Stylus não listada não oferece classes próprias, já que o `frisket` lê uma que ele não reduz do jeito que você a escreveu, o que não é CSS.
- **Liste o arquivo que um script ou uma página importa.** Um partial que outra folha de estilos puxa com `@use` é compilado dentro dessa folha de estilos, então nenhum import chega a ele, e o build avisa:

  ```text
  frisket/vite: no import reached src/scss/_buttons.scss, so nothing was trimmed for it; list the stylesheet a script or page imports, which Sass, Less, or Stylus compiles the files it uses into.
  ```

[Configuração](configuration.md#uma-folha-de-estilos-sass-less-ou-stylus) lista o que vale em todas as rotas.

## A folha de estilos do próprio source

Um source também pode entregar uma folha de estilos própria, que não substitui nada: o `@codenhub/icons` escreve as regras dos ícones que um projeto usa como o módulo `virtual:icons.css`, e deixa o import de `@codenhub/icons` como as regras base. O plugin vincula um módulo assim em cada página HTML que o Vite serve ou gera no build:

- **Em dev**, como um `<script type="module">` no `<head>`, que o Vite atualiza no lugar quando o CSS muda.
- **Num build**, como um `<link rel="stylesheet">` para um arquivo CSS que o build emite, como `assets/icons-<hash>.css`. Um link, em vez de um `<style>` inline, faz ele continuar carregando sob uma Content Security Policy que recusa estilos inline.

Um build sem página HTML, como uma biblioteca ou um framework que escreve o próprio HTML, não ganha link. Importe o módulo a partir do seu entrypoint JavaScript, pelo nome que o source dá a ele:

```js
import "virtual:icons.css";
```

## Atualização ao vivo

O servidor de desenvolvimento acompanha cada arquivo que o plugin leu, sem você recarregar nada na mão:

- **Um arquivo alterado, criado ou apagado** sob a raiz é lido de novo. Quando o conjunto de classes do projeto mudou, as cópias reduzidas cujos bytes mudam são reescritas, e o Vite as atualiza no lugar. Uma mudança que nomeia as mesmas classes não manda atualização própria.
- **Um arquivo HTML** não tem módulo para atualizar, então o Vite recarrega a página, e a página recarregada recebe a nova folha de estilos.
- **Um `.gitignore`** criado, alterado ou apagado muda quais arquivos são lidos, então a raiz inteira é lida de novo. Um acima da raiz só é acompanhado quando já existia quando o Vite iniciou.
- **Um arquivo fora da raiz** que o `content` nomeia também é acompanhado, assim como um arquivo novo criado numa pasta de onde uma entrada de `content` lê, exceto sob `node_modules`, que o watcher do Vite deixa de fora.
- **Uma folha de estilos que não pode ser escrita** mostra o erro dela na página e no terminal, e é escrita na próxima mudança.

Um source `css(file)` lê a folha de estilos dele de novo quando ela muda. Quando a edição muda as classes que a folha de estilos define, o plugin lê o projeto de novo, já que são elas que decidem quais palavras são classes; uma edição que as deixa como estavam, como uma cor nova, não lê nenhum outro arquivo de novo. Uma edição nela aparece ao vivo, como aparece uma edição nos arquivos que nomeiam as classes dela.

O plugin [avisa sobre um bloco não fechado](troubleshooting.md#um-bloco-nunca-é-fechado) pelo logger do Vite quando lê uma folha de estilos de `css(file)`, inclusive quando você a edita.

Depois de um build, o plugin registra pelo logger do Vite quanto de cada folha de estilos de `css(file)` ele manteve, uma vez só, sejam quantos forem os ambientes do build: `frisket/vite: src/site.css: kept 5210 of 48900 bytes, 89% trimmed`. Os dois tamanhos são da folha de estilos como o plugin a escreve para o Vite, antes de o Vite minificar: o primeiro é a cópia reduzida, e o segundo a folha de estilos inteira, com cada [`@compose`](composing.md) expandido e os caminhos reescritos como os da cópia, então a porcentagem é o que a redução removeu. Só uma folha de estilos a que um import chegou ganha linha; uma a que nenhum import chegou ganha [o aviso acima](#quando-nenhum-import-chega-a-uma-folha-de-estilos-listada) no lugar. O servidor de desenvolvimento não registra tamanhos, já que ele reduz de novo a cada mudança.

Uma folha de estilos que compõe a partir de uma folha de estilos de `css(file)` também se atualiza quando você edita a folha de onde ela compõe: mude o `.btn` em `vendor/kit.css`, e o `src/app.css`, cujo `.btn-save` compõe `btn`, recebe as regras novas, sem reiniciar nada.

## Pegando o que um script adiciona

Uma classe que um script adiciona enquanto a página roda, como o `show` que o script do Bootstrap põe num dropdown aberto, não está escrita em nenhum dos seus arquivos, então a redução descarta a regra dela e o dropdown nunca abre. No `vite dev`, o plugin fica de olho nisso em cada página: quando um elemento casa com um seletor que a redução removeu, o terminal avisa, na primeira vez que você abre o dropdown. Bem melhor do que ficar sabendo por um usuário depois do deploy.

```text
frisket/vite: .dropdown-menu.show (bootstrap.css) matched an element at /docs; add to keep: [".show"]
```

Adicione o que ele nomeia ao [`keep`](configuration.md#keep) e a regra volta, em dev e no build. O console da página mostra a mesma linha.

- **Ele cobre o que a redução remove de uma folha de estilos de `css(file)`.** O source de um pacote que gera o próprio CSS, como o `@codenhub/styles`, só escreve uma regra para uma classe que encontra, então não remove nada para relatar.
- **Ele relata e não muda nada.** A regra continua descartada até o `keep` nomeá-la, então a página em dev fica igual à página que um build entrega.
- **Cada seletor é relatado uma vez** enquanto o servidor roda, a partir da primeira página que casa com ele; uma página carregada depois disso não o testa mais. Quando um plugin serve dois servidores, como no Nuxt, isso vale para os dois. Um seletor que o navegador não consegue testar é relatado como casamento, com o motivo, em vez de ser pulado.
- **Ele testa a página quando ela carrega e sempre que um elemento é adicionado ou um atributo muda**, então também pega o HTML que um componente em `node_modules` ou um CMS coloca na página.
- **Ele só vê o que você faz.** Um menu que ninguém abre numa sessão nunca é testado; o [`frisket check`](command.md#conferindo-as-páginas-geradas) nas páginas geradas e as páginas de [Frameworks CSS](frameworks/index.md) cobrem o resto.
- **Um build não entrega nada disso**, e o `vite preview` também não. Em dev ele adiciona um módulo, com os seletores removidos: cerca de 2,7 MB para o Bootstrap inteiro, servido da sua máquina.
- **Toda página em dev o carrega**, por meio de cada folha de estilos que o Vite serve e do próprio cliente do Vite, `/@vite/client`. Então um framework que escreve o próprio HTML e coloca as folhas de estilos inline, como o Astro faz, também o recebe.

Quando o Vite encaminha o console da página para o terminal, como o Vite 8 faz quando detecta um agente de IA, ele imprime a linha da página e o plugin não imprime nenhuma própria.

`frisket(config, { guard: false })` o desliga.

### `vite build --watch`

Um build em modo watch acompanha cada arquivo que o plugin leu, então alterar ou apagar um deles refaz o build com as classes novas, mesmo um arquivo que nenhum módulo importa, como um template. Um arquivo criado sob a raiz enquanto o build roda é lido no próximo rebuild, mas criá-lo não dispara um: salve qualquer arquivo que o build acompanha, ou reinicie. Cada rebuild lê de novo só um arquivo criado, ou um cujo tamanho ou datas mudaram, desde o build anterior. Uma mudança dispara um único rebuild: o plugin adiciona a `build.watch.exclude` a pasta onde escreve suas cópias, dentro da pasta de cache do Vite, já que as escreve antes do build que as lê.

### `vite preview`

O `vite preview` serve um build pronto, então o plugin não lê nem escreve nada ali. No Vite 5.0.x, que não avisa os plugins sobre o preview, ele ainda lê o projeto e escreve os arquivos dele, sem causar dano; o 5.1.0 e os mais recentes pulam isso.

## A pasta de cache

As cópias reduzidas ficam em `frisket/` dentro da pasta de cache do Vite, `node_modules/.vite` por padrão, numa subpasta por configuração, então duas configurações de um mesmo projeto nunca compartilham um arquivo. Cada arquivo só é reescrito quando os bytes dele mudam, então dois servidores no mesmo projeto não reescrevem os arquivos um do outro. Um cache apagado enquanto o servidor roda é escrito de novo na próxima mudança.

Você nunca importa dela, nunca a commita nem a limpa na mão; na maioria dos dias dá para esquecer que ela existe. Se a pasta de cache do Vite for somente leitura, como em alguns executores de CI, aponte o `cacheDir` do Vite para uma pasta em que o build possa escrever.

## Erros

Todo erro começa com `frisket/vite:`, para você saber qual plugin parou o build. O Vite o imprime e para o build ou a inicialização do servidor.

- `frisket/vite: this plugin needs Node.js 24 or newer; this is Node.js 18.20.4.` — lançado quando a sua configuração do Vite chama `frisket()`. Atualize o Node.js.
- `frisket/vite: guard must be true or false, as in frisket(config, { guard: false }); it is "false".` e `frisket/vite: the second argument must be an object, as in frisket(config, { guard: false }).`
- `frisket/vite: no frisket.config.js, frisket.config.mjs, frisket.config.ts, or frisket.config.mts in /home/me/app; write one that lists the sources, or pass frisket({ sources: [...] }).` — o `frisket()` foi chamado sem configuração, e a pasta de onde o Vite roda não tem arquivo de configuração. Rode o Vite a partir da raiz do projeto, ou passe a configuração.
- `frisket/vite: cannot load frisket.config.mjs: it awaits at its top level, so pass its config to the plugin instead` — importe o arquivo na sua configuração do Vite e passe o que ele exporta, como em [Configuração](#configuração). Qualquer outro motivo para o arquivo não carregar vem depois de `cannot load frisket.config.mjs:`, nas palavras do Node.js.
- `frisket/vite: frisket.config.mjs exports a list of configs, which only the frisket command builds, each as its own output; a plugin takes one config, so export one object, or pass frisket({ sources: [...] }).` — uma [lista de configurações](configuration.md#várias-folhas-de-estilos) é para o comando. Passe ao plugin uma delas, como `frisket(configs[0])`, ou uma configuração que liste todas as folhas de estilos que o build importa.
- `frisket/vite: the configuration: unknown key "keeps"; did you mean "keep"?` — uma chave que a configuração não tem, geralmente escrita errado; quando nenhuma é parecida, a mensagem lista as chaves que ela tem. O `guard` não é uma delas: passe-o no segundo argumento, como `frisket(config, { guard: false })`.
- `frisket/vite: the configuration: source 1 is not a source; it needs a name, isClass, and css.` — geralmente a função de source de um pacote listada sem ser chamada.
- `frisket/vite: the configuration: source 1, @acme/badges, has no delivery; give it { replaces: ["…"] } or { module: "…", after: "…" }.` — um source escrito sem [`delivery`](writing-a-source.md#delivery).
- `frisket/vite: the configuration: keep holds "table td", which is not one element, class, id, attribute, or custom property name; …` — uma entrada de `keep` que é um seletor inteiro, ou um atributo com valor. Escreva cada nome separado.
- `frisket/vite: content must be an array of paths or globs, as in content: ["../shared/**/*.html"].` e `frisket/vite: content holds an empty entry; remove it or name a path or glob.`
- `frisket/vite: content "../shared/**/*.htm" matches no file in /home/me/app; check the path, which is read from the Vite root.` — ou uma causa mais provável, quando ele consegue identificar: uma pasta, um curinga para dentro de `node_modules` ou um `[` num nome. [Solução de problemas](troubleshooting.md#uma-entrada-de-content-não-corresponde-a-nenhum-arquivo) traz as correções.
- `frisket/vite: cannot read "src/secret.txt" (EACCES); fix its permissions or add it to .gitignore.` — para um arquivo de `content`, a sugestão é removê-lo do `content`; para um `.gitignore` ilegível, removê-lo.
- `frisket/vite: cannot write to "/home/me/app/node_modules/.vite/frisket/…": permission denied (EACCES); fix that, or set cacheDir to a folder you can write to.`
- `frisket/vite: a file changed before the plugin read the project; restart Vite.` — uma mudança chegou antes de a inicialização terminar. Reinicie.
- `frisket/vite: src/app.css:4: no source composes "btn"` — um `@compose` que o plugin não consegue expandir. [Compondo classes](composing.md#erros) lista cada mensagem.
- `frisket/vite: src/app.css:1002: nests more than 1000 levels deep` — uma folha de estilos aninhada além de 1.000 níveis, ou um seletor com mais de 1.000 parênteses. Veja [Uma folha de estilos aninha níveis demais](troubleshooting.md#uma-folha-de-estilos-aninha-níveis-demais).
- `frisket/vite: src/app.css:18: a nested selector, with its parents written in, passes 1,000,000 characters` — listas de seletores aninhadas umas nas outras multiplicam o comprimento dos seletores abaixo delas. Veja [Um seletor aninhado é longo demais](troubleshooting.md#um-seletor-aninhado-é-longo-demais).

Um source que falha é nomeado na mensagem, como descreve [O comando](command.md#erros).

## A seguir

O [plugin de PostCSS](postcss.md) faz o mesmo para um build que roda o PostCSS sem o Vite. Se você usa Vite, pule para [Escrevendo um source](writing-a-source.md) ou [Solução de problemas](troubleshooting.md).
