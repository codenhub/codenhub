---
title: Vite
description: Entregar só as classes que as suas páginas usam a partir de um projeto Vite que não usa Tailwind, com o plugin de Vite do frisket e o source do pacote.
order: 6
source: b653553d9af1481986fdf86b10284e45f2097aba
---

# Vite

A folha de estilos compilada traz todas as classes do pacote, então uma página de configurações que usa alguns botões, um card e um formulário também leva as tabelas, os tooltips e os alertas, caso ela mude de ideia. Num projeto Vite que não usa Tailwind CSS, o plugin de Vite do [frisket](https://docs.codenhub.dev/frisket/) resolve isso sem mexer nos seus imports. O frisket é um pacote à parte que escreve só o CSS que um projeto usa, e este pacote dá a ele um _source_: o `styles()` de `@codenhub/styles/frisket`, que diz ao frisket quais palavras são classes do StyleKit e escreve as regras delas. Quando o Vite inicia, o plugin lê os arquivos do seu projeto em busca de nomes de classe e troca a folha de estilos que você importa por uma com só as classes do StyleKit que esses arquivos usam, e os [utilitários do Tailwind](./without-a-bundler.md#utilitários-do-tailwind) que eles nomeiam, como `flex` e `mt-4`. Não há comando para rodar nem arquivo de saída para nomear: você adiciona o plugin ao `vite.config.ts` e o resto do projeto fica como estava.

Um projeto que já usa Tailwind CSS v4 não precisa do plugin. O próprio build dele reduz o [entrypoint de código-fonte](./tailwind.md) do mesmo jeito. Um projeto sem Vite, com outro bundler ou sem nenhum, escreve a folha de estilos reduzida com o [comando `frisket build`](./without-a-bundler.md#gere-só-as-classes-que-você-usa) no lugar.

## Adicione o plugin

Com o pacote instalado como em [Configuração](../setup.md#instalação), instale o frisket como dependência de desenvolvimento:

```sh
npm install --save-dev frisket
```

Depois adicione o plugin dele à sua configuração do Vite, com o source deste pacote:

```ts
// vite.config.ts
import styles from "@codenhub/styles/frisket";
import frisket from "frisket/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [frisket({ sources: [styles()] })],
});
```

`styles` também é exportado com esse nome, como em `import { styles } from "@codenhub/styles/frisket"`. Um projeto que também gera com o comando `frisket build` guarda o objeto num arquivo `frisket.config.mjs`, e o plugin lê esse arquivo quando não recebe nenhum argumento, para que os dois nunca discordem:

```js
// frisket.config.mjs
import styles from "@codenhub/styles/frisket";

export default { sources: [styles()] };
```

```ts
// vite.config.ts
import frisket from "frisket/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [frisket()],
});
```

[A configuração do frisket](https://docs.codenhub.dev/frisket/configuration/) mostra como adicionar o source de outro pacote ou uma folha de estilos sua ao lado deste.

Mantenha o import que você já tem, a partir da sua entrada de JavaScript ou da sua folha de estilos global:

```ts
// main.ts
import "@codenhub/styles";
```

```css
/* app.css */
@import "@codenhub/styles";
@import "@codenhub/styles/aesthetics/neobrutalism";
```

Essa é a configuração inteira. `vite` e `vite build` agora servem e entregam uma folha de estilos reduzida às classes que a página de configurações nomeia: `section`, `stack`, `text-title`, `btn` e as demais, e nenhum dos componentes que ela nunca usa. Numa página com um botão `btn primary`, a folha de estilos reduzida tem cerca de 34 KB minificada (7 KB com gzip), enquanto a completa tem cerca de 249 KB (20 KB). O próprio minificador de CSS do Vite pode aumentar as duas: para os navegadores-alvo padrão dele, o Vite 8 escreve uma alternativa ao lado de cada cor `light-dark()`.

## Quais imports são reduzidos

A folha de estilos completa, a `/components`, a `/native` e as estéticas são reduzidas. A `/theme` e a `/palette` carregam inteiras, exatamente como sem o plugin:

| Import                                    | Com o plugin                                   |
| ----------------------------------------- | ---------------------------------------------- |
| `@codenhub/styles`                        | Reduzida às classes que os seus arquivos usam. |
| `@codenhub/styles/aesthetics`             | Reduzida, cada estética às classes usadas.     |
| `@codenhub/styles/aesthetics/<name>`      | Reduzida às classes usadas.                    |
| `@codenhub/styles/components` e `/native` | Reduzida às classes que os seus arquivos usam. |
| `/theme` e `/palette`                     | Inteira.                                       |
| Os caminhos `/tw`                         | Intocados; são código-fonte do Tailwind.       |

Cada uma é reduzida a partir do próprio arquivo, então a `/components` reduzida continua sem reset e sem os helpers de layout, e a `/native` reduzida mantém os mapeamentos sem classes.

A folha de estilos reduzida traz o que o [`frisket build`](./without-a-bundler.md#o-que-a-folha-de-estilos-traz) escreve para este pacote: o tema e os tokens dele, o reset onde a folha de estilos tem um, o que `/components` não tem, as regras base de que todo componente depende, as quatro classes mantidas quer um arquivo as nomeie ou não (`.dark`, `.theme-dark`, `.theme-light` e `.disabled`), cada classe do StyleKit que os seus arquivos usam, e cada [utilitário do Tailwind](./without-a-bundler.md#utilitários-do-tailwind) que eles nomeiam, escrito na que você importar entre a `@codenhub/styles`, a `/components` e a `/native`, e nunca numa estética. Ela sempre vem minificada. Uma estética que você importa é reduzida do mesmo jeito, às regras dela para as classes que os seus arquivos usam. O import já diz quais estéticas você quer, então o `styles()` não precisa da opção `aesthetics` aqui; essa opção é para o comando, que não tem import para ler.

Como um import é substituído, onde o Vite o resolve e o que acontece quando o seu próprio `resolve.alias` já mapeia `@codenhub/styles` são assuntos do plugin, então [o plugin de Vite do frisket](https://docs.codenhub.dev/frisket/vite/) os explica. Um caso para saber: uma URL `pkg:` do Sass, como em `@use "pkg:@codenhub/styles"`, é resolvida pelo Sass sem perguntar ao Vite, então a folha de estilos vai inteira. Escreva `@use "@codenhub/styles"` no lugar.

## Quais arquivos são lidos

Tudo o que está sob a raiz do Vite é lido, como a detecção automática de fontes do Tailwind lê um projeto, menos o que, se lido, só acrescentaria classes que as suas páginas não usam: o que o seu `.gitignore` exclui, `node_modules`, a saída do build do Vite, folhas de estilos e arquivos binários. [Encontrando classes, do frisket](https://docs.codenhub.dev/frisket/finding-classes/), lista cada regra. A opção `content` do plugin adiciona arquivos fora da raiz, como uma pasta de componentes compartilhada num monorepo, como em `frisket({ sources: [styles()], content: ["../../packages/ui/src/**/*.{vue,ts}"] })`.

O source deste pacote também ignora qualquer cópia dos próprios arquivos do pacote, como uma folha de estilos que o `chs build` ou o `frisket build` escreveu, uma cópia da lista de classes dele ou um arquivo copiado do `dist/` dele, pelas regras de [Como as classes são encontradas](./without-a-bundler.md#como-as-classes-são-encontradas). Cada uma nomeia todas as classes do pacote e manteria a folha de estilos inteira.

Os nomes de classe são encontrados como palavras: uma classe escrita por extenso em qualquer arquivo conta, fora de um comentário ou do texto corrido de uma página, e uma classe que o seu código monta ao renderizar, como em `` `btn ${tone}` ``, nunca é encontrada. [Como as classes são encontradas](./without-a-bundler.md#como-as-classes-são-encontradas) explica as regras e as duas saídas. Uma delas fica mais fácil aqui: uma lista de classes permitidas é qualquer arquivo de texto sob a raiz, como um `stylekit-classes.txt` com um nome de classe por linha, e o plugin o lê como o resto, sem opção para configurar. Os dez prefixos de variante, como `md:lg` e `hover:primary`, funcionam como [Variantes](./without-a-bundler.md#variantes) descreve.

O frisket também remove as regras de elementos e atributos que seus arquivos nunca mostram, então `[data-theme=dark]` some quando nada nos seus arquivos escreve `data-theme`, enquanto `.theme-dark` fica. Quando um script fora dos seus arquivos define um desses atributos, como um seletor de tema de outro pacote que define `data-theme`, `data-contrast` ou `data-motion` no `<html>`, nomeie-o no [`keep`](https://docs.codenhub.dev/frisket/configuration/#keep) do frisket, como em `frisket({ sources: [styles()], keep: ["[data-theme]"] })`.

Enquanto o servidor de desenvolvimento roda, salvar um arquivo que nomeia uma classe nova atualiza a folha de estilos no lugar, e remover o último uso de uma classe tira a regra dela. [O plugin de Vite do frisket](https://docs.codenhub.dev/frisket/vite/#live-update) descreve as atualizações ao vivo, o `vite build --watch`, a pasta de cache onde os arquivos reduzidos são escritos e cada erro com que o plugin pode parar o Vite.

## Requisitos

- **frisket:** 0.6.x. O pacote declara o frisket como dependência peer opcional, `^0.6.0`, então instalar o pacote nunca instala o frisket. Abaixo da 1.0, um intervalo com circunflexo só aceita patches, então o npm recusa outra versão minor do frisket, como a 0.5 ou a 0.7, ao lado desta versão com `ERESOLVE`. Até a versão 0.16 deste pacote, ele aceitava o frisket `^0.3.0 || ^0.4.0 || ^0.5.1`.
- **Vite:** as versões que o plugin do frisket suporta, 5.0.0 ou mais recente.
- **Node.js:** 24 ou mais recente na máquina que roda o Vite.
- **Tailwind:** nenhum. Um projeto que usa Tailwind CSS v4 reduz pelo [entrypoint de código-fonte](./tailwind.md) e não precisa do plugin.

`styles({ aesthetics: ["nope"] })` lança `unknown aesthetic "nope"; choose from ...` quando o Vite carrega a configuração, nomeando as estéticas que esta versão traz, então um erro de digitação para o Vite em vez de entregar uma folha de estilos sem a estética dela.

## Migrando do `viteStyles`

Até a 0.12.0, o pacote trazia o próprio plugin de Vite, o `viteStyles` de `@codenhub/styles/vite`. A 0.13.0 o remove: o plugin do frisket faz o mesmo trabalho com o source deste pacote, e com os sources de outros pacotes ao lado dele. Instale o frisket e depois, no `vite.config.ts`, troque o import do `viteStyles` e o plugin dele pelo plugin do frisket e o source deste pacote, e passe para ele qualquer `content` que você tenha dado ao `viteStyles`:

```ts
// vite.config.ts
import styles from "@codenhub/styles/frisket";
import frisket from "frisket/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [frisket({ sources: [styles()], content: ["../../packages/ui/src/**/*.{vue,ts}"] })],
});
```

Os seus imports, os imports que são reduzidos e a folha de estilos a que eles são reduzidos continuam os mesmos. As mensagens que o Vite imprime começam com `frisket/vite:` em vez de `@codenhub/styles/vite:`, e os arquivos reduzidos saem de `node_modules/.vite/codenhub-styles/` para a pasta do próprio frisket no cache do Vite.

## Conferindo se funcionou

Renderize um elemento estilizado, como em [Integração → Conferindo se funcionou](./index.md#conferindo-se-funcionou):

```html
<button class="btn primary">Save changes</button>
```

Um botão arredondado preenchido com a cor primária significa que a folha de estilos carregou. Para ver a redução, rode `vite build` e compare o tamanho que ele imprime para o arquivo CSS em `dist/assets/` com o que ele imprime sem o plugin.

## A seguir

Volte ao caminho principal: [Montando uma tela](../concepts.md) adiciona o primeiro card e o primeiro formulário à página de configurações. Cada classe que você adicionar ali chega à folha de estilos assim que você salvar.
