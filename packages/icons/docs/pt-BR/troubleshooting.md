---
title: Solução de problemas
description: Por que um ícone não renderiza nada, vira um quadrado sólido, sai na largura errada ou perde seu aviso de licença, e como resolver cada caso.
order: 6
source: fe006dd614d28ba7e050f09cc16748de230c2c2b
---

# Solução de problemas

A maioria das falhas com ícones é silenciosa: o build passa e o ícone ausente ou quebrado só aparece no navegador. Vá direto para o sintoma que bate com o que você está vendo.

## O ícone não renderiza nada

Nenhuma regra base casou com o elemento, então ele fica sem tamanho — ou, com SVG inline, nenhum SVG o substituiu ou uma colisão de ID o escondeu.

- **Sem regras base.** CSS puro e um `@plugin` declarado manualmente no Tailwind precisam de `@import "@codenhub/icons";` em uma folha de estilos. `@codenhub/icons/tw`, a saída de `frisket build` e a folha de estilos do preset `frisket` já incluem as regras base, a menos que o preset defina `injectBase: false`. O SVG inline renderiza sem regras base, embora adicionar `@import "@codenhub/icons"` forneça `--ic-size`, as classes de tamanho e `--ic-color` para ícones sem cor própria.
- **O elemento não é um `<i>` e não tem `.ic`.** As regras base casam com `<i class="ic-…">`, ou com qualquer elemento que também carregue `.ic`. Um `<span class="ic-lucide-heart">` sem `.ic` não casa com nenhuma delas.
- **Um logotipo inline cuja primeira cópia está oculta.** Com SVG inline, duas cópias do mesmo ícone de `logos` compartilham ids de gradiente, máscara e clip-path. Se a primeira cópia estiver dentro de um elemento com `display: none`, toda cópia posterior renderiza em branco (observado no Chromium). Coloque uma cópia visível antes da oculta, esconda com `visibility: hidden` ou use máscaras CSS; veja [SVG inline](delivery/vite.md#o-que-ele-reescreve).

## O ícone renderiza como um quadrado sólido

As regras base definiram o tamanho e a cor do elemento, então ele aparece como uma caixa — mas nenhuma regra de máscara casou com ele, deixando a caixa inteira pintada na cor do ícone.

- **O nome não existe na família.** Os nomes são os da origem: Material Symbols escreve `check_circle`, Lucide escreve `circle-check`, e Lucide não tem `close` (é `x`). Confira o nome exato na família; veja [Encontrando o nome de um ícone](concepts.md#encontrando-o-nome-de-um-ícone).
- **Um nome sem qualificação sem família padrão.** `ic-heart` só resolve onde você definiu um padrão: `defaultPrefix` no preset `frisket` e no plugin do Vite, `default:` no plugin do Tailwind ou a última folha de estilos de família principal importada em CSS puro. Escreva o nome qualificado `ic-lucide-heart` ou configure um padrão. Veja [Nomes](concepts.md#nomes).
- **A família não está carregada.** O preset `frisket` e o plugin do Vite resolvem apenas as famílias listadas em `families` ou, no plugin do Vite, registradas no `registry` passado no lugar dela.
- **Um ícone de marca via `@codenhub/icons/tw`.** `/tw` nunca resolve `simple-icons` nem `logos`. Declare o plugin com `families` nomeando a família de marcas; veja [Tailwind CSS](delivery/tailwind.md#configurando-o-plugin).
- **A classe é montada em tempo de execução.** Uma etapa de build só encontra uma classe quando ela está escrita por extenso: `` `ic-${name}` `` é invisível em tempo de build. Escreva cada classe literalmente ou carregue o ícone como um [módulo](delivery/vite.md#um-módulo-por-ícone).
- **A classe está num arquivo que o `frisket` não lê.** Os plugins dele leem todo arquivo sob a raiz do projeto, exceto o que o `.gitignore` exclui, `node_modules` e folhas de estilos; `frisket build` lê apenas os arquivos que `--content` e `content` nomeiam. Um arquivo fora da raiz precisa de uma entrada em `content`. Veja [Finding classes](https://docs.codenhub.dev/frisket/finding-classes/).
- **Astro, SvelteKit ou outro framework que escreve o próprio HTML.** O `frisket/vite` vincula `virtual:icons.css` apenas a partir das páginas HTML que o Vite serve ou compila, então importe-o explicitamente a partir de um layout compartilhado. Veja [Frameworks](frameworks/index.md).
- **SVG inline, num elemento que ele não reescreve.** O plugin do Vite substitui tags `<i class="ic-…">` e não emite regras de máscara, então `.ic` em qualquer outro elemento não tem regra por trás. O build emite um aviso nomeando a classe e o arquivo. No Astro, `.md` e `.mdx` não são reescritos e nada avisa; envolva o ícone num componente para `.mdx`, ou use máscaras CSS para `.md`. Veja [SVG inline](delivery/vite.md#o-que-ele-reescreve) e [Astro § SVG inline](frameworks/astro.md#svg-inline).

## A espessura do traço não muda

- **CSS puro.** Folhas de estilos de família trazem cada ícone na sua espessura original; `ic-lucide-heart/1.5` precisa de Tailwind, `frisket` ou SVG inline. Veja [Espessura do traço](concepts.md#espessura-do-traço).
- **Uma família desenhada com preenchimentos.** Apenas `lucide` e `line-md` são baseadas em traço. Todas as outras famílias empacotadas ignoram o modificador.

## A cor não muda

Defina `--ic-color` no ícone ou em um ancestral, ou `--<prefix>-color` com um prefixo de classe personalizado. O `color` comum alcança apenas ícones sem cor própria: um ícone de marca mantém a cor da marca até que `--ic-color` a sobrescreva. Definir `background-color` no próprio elemento do ícone substitui a pintura dele, porque ícones de máscara CSS pintam através do seu `background`. Com SVG inline sob uma Content Security Policy que bloqueia atributos `style`, ou com `colorOverride: false`, um ícone de marca mantém sua cor de marca e ignora `--ic-color`. Veja [Cor](concepts.md#cor).

## Um ícone de marca fica invisível no modo escuro

A cor da marca é quase preta, como acontece com GitHub, X e Vercel. Defina `--ic-color` com uma cor clara nessas classes dentro do seu tema escuro. Veja [Cor](concepts.md#cor).

## O aviso de licença está faltando na saída

Um minificador configurado com `legalComments: "none"` remove comentários `/*! … */`. Configure o seu minificador para manter comentários legais. Veja [Licenciamento](licensing.md).

## A seguir

Volte para a [Visão geral](index.md) para a ordem de leitura completa, ou consulte exports e opções individuais na [referência da API](../reference/index.md) (em inglês).
