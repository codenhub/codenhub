---
title: Sem bundler
description: Como referenciar as folhas de estilos compiladas a partir de HTML puro, Rails, Laravel, Django ou qualquer aplicação renderizada no servidor, e como gerar só as classes que você usa com o frisket.
order: 7
source: 65da069f9af73740f10fe63749ce745fde40c2ea
---

# Sem bundler

As folhas de estilos compiladas são CSS pronto: cada uma é um único arquivo, sem `@import` e sem referência a outro arquivo, e toda imagem que ela desenha vem embutida como uma URL `data:`: as máscaras do visto e do traço do checkbox e os filtros SVG de lente que o `.glass-liquid` usa. Uma página pode carregar qualquer uma delas com uma tag `<link>` simples, de qualquer servidor, sem etapa de build, e a folha de estilos não faz nenhuma requisição adicional.

O que precisa de uma ferramenta de build é o _nome_ do import. `@import "@codenhub/styles"` nomeia um pacote, e encontrar o arquivo por trás desse nome — `node_modules/@codenhub/styles/dist/index.css` — é trabalho de ferramentas que conhecem o Node, como Vite, webpack ou a CLI do Tailwind, que leem o mapa `exports` do pacote. Um navegador não faz isso: ele resolve a URL de um `@import` em relação à folha de estilos que o contém, e um `<link href>` em relação à página, então um nome de pacote solto vira uma requisição para um caminho que não existe. Sem bundler, referencie o arquivo pelo caminho.

Os entrypoints `/tw` são código-fonte do Tailwind e precisam de um build do Tailwind. O `/aesthetics/tw` é a exceção, CSS puro sem nada para o Tailwind processar, mas sem bundler referencie os arquivos compilados de `dist/aesthetics/`, como abaixo. Esta página é para uma página que não tem um build de CSS com Node.js: HTML puro, Rails, Laravel, Django ou qualquer aplicação renderizada no servidor. Há dois caminhos:

1. **Referencie a folha de estilos compilada.** Não precisa de nada além de arquivos estáticos. Você entrega todas as classes, usadas ou não pelas suas páginas.
2. **Gere uma folha de estilos com o comando `frisket build` e o source deste pacote.** Ela varre os seus templates e escreve uma folha de estilos com só as classes que eles usam. Veja [Gere só as classes que você usa](#gere-só-as-classes-que-você-usa).

## Qual arquivo referenciar

Cada caminho de import compilado é um arquivo na pasta `dist/` do pacote:

| Caminho de import               | Arquivo                                                        |
| ------------------------------- | -------------------------------------------------------------- |
| `@codenhub/styles`              | `dist/index.css`                                               |
| `@codenhub/styles/theme`        | `dist/theme.css`                                               |
| `@codenhub/styles/components`   | `dist/components.css`                                          |
| `@codenhub/styles/native`       | `dist/native.css`                                              |
| `@codenhub/styles/palette`      | `dist/palette.css`                                             |
| `@codenhub/styles/aesthetics`   | `dist/aesthetics/index.css`                                    |
| `@codenhub/styles/aesthetics/*` | `dist/aesthetics/<name>.css`, como `dist/aesthetics/pixel.css` |

Referencie um arquivo base só, não vários, porque eles se sobrepõem, e as estéticas que você usar. A ordem entre eles não importa, porque todo arquivo declara as [camadas de cascata](../setup.md#camadas-de-cascata) antes de usar qualquer uma. [Configuração → Todos os entrypoints](../setup.md#todos-os-entrypoints) explica o que cada um contém.

## A partir de uma CDN

O jsDelivr e o unpkg servem todos os arquivos de todas as versões publicadas no npm, então uma página pode referenciar um deles sem instalar nada:

```html
<head>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@codenhub/styles@0.11.0/dist/index.css" />
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@codenhub/styles@0.11.0/dist/aesthetics/pixel.css" />
</head>
```

Coloque a versão exata na URL. Sem ela, a CDN serve a versão mais recente, e abaixo da 1.0 uma versão minor pode renomear ou remover uma classe; veja [Versionamento](../index.md#versionamento).

## A partir do seu próprio servidor

Instale o pacote e depois sirva a pasta `dist/` dele como arquivos estáticos:

```sh
npm install @codenhub/styles
```

Cada framework serve uma pasta de `node_modules` de um jeito, então cada um aparece abaixo. Quando o framework lê a pasta no lugar onde ela está, como fazem o Rails e o Django, atualizar o pacote e fazer um novo deploy é tudo o que uma atualização exige.

### HTML puro

Copie `node_modules/@codenhub/styles/dist` para a pasta que o seu servidor publica e depois referencie o arquivo:

```html
<link rel="stylesheet" href="/vendor/codenhub-styles/index.css" />
```

Repita a cópia a cada atualização, por exemplo a partir de um script `postinstall` do npm.

### Ruby on Rails

Uma aplicação Rails criada com `cssbundling-rails` já roda um bundler: importe o pacote a partir de `app/assets/stylesheets/application.css`, como em [Configuração → Importe a folha de estilos](../setup.md#importe-a-folha-de-estilos).

Com Propshaft e sem bundler de CSS, adicione a pasta do pacote aos caminhos de assets:

```ruby
# config/initializers/assets.rb
Rails.application.config.assets.paths << Rails.root.join("node_modules/@codenhub")
```

Depois referencie o arquivo no layout, pelo caminho dele dentro dessa pasta:

```erb
<%# app/views/layouts/application.html.erb %>
<%= stylesheet_link_tag "styles/dist/index" %>
<%= stylesheet_link_tag "styles/dist/aesthetics/pixel" %>
```

Aponte o caminho para `node_modules/@codenhub`, e não para o próprio `dist/`. O Propshaft serve os arquivos pelo caminho dentro de cada pasta de assets, então adicionar `dist/` diretamente publicaria um `index.css` solto, que colide com qualquer `index.css` seu.

Os arquivos que você referencia ficam em `dist/`, que guarda CSS pronto sem `@import` a resolver, mais um `index.d.cts` vazio para o TypeScript e o source do pacote para o frisket com os arquivos que ele lê. O código-fonte do Tailwind fica em `tw/`, fora de `dist/`, então um pipeline estático que serve `dist/` ou aplica fingerprint aos arquivos dele não encontra nenhum `@import` que não consiga resolver.

### Django

Adicione a pasta a `STATICFILES_DIRS` com um prefixo, o que mantém os nomes dos arquivos dela separados dos seus próprios arquivos estáticos:

```python
# settings.py
STATICFILES_DIRS = [
    ("codenhub-styles", BASE_DIR / "node_modules/@codenhub/styles/dist"),
]
```

```django
{% load static %}
<link rel="stylesheet" href="{% static 'codenhub-styles/index.css' %}" />
```

Aponte o prefixo para `dist`, não para a pasta do pacote. `dist/` contém CSS pronto sem `@import` a resolver, mais um `index.d.cts` vazio para o TypeScript e o source do pacote para o frisket com os arquivos que ele lê, que o storage copia como estão, então o `collectstatic` também funciona com `ManifestStaticFilesStorage`, que coloca uma impressão digital (hash) no nome de cada arquivo e reescreve as referências dentro dele. A pasta do pacote também contém o código-fonte do Tailwind em `tw/`, com linhas `@import "tailwindcss/..."` que esse storage não consegue resolver.

### Laravel

Uma aplicação Laravel roda Vite por padrão, então ela tem um bundler: importe o pacote a partir de `resources/css/app.css`, como em [Configuração → Importe a folha de estilos](../setup.md#importe-a-folha-de-estilos), e carregue esse arquivo com a diretiva `@vite`, como de costume.

## Gere só as classes que você usa

O [frisket](https://docs.codenhub.dev/frisket/), um pacote à parte, lê os seus templates atrás de nomes de classe e escreve uma única folha de estilos com só o CSS que eles usam. Este pacote dá a ele um _source_, o `styles()` de `@codenhub/styles/frisket`, que diz ao frisket quais palavras são classes do StyleKit e escreve as regras delas, minificadas. Uma página que usa um botão recebe cerca de um sétimo da folha de estilos completa; o tamanho exato depende das classes que você usa, porque cada componente traz as regras compartilhadas de que depende.

O comando também serve com um bundler. Um projeto cujo bundler não roda o Tailwind, como um build com webpack, pode escrever a folha de estilos entre os seus fontes, `--output src/stylekit.css`, e importar esse arquivo onde importaria `@codenhub/styles`. Um projeto Vite tem a mesma folha de estilos pelo [plugin de Vite do frisket](./vite.md), sem comando para rodar nem arquivo para importar, e um projeto que usa o Tailwind CSS v4 tem a mesma redução pelo [entrypoint de código-fonte](./tailwind.md); nenhum dos dois precisa do comando.

Ele precisa do Node.js 24 ou mais recente na máquina que gera o CSS, seja o seu notebook, um job de CI ou uma etapa do deploy, e não precisa do Tailwind. Instale os dois pacotes como dependências de desenvolvimento a partir da raiz do projeto; o npm cria um `package.json` se você não tiver um:

```sh
npm install --save-dev @codenhub/styles frisket
```

Depois liste o source deste pacote num arquivo `frisket.config.mjs` na raiz do projeto:

```js
// frisket.config.mjs
import styles from "@codenhub/styles/frisket";

export default {
  sources: [styles()],
};
```

A folha de estilos que o comando escreve é CSS puro, então os servidores que servem o seu site não precisam nem do Node.js nem dos pacotes. Acrescente o build aos scripts do seu `package.json`, onde o comando instalado está no path pelo nome dele:

```json
{
  "scripts": {
    "build:css": "frisket build --content \"app/views/**/*.erb\" --output public/stylekit.css"
  }
}
```

Depois rode a partir da raiz do projeto, onde ele encontra o `frisket.config.mjs`:

```sh
npm run build:css
```

Para rodá-lo uma vez sem script, use `npx frisket build --content "app/views/**/*.erb" --output public/stylekit.css`. Quando dá certo, o comando imprime uma linha: o caminho absoluto que escreveu e o tamanho do arquivo em bytes:

```text
/home/you/shop/public/stylekit.css 24497 bytes
```

Referencie esse arquivo no seu layout como qualquer folha de estilos estática.

Cada exemplo abaixo lê também os scripts que acrescentam classes no navegador, como `.active` ou `.indeterminate` numa [barra de progresso](../usage/feedback.md#mostre-o-progresso), porque uma classe que nenhum arquivo lido pelo build nomeia fica de fora. Tire esse `--content` se os seus scripts não acrescentam nenhuma, porque um glob que não corresponde a nada faz o build falhar.

### Views do Rails

```json
"build:css": "frisket build --content \"app/views/**/*.erb\" --content \"app/helpers/**/*.rb\" --content \"app/javascript/**/*.js\" --output public/stylekit.css"
```

```erb
<%# app/views/layouts/application.html.erb %>
<link rel="stylesheet" href="/stylekit.css" />
```

### Views Blade do Laravel

```json
"build:css": "frisket build --content \"resources/views/**/*.blade.php\" --content \"resources/js/**/*.js\" --output public/css/stylekit.css"
```

```blade
{{-- resources/views/layouts/app.blade.php --}}
<link rel="stylesheet" href="{{ asset('css/stylekit.css') }}" />
```

### Templates do Django

Um projeto Django guarda os templates numa pasta `templates/` do projeto, na pasta `templates/` de cada app, ou nas duas. Passe um `--content` para cada lugar onde ficam os seus, e deixe de fora os que você não usa, porque um glob que não casa com nada faz o build falhar:

```json
"build:css": "frisket build --content \"templates/**/*.html\" --content \"shop/templates/**/*.html\" --content \"static/js/**/*.js\" --output static/stylekit.css"
```

```django
{% load static %}
<link rel="stylesheet" href="{% static 'stylekit.css' %}" />
```

Escreva a saída numa pasta listada em `STATICFILES_DIRS`, aqui `static/`, para que o `collectstatic` a recolha. A configuração acima lista só a pasta do pacote, então adicione `BASE_DIR / "static"` a essa lista se o seu projeto ainda não a tiver.

### Opções

As opções do comando são as do frisket: `--content` (`-c`) indica os arquivos a ler, uma vez por glob, `--output` (`-o`) a folha de estilos a escrever, `--config` outro arquivo de configuração, e `--no-minify` escreve uma declaração por linha, para ler a saída. Coloque cada glob entre aspas, com `\"` dentro de um script do `package.json`, senão o seu shell o expande numa lista de arquivos antes de o comando vê-lo. [O comando do frisket](https://docs.codenhub.dev/frisket/command/) explica cada opção, como um glob é lido e quando o comando se recusa a substituir um arquivo existente. Uma folha de estilos que o `chs build` escreveu antes da 0.13.0 é substituída como uma que o frisket escreveu, então o caminho de saída pode ficar como está.

O `content` no arquivo de configuração lista globs que o comando sempre lê, além dos que o `--content` acrescenta, como [a configuração do frisket](https://docs.codenhub.dev/frisket/configuration/#content) descreve.

O `styles()` recebe uma opção, `aesthetics`, que acrescenta [estéticas](../usage/aesthetics.md) depois das regras do próprio pacote: `neobrutalism`, `glass`, `pixel`, `chunky-tile`, `cyber` ou `sketch`.

```js
// frisket.config.mjs
import styles from "@codenhub/styles/frisket";

export default {
  sources: [styles({ aesthetics: ["glass", "pixel"] })],
};
```

As estéticas precisam ser pedidas porque o build não tem como saber pelos seus templates qual você quer: cada uma entra quando você a pede, menos as regras dela para classes que os seus templates não usam, e nenhuma entra quando você não pede. Um nome que o pacote não traz para o build com `cannot load frisket.config.mjs: unknown aesthetic "<name>"; choose from ...`, nomeando as que esta versão traz. Os nomes são em minúsculas e com hífen, como `chunky-tile`.

### O que a folha de estilos traz

A saída começa com o comentário de cabeçalho do frisket, `/*! frisket */`, e a ordem das camadas de cascata. Depois vem a parte deste pacote: o tema, os design tokens dele como propriedades personalizadas de CSS, o reset, as regras base de que todo componente depende e quatro classes, nomeadas ou não por um arquivo: `.dark`, `.theme-dark` e `.theme-light`, que trocam o tema, e `.disabled`. Por cima vem cada classe do StyleKit que os arquivos lidos pelo build usam, e cada [utilitário do Tailwind](#utilitários-do-tailwind) que eles nomeiam, e depois cada estética que o `aesthetics` lista. Qualquer outra classe que um script acrescenta no navegador, como `.active` ou `.indeterminate` numa barra de progresso, só é mantida quando um arquivo lido pelo build a nomeia, então passe também os seus scripts com um `--content`. A parte do pacote é gerada a partir da folha de estilos completa, não da `/native`, então não inclui os mapeamentos sem classes. Com o frisket 0.3 ou 0.4, um build cujos templates nomeiam todas as classes escreve a folha de estilos completa, byte por byte, depois do cabeçalho do frisket e da ordem das camadas. O frisket 0.5 e posteriores também removem as regras de elementos e atributos que seus arquivos nunca mostram, então `[data-theme=dark]` some quando nada nos seus arquivos escreve `data-theme`, enquanto `.theme-dark` fica. Quando um script fora dos seus arquivos define um desses atributos, como um seletor de tema de outro pacote que define `data-theme`, `data-contrast` ou `data-motion` no `<html>`, nomeie-o no [`keep`](https://docs.codenhub.dev/frisket/configuration/#keep) do frisket no `frisket.config.mjs`, como em `keep: ["[data-theme]"]`.

### Como as classes são encontradas

O build não executa os seus templates. Ele lê cada arquivo que casa com os seus globs de `--content`, recolhe cada palavra que poderia ser um nome de classe e escreve as regras das palavras que são classes do StyleKit. O frisket 0.3 e o 0.4 leem cada arquivo como texto puro, como o Tailwind CSS lê o conteúdo. O frisket 0.5 e posteriores leem cada arquivo pela sua linguagem, como descreve [como o frisket encontra as classes](https://docs.codenhub.dev/frisket/finding-classes/): conta uma classe num atributo `class`, numa string de um script ou num arquivo de um tipo que ele não lê pela linguagem, como um helper Ruby ou um arquivo de texto, e não conta uma num comentário ou no texto corrido de uma página.

Só são lidos os arquivos que correspondem aos seus globs, então uma classe que só um script acrescenta, como em `bar.classList.add("indeterminate")`, só é encontrada quando o script é um deles. Nomeie os seus scripts com o próprio `--content`, como `app/javascript/**/*.js`.

Uma classe precisa aparecer num arquivo como uma palavra inteira. `class="btn primary"`, `class: "btn primary"` e `classes = ["btn", "primary"]` funcionam, assim como uma classe escrita antes ou depois de dois-pontos, como no `class:primary={isPrimary}` do Svelte ou no `btn: true` de um hash Ruby. Uma palavra que só parece uma classe também conta: uma string ou, com o frisket 0.3 ou 0.4, um comentário que diz "card" adiciona todas as regras do card à folha de estilos, o que aumenta o arquivo e não muda nada na página.

Um nome de classe que o seu código monta na renderização nunca aparece inteiro em nenhum arquivo, então o build não consegue encontrá-lo. Em `class="btn <%= @order.priority %>"`, o `btn` é encontrado, mas a intenção é o que `priority` tiver na hora de renderizar; se for `destructive`, o botão aparece sem o vermelho dele. Há duas saídas:

- **Escreva os nomes de classe inteiros.** Associe cada valor a um nome de classe completo num arquivo que o build leia, como `{ "urgent" => "destructive", "normal" => "neutral" }.fetch(@order.priority)` num helper.
- **Liste-os num arquivo de safelist.** Um arquivo de texto puro com um nome de classe por linha, adicionado com o seu próprio `--content`, como `--content config/stylekit-classes.txt`. Guarde-o perto do código que monta os nomes de classe, para que quem mudar um veja o outro.

Alguns arquivos que correspondem a um glob não são lidos atrás de classes, porque cada um nomeia todas as classes do pacote e manteria a folha de estilos inteira: um arquivo que começa com o comentário `/*! frisket */` do frisket, com que começa toda folha de estilos que o comando escreve, então dois builds sobre uma mesma pasta nunca leem um ao outro, ou com o comentário `/*! @codenhub/styles` do pacote, com que começa uma folha de estilos que o `chs build` escreveu; uma lista de nomes de classe copiada do `dist/purge/classes.json` do pacote, que as versões 0.9.0 a 0.11.0 publicaram; uma cópia de qualquer uma das tabelas dele, `dist/utilities.json` e `dist/classes.json`, de qualquer versão; e um arquivo idêntico, byte por byte, a um que a versão instalada traz em `dist/`, como as cópias que o `collectstatic` ou o Propshaft fazem. Uma cópia de outra versão do pacote que não começa com nenhum dos dois comentários, como uma estética ou o `theme.css` que um deploy anterior deixou no `STATIC_ROOT`, é lida, então limite os seus globs aos seus templates e scripts em vez da pasta onde os seus arquivos estáticos são reunidos.

### Variantes

Uma classe de intenção, apresentação ou modificador pode receber um de catorze prefixos, escritos como no Tailwind: `sm:`, `md:`, `lg:`, `xl:` e `2xl:` a aplicam a partir daquele breakpoint, `hover:`, `focus:`, `focus-visible:`, `focus-within:`, `active:` e `disabled:` enquanto o elemento está naquele estado, `group-hover:` enquanto um ancestral com a classe `group` está em hover, `motion-reduce:` quando o movimento está reduzido, como [Acessibilidade](../accessibility.md) descreve para o atributo `data-motion`, e `dark:` onde quer que o tema escuro se aplique, como [Temas → A variante `dark:`](../usage/theming.md#a-variante-dark) descreve. `md:lg` deixa um botão grande a partir do breakpoint `md`, e `hover:primary` dá a ele a intenção primary no hover:

```html
<button class="btn sm md:lg ghost hover:soft">Save</button>
```

Isso cobre intenções como `primary` e `destructive`, as classes de preenchimento e borda como `soft` e `edged`, e modificadores como `sm`, `lg`, `raised`, `pill`, `tight` e `ruled`. A classe `disabled` não recebe nenhum: é um estado em que o elemento está, então escreva-o como atributo ou como classe. Classes de componente como `btn` e `card`, e os helpers de texto e de layout, não recebem prefixo. Os [utilitários do Tailwind](#utilitários-do-tailwind) recebem os catorze, como em `md:flex`. O `group` em si não escreve nada: ele só marca o elemento que o `group-hover:` lê, como no Tailwind:

```html
<a class="card group" href="/docs">Docs <span class="invisible group-hover:visible">→</span></a>
```

Cada prefixo é uma cópia fixa dessas classes, embutida no pacote, então a lista traz os comuns, e não todos os do Tailwind. O pacote não empilha prefixos, como em `md:hover:primary`, e não oferece outros, como `print:` ou `peer-hover:`. Uma classe assim não recebe estilo, e o elemento aparece sem ela.

### Utilitários do Tailwind

O build também escreve os utilitários de layout, espaçamento, tamanho e tipografia do Tailwind CSS que os seus arquivos nomeiam, com os nomes e os valores do Tailwind, então a mesma marcação fica igual num projeto que roda o Tailwind. `mt-4` é `margin-top: calc(var(--spacing) * 4)`, 1rem, e segue o token `--spacing` como os componentes:

```html
<div class="flex flex-col gap-4 md:flex-row">
  <div class="card p-6 max-w-md mx-auto">…</div>
</div>
```

Eles são uma lista fixa, não o Tailwind inteiro:

- **Display e layout:** `block`, `inline-block`, `inline`, `flex`, `inline-flex`, `grid`, `inline-grid`, `contents`, `flow-root`, `table`, `hidden`, `visible` e `invisible`; `flex-row`, `flex-col` e suas formas `-reverse`, `flex-wrap`, `flex-wrap-reverse`, `flex-nowrap`, `flex-1`, `flex-auto`, `flex-initial`, `flex-none`, `grow`, `grow-0`, `shrink`, `shrink-0`, e de `order-1` a `order-12` com `order-first`, `order-last` e `order-none`; de `grid-cols-1` a `grid-cols-12` e de `grid-rows-1` a `grid-rows-12`, cada um com `-none`, de `col-span-1` a `col-span-12` e de `row-span-1` a `row-span-12`, cada um com `-full`, `col-start-*`, `col-end-*`, `row-start-*` e `row-end-*` de 1 a 13 e `auto`, e `grid-flow-row`, `grid-flow-col` e suas formas `-dense`.
- **Alinhamento:** `items-*`, `justify-*`, `justify-items-*`, `justify-self-*`, `self-*`, `content-*` e `place-*`, com as palavras-chave do Tailwind, formas `-safe` incluídas.
- **Espaçamento e tamanho:** padding (`p-*`, `px-*`, `pt-*` e os outros lados), margin (`m-*`, `mx-*`, `mt-*` e os outros lados), `gap-*`, `gap-x-*`, `gap-y-*`, os deslocamentos `inset-*`, `top-*`, `right-*`, `bottom-*` e `left-*`, `w-*`, `h-*`, `size-*`, `min-w-*`, `min-h-*`, `max-w-*` e `max-h-*`, e `basis-*`. Cada um recebe os passos de 0 a 12, com as metades 0.5, 1.5, 2.5 e 3.5, como em `px-1.5`, depois 14, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60, 64, 72, 80 e 96, e `px`. Os deslocamentos, os tamanhos e `basis-*` também recebem as frações 1/2, 1/3, 2/3, 1/4 e 3/4, como em `w-1/2` e `inset-x-1/4`. Margin, os deslocamentos e `basis-*` também recebem `auto`, como em `mx-auto`, e `basis-*` recebe `full`. `w-*` e `h-*` também recebem `full`, `auto`, `screen`, `fit`, `min` e `max`, como em `w-full` e `w-fit`, `size-*` recebe `full`, `auto`, `fit`, `min` e `max`, `h-dvh` e `min-h-dvh` recebem o viewport dinâmico, estão lá `min-w-full`, `min-h-full` e `min-h-screen`, e `max-w-full`, `max-w-none`, `max-w-prose`, `max-h-full` e `max-h-screen`.
- **Posição e overflow:** `static`, `relative`, `absolute`, `fixed`, `sticky`, `z-0`, `z-10`, `z-20`, `z-30`, `z-40`, `z-50` e `z-auto`, e `overflow-*`, `overflow-x-*` e `overflow-y-*`.
- **Tipografia:** `text-left`, `text-center`, `text-right`, `text-justify`, `text-start`, `text-end`, os tamanhos de `text-xs` a `text-9xl`, `font-sans`, `font-serif`, `font-mono`, os pesos de `font-thin` a `font-black`, `leading-*` e `tracking-*` pelos nomes do Tailwind, como `leading-tight` e `leading-none`, de `max-w-3xs` a `max-w-7xl`, `underline`, `no-underline`, `italic`, `not-italic`, `uppercase`, `lowercase`, `capitalize`, `normal-case`, `truncate`, e `whitespace-normal`, `whitespace-nowrap`, `whitespace-pre`, `whitespace-pre-line`, `whitespace-pre-wrap` e `whitespace-break-spaces`.
- **Margens e deslocamentos negativos:** cada passo de margin e de deslocamento, menos o 0, com um sinal de menos, como em `-mt-4` e `-mx-px`, e as frações dos deslocamentos, como em `-top-1/2`.
- **Proporção e cursor:** `aspect-auto`, `aspect-square` e `aspect-video`, e `cursor-*` com cada uma das palavras-chave do Tailwind, como `cursor-pointer`, `cursor-not-allowed` e `cursor-grab`.

Um utilitário que lê um valor do tema que o pacote não declara, como `--container-md` para `max-w-md`, traz esse valor, e só os valores que os seus utilitários leem são escritos. Os utilitários ficam na camada `utilities` onde o Tailwind os ordena entre as regras do próprio pacote, então `class="btn mt-4"` se resolve como num projeto que compila o [entrypoint de código-fonte](./tailwind.md).

O resto não recebe estilo, e o elemento aparece sem ele: os utilitários de cor e de borda, como `text-red-500` e `border-2`, já que a cor é das [classes de intenção e de apresentação](../concepts.md#intenção-qual-cor); um passo fora da lista, como `mt-13`; um passo negativo em qualquer coisa que não seja margin ou os deslocamentos, como `-translate-x-4`; um valor arbitrário, como `mt-[13px]`; outro decimal, como `mt-4.5`; outra fração, ou uma no espaçamento, como `w-1/5` ou `p-1/2`; e prefixos empilhados, como `md:hover:flex`.

### O que ele não faz

- **Não tem o Tailwind inteiro.** Só os [utilitários acima](#utilitários-do-tailwind) são escritos. Para layout, os [helpers de layout](../usage/content-and-layout.md) do próprio StyleKit entram no build como qualquer outra classe. Um projeto que quer o resto dos utilitários do Tailwind, as outras variantes dele ou prefixos empilhados roda o próprio Tailwind e importa o [entrypoint de código-fonte](./tailwind.md), que dá os três.
- **Não tem modo watch.** Ele gera uma vez e termina. Rode de novo depois de mudar um template, a partir de um script ou de um observador de arquivos que o seu framework ou editor já tenha. Uma classe que a folha de estilos ainda não tem deixa o elemento sem estilo até o próximo build.
- **Não tem tema próprio.** Você não consegue acrescentar os seus próprios valores de `@theme`, definições de `@utility` nem plugins do Tailwind. Para mudar o visual, sobrescreva as propriedades personalizadas numa folha de estilos sua carregada depois desta, como [Personalização](../usage/customizing.md) descreve. Essa folha de estilos pode passar pelo mesmo build, como um source `css(file)` ao lado do `styles()`, como [a configuração do frisket](https://docs.codenhub.dev/frisket/configuration/#a-stylesheet-of-your-own-cssfile) descreve.

### Num deploy

Gere a folha de estilos antes da etapa que recolhe ou aplica fingerprint aos seus assets, como `rails assets:precompile`, `php artisan optimize` ou `python manage.py collectstatic`. Você pode fazer commit da saída, e aí os servidores não precisam de Node.js nenhum, ao custo de um arquivo gerado que alguém precisa lembrar de regenerar; ou gerá-la no deploy, e aí a máquina de build precisa do Node.js 24 ou mais recente.

Fixe as versões. Abaixo da 1.0 uma versão minor pode renomear ou remover uma classe, então o mesmo comando pode escrever outra folha de estilos com uma versão mais nova. A saída não depende de nada além das versões dos dois pacotes, da sua configuração e dos seus templates, então faça commit do `package.json` e do lockfile que o npm escreve, e instale com `npm ci` na máquina de build, para que cada build use as versões que você testou.

### Quando o build falha

Toda falha imprime uma linha começando com `frisket:` na saída de erro padrão e termina com status 1, sem escrever o arquivo de saída, então um script de deploy para em vez de publicar uma folha de estilos desatualizada ou vazia. A linha diz o que deu errado e o que fazer, e [o comando do frisket](https://docs.codenhub.dev/frisket/command/#errors) lista cada uma. Duas vêm deste pacote:

- **`cannot load frisket.config.mjs: unknown aesthetic "<name>"; choose from ...`.** Escolha um dos nomes listados.
- **`frisket.config.mjs: source 1 is not a source; it needs a name, isClass, and css.`** A configuração lista `styles` onde queria `styles()`. Chame a função.

## Migrando do `chs build`

Até a 0.12.0, o pacote trazia o próprio comando, `chs build`. A 0.13.0 o remove: o `frisket build` faz o mesmo trabalho com o source deste pacote, e com os sources de outros pacotes ao lado dele. Para migrar um projeto:

1. Instale o frisket: `npm install --save-dev frisket`.
2. Escreva o `frisket.config.mjs` acima. Passe cada `--aesthetic <name>` para `styles({ aesthetics: [...] })`.
3. Em cada script, troque `chs build` por `frisket build` e tire as flags `--aesthetic`. `--content`, `-c`, `--output`, `-o` e `--no-minify` mantêm o significado.

O caminho de saída pode ficar como está: o `frisket build` substitui uma folha de estilos que o `chs build` escreveu. A folha de estilos nova começa com o cabeçalho do frisket e a ordem das camadas, e depois traz as mesmas regras de antes.

## Conferindo se funcionou

Renderize um elemento estilizado, como em [Integração → Conferindo se funcionou](./index.md#conferindo-se-funcionou):

```html
<button class="btn primary">Save changes</button>
```

Um botão arredondado preenchido com a cor primária significa que a folha de estilos carregou. Se o botão parecer o padrão do navegador, abra o painel de rede do navegador: um `404` na folha de estilos significa que o caminho ou a configuração de arquivos estáticos está errado.

## A seguir

Volte para o caminho principal: [Montando uma tela](../concepts.md) adiciona o primeiro card e o primeiro formulário à página de configurações. [Configuração → Todos os entrypoints](../setup.md#todos-os-entrypoints) lista todas as outras folhas de estilos que você pode importar.
