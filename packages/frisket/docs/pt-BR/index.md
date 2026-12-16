---
title: Visão geral
description: Um redutor de CSS que não quebra as suas páginas. Ele descarta de qualquer folha de estilos as regras que nenhum arquivo usa, como comando ou como plugin de Vite ou de PostCSS, e deixa pacotes escreverem CSS sob demanda.
source: 59b5f78ce1f609972c23f4676ad3110cc12a1e36
---

# O redutor de CSS que não quebra as suas páginas

Uma folha de estilos que você não escreveu entrega todas as regras que tem, porque não tem como saber quais delas as suas páginas usam. O Bootstrap traz o card, o carrossel e os doze tamanhos de botão, quer o seu site mostre um botão ou nenhum. Reduzi-la à mão significa ler os seus templates, chutar e chutar de novo a cada mudança, e um redutor que chuta errado entrega uma página cujo layout ou menu quebra em silêncio.

O `frisket` faz a leitura, e lê com cuidado. Dê a ele qualquer folha de estilos, a de um framework, a de terceiros ou a sua, e ele lê os arquivos do seu projeto, encontra as classes, os elementos, os ids e os atributos que eles usam e descarta cada regra que precise de algum que eles não usam. Ele lê cada arquivo pela linguagem dele, então uma tag `<nav>` nunca mantém a classe `.nav`, e avalia os seletores que os redutores costumam errar: nomes escapados como `.md\:grid` e `.w-1\/2`, regras aninhadas, `:has()` e seletores que nunca podem casar, como `.btn:not(.btn)`. Quando não consegue dizer se uma regra é usada, ele a mantém, já que alguns bytes a mais custam menos que uma página quebrada. O que nenhum arquivo consegue mostrar, como a classe que o script do Bootstrap adiciona quando um dropdown abre, você nomeia no `keep`, e [Frameworks CSS](frameworks/index.md) lista esses nomes para o Bootstrap e o Bulma.

Ele roda de três formas, todas a partir da mesma configuração:

- **Um comando**, `frisket build`, para um projeto sem bundler, como um site Django ou Rails. Ele lê os arquivos que você nomeia e escreve uma folha de estilos.
- **Um plugin de Vite**, `frisket/vite`, que lê todos os arquivos do projeto e troca cada import de uma folha de estilos que ele reduz pela cópia reduzida dela, atualizando-a ao vivo enquanto você trabalha.
- **Um plugin de PostCSS**, `frisket/postcss`, para um build que roda o PostCSS sem o Vite.

Cada folha de estilos que ele reduz é um _source_, listado por meio de `css(file)`. Um pacote também pode ser um source próprio que escreve o CSS dele sob demanda, só para as classes que os seus arquivos nomeiam: o `@codenhub/styles` escreve os utilitários dele assim a partir da 0.13.0, e o `@codenhub/icons` os ícones dele a partir da 0.6.0, cada um pelo source que exporta de `/frisket`. [Escrevendo um source](writing-a-source.md) mostra como qualquer pacote pode fazer isso.

[Comparado ao PurgeCSS](comparison.md) roda o `frisket` e o PurgeCSS nas mesmas folhas de estilos e mostra o que cada um manteve e descartou, e [Ferramentas de build](build-tools/index.md) traz a configuração para a ferramenta com que o seu projeto faz o build.

## Instalação

```sh
pnpm add -D frisket lightningcss
```

O `lightningcss` é opcional: [o comando](command.md#o-que-ele-escreve) minifica com ele a folha de estilos que escreve, e um projeto que só faz o build pelo plugin de Vite ou de PostCSS, que deixam a minificação para o bundler, pode deixá-lo de fora. O `frisket` é uma ferramenta de build, então pertence a `devDependencies`. Instale-o no projeto que faz o build, ao lado dos pacotes cujos sources a configuração lista: o source de um pacote importa os helpers dele de `frisket/source`, então os dois precisam resolver a partir do seu projeto.

## Início rápido

Digamos que o seu site use o Bootstrap, instalado pelo npm, e tenha templates Django em `templates/`. Um comando, sem configuração, escreve a parte do Bootstrap que os seus templates usam:

```sh
npx frisket build node_modules/bootstrap/dist/css/bootstrap.css --content "templates/**/*.html" --output static/app.css
```

Ele imprime a folha de estilos que escreveu, minificada, e quanto do Bootstrap a redução manteve. Para uma página com uma navbar, um card e um botão:

```text
/home/me/site/static/app.css 14766 bytes
node_modules/bootstrap/dist/css/bootstrap.css: kept 14751 of 228949 bytes, 93% trimmed
```

`static/app.css` guarda as regras da navbar, do card e do botão, e cada regra que não precisa de classe, como o reset de `body` do Bootstrap: o `frisket` remove uma regra só quando uma classe, um elemento, um id ou um atributo que ela exige está ausente dos seus arquivos. Vincule esse arquivo a partir do seu layout no lugar do Bootstrap, como [Vinculando a folha de estilos](command.md#vinculando-a-folha-de-estilos) mostra para cada tipo de projeto.

Antes de colocá-la em produção, adicione [a lista de `keep` do Bootstrap](frameworks/bootstrap.md): o script dele adiciona classes que nenhum template nomeia, como `.show` num dropdown aberto. Essa lista vai em `frisket.config.mjs` na raiz do projeto, junto com as opções, para que o comando rode sem nenhuma:

```js
// frisket.config.mjs
export default {
  sources: ["./node_modules/bootstrap/dist/css/bootstrap.css"],
  content: ["templates/**/*.html"],
  output: "static/app.css",
  keep: [".show", ".fade", ".collapsing"], // e o resto da lista
};
```

```sh
npx frisket build
```

Qualquer folha de estilos funciona do mesmo jeito, a sua inclusive; o Bootstrap só deixa os números maiores. Com Vite ou PostCSS, passe a mesma configuração para [o plugin de Vite](vite.md) ou para [o plugin de PostCSS](../postcss.md) (em inglês), que leem todos os arquivos do projeto e trocam o import da folha de estilos pela cópia reduzida dela, e [Ferramentas de build](build-tools/index.md) traz a configuração para cada um.

## Requisitos

| Requisito   | Detalhes                                                                                                               |
| ----------- | ---------------------------------------------------------------------------------------------------------------------- |
| Node.js     | 24 ou mais recente, para o comando e os dois plugins. Cada um falha na hora num mais antigo, nomeando as duas versões. |
| Check       | `htmlparser2` ^12.0.0 e `css-select` ^7.0.0, peers opcionais só para o `frisket check`.                                |
| Vite        | `vite` >= 5.0.0, um peer opcional, só para o `frisket/vite`.                                                           |
| PostCSS     | `postcss` >= 8.1.0, um peer opcional, só para o `frisket/postcss`.                                                     |
| Minificador | `lightningcss` >= 1.0.0, um peer opcional, só para o comando minificar a saída dele.                                   |

## Ordem de leitura

Leia nesta ordem na primeira vez e depois pule de uma para outra, como todo mundo faz. Cada página parte da anterior:

1. [Configuração](configuration.md): o arquivo de configuração, os `sources` e o `content` que ele lista, e `css(file)` para uma folha de estilos sua ou de terceiros.
2. [Encontrando classes](finding-classes.md): como o `frisket` lê cada arquivo pela linguagem dele, quais palavras contam e quais arquivos cada rota lê e ignora.
3. [O comando](command.md): o `frisket build`, cada opção, o que ele escreve e quando ele se recusa a escrever.
4. [Plugin de Vite](vite.md): configuração, como os imports são substituídos, a folha de estilos do próprio source, atualização ao vivo e `vite build --watch`.
5. [Plugin de PostCSS](../postcss.md) (em inglês): configuração, o lugar dele antes do `postcss-import` e as regras de ordem de import que ele impõe.
6. [Compondo classes](../composing.md) (em inglês): `@compose`, para uma classe sua montada a partir das classes que os seus sources escrevem.
7. [Escrevendo um source](writing-a-source.md): a interface `Source` e os helpers, para um autor cujo pacote participa de um build.
8. [Solução de problemas](troubleshooting.md): uma regra que falta, uma regra que deveria ter sumido e cada mensagem de erro com a correção dela.

[Ferramentas de build](build-tools/index.md) tem uma página para cada ferramenta de build comum, do Astro e do Next.js ao Django e ao Eleventy, com a configuração que essa ferramenta lê, testada com a versão que a página indica.

Quando você precisar da assinatura exata de um export, a [referência da API](../reference/index.md) (em inglês) lista cada export de `frisket`, `frisket/source`, `frisket/vite`, `frisket/postcss` e `frisket/browser`.
