---
title: Astro
description: CSS puro e Tailwind v4 funcionam sem configuração; o frisket precisa de um import num layout, e o SVG inline pula Markdown.
order: 1
source: 363d250f2d8c85db03029185dacf1bb421b9d2b2
---

# Astro

O Astro roda sobre o Vite, então todos os quatro [métodos de entrega](../delivery/index.md) estão na mesa. Dois deles funcionam sem nenhuma configuração específica para o Astro; o `frisket` pede uma linha extra porque o Astro renderiza o seu HTML fora do pipeline HTML próprio do Vite.

## CSS puro (sem configuração)

Importe as regras base e uma folha de estilos de família a partir de um layout ou folha de estilos global:

```css
/* src/styles/icons.css */
@import "@codenhub/icons";
@import "@codenhub/icons/lucide";
```

```astro
---
import "../styles/icons.css";
---
<i class="ic-lucide-heart" aria-hidden="true"></i>
```

O Astro resolve os exports CSS do pacote diretamente. Esse é o caminho de menor esforço — um import CSS e zero configuração — ao custo do tamanho da folha de estilos e sem modificador de espessura do traço. Veja [CSS puro](../delivery/plain-css.md).

Carregue as regras base com um `@import` de CSS, como acima, ou pelo próprio caminho a partir do frontmatter: `import "@codenhub/icons/style.css";`. Um `import "@codenhub/icons";` no frontmatter não carrega CSS nenhum, embora `import "@codenhub/styles";` carregue para aquele pacote: em JavaScript, o nome puro deste pacote é a sua [API JavaScript](../javascript-api.md). Nada avisa: o build passa enquanto `ic-lg` e `--ic-size` não fazem nada.

## Tailwind CSS v4 (sem configuração)

Com o `@tailwindcss/vite` configurado, adicione um import à sua entrada do Tailwind:

```css
@import "tailwindcss";
@import "@codenhub/icons/tw";
```

Apenas os ícones que o seu markup usa são emitidos. Veja [Tailwind CSS](../delivery/tailwind.md).

## frisket

Adicione o [`frisket/vite`](https://docs.codenhub.dev/frisket/vite/) com o preset de ícones em `astro.config.mjs`:

```js
import lucide from "@codenhub/icons/data/lucide";
import icons from "@codenhub/icons/frisket";
import { defineConfig } from "astro/config";
import frisket from "frisket/vite";

export default defineConfig({
  vite: {
    plugins: [frisket({ presets: [icons({ families: [lucide], defaultPrefix: "lucide" })] })],
  },
});
```

Depois importe a folha de estilos gerada uma única vez, a partir de um layout que toda página usa:

```astro
---
import "../styles/global.css"; // sua folha de estilos com @import "@codenhub/icons"
import "virtual:icons.css";
---
```

A primeira linha é qualquer folha de estilos que já carregue `@import "@codenhub/icons";`; as regras base podem morar em qualquer folha de estilos carregada pela página. A segunda linha é obrigatória, e é específica do Astro. O `frisket/vite` vincula a folha de estilos a partir das páginas HTML que o Vite serve ou compila, e o Astro renderiza suas páginas pelo próprio pipeline, então esse import explícito é o que coloca as regras de máscara na página. Sem ele, o build passa, `@import "@codenhub/icons"` continua fornecendo as regras base e todo ícone renderiza como um quadrado sólido na sua cor.

O `frisket` lê do disco todo arquivo do projeto, incluindo `.astro`, `.md` e `.mdx`, antes que o Vite transforme qualquer um deles, então nenhuma entrada `content` é necessária para arquivos sob a raiz do projeto. Veja [frisket](../delivery/frisket.md).

Confira se toda classe que você escreve resolve em uma família que você registrou. Um nome de ícone que o preset não consegue resolver fica sem regra e renderiza como um quadrado sólido. Nada o relata, em qualquer host, não só no Astro, então o build continua verde e a falha só aparece na página. O SVG inline avisa, nomeando a classe e o arquivo.

## SVG inline

O [plugin do Vite](../delivery/vite.md), com `mode: "svg"`, funciona no Astro e reescreve tags `<i class="ic-...">` dentro de arquivos `.astro` — no template, no frontmatter e em blocos `<script>`, cada um escapado para o seu contexto. Uma tag de ícone escrita dentro de uma _string_ numa expressão de template, como `{cond ? '<i class="ic-x"></i>' : ''}`, é o único ponto em que dá errado: ela é reescrita como markup, sem escapar as aspas ao redor, porque diferenciá-la de markup como `{cond && <i class="ic-x" />}` exigiria um parser. O SVG inline pode então encerrar a string antes da hora. Mova essa tag para o frontmatter ou para um componente. Tudo acima sobre entregar a folha de estilos de máscaras deixa de valer aqui: o plugin não emite regras por ícone, o `virtual:icons.css` dele é vazio, e uma classe em qualquer elemento que não seja uma tag `<i>` não renderiza nada porque não há folha de estilos por trás.

Mantenha `@import "@codenhub/icons"` mesmo assim. Um `<svg>` inline renderiza com `1em` por conta própria, mas essa folha de estilos base é o que permite que `--ic-size` e as classes de tamanho `ic-xs`–`ic-xl` o alcancem. Veja [SVG inline](../delivery/vite.md).

`.md` e `.mdx` não são reescritos. Uma classe de ícone escrita num desses chega à página como um elemento `<i>` vazio sem regra de máscara por trás, então renderiza como um quadrado sólido com as regras base carregadas, ou como nada sem elas. Nada avisa disso, tampouco: o alerta de classe não resolvida cobre apenas os arquivos que o plugin reescreve, então uma página assim passa no build verde e entrega ícones quebrados.

Há duas saídas para isso:

- **Em `.mdx`**, envolva o ícone num componente e renderize esse componente a partir do seu markdown: o componente mora num arquivo `.astro`, `.jsx` ou `.tsx`, todos reescritos.
- **Em `.md` puro**, que não pode importar componentes, use o `frisket` no lugar, que lê arquivos `.md` e `.mdx` como qualquer outro template.

## Veja também

- [frisket](../delivery/frisket.md) e [SVG inline](../delivery/vite.md) — os dois métodos com etapa de build que este guia configura.
- [Métodos de entrega](../delivery/index.md) — como os métodos se comparam.
- [Next.js](nextjs.md) e [SvelteKit](sveltekit.md) — os outros guias de frameworks.
- [API JavaScript](../javascript-api.md) — próximo passo na ordem de leitura, para geração programática de CSS ou SVG.
