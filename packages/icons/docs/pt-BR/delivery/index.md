---
title: Comparação
description: As formas como classes de ícone chegam a uma página, os entrypoints do pacote por trás delas e como escolher.
group: Métodos de entrega
order: 2
source: 5d5e7fd5df8480c89f64a671d3a09cd90fc67920
---

# Como os ícones chegam ao seu CSS

Todo método de entrega entende exatamente as mesmas classes de ícone, e todo método CSS produz as mesmas regras de máscara para elas. A única exceção é o plugin do Vite, que reescreve tags `<i>` em [SVG inline](vite.md) e não emite nenhuma regra de máscara. Entre os métodos CSS, o que muda entre eles é de onde vêm essas regras por ícone: ou de uma folha de estilos pré-compilada contendo todos os ícones de uma família, ou de uma etapa de build que lê o seu markup e gera apenas os ícones que você escreveu, via Tailwind CSS ou [`frisket`](frisket.md). Esta página compara as opções para que você possa escolher a que combina com o seu build.

## Entrypoints

| Entrypoint                 | Para                                                      | O que entrega                                                                                                                                                 |
| -------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@codenhub/icons`          | Todo método                                               | As regras base `.ic`, cerca de 2 KB. Nunca reescritas por um plugin.                                                                                          |
| `@codenhub/icons/tw`       | Tailwind CSS v4                                           | Regras base mais o plugin. Toda família sem ser de marcas resolvida, só usados emitidos. Famílias de marcas precisam de `@plugin` com `families` nomeando-as. |
| `@codenhub/icons/tailwind` | Tailwind CSS v4, configurado                              | O plugin por si só, para que `@plugin` possa receber opções.                                                                                                  |
| `@codenhub/icons/<family>` | CSS puro, sem etapa de build                              | Uma família completa, cada ícone escrito por extenso.                                                                                                         |
| `@codenhub/icons/frisket`  | `frisket`, a partir do Vite, do PostCSS ou do seu comando | A fonte que escreve as regras base e só os ícones que os seus arquivos usam.                                                                                  |
| `@codenhub/icons/vite`     | Vite, SVG inline                                          | Reescreve tags de ícone em `<svg>` inline e serve um módulo por ícone.                                                                                        |

`@import "@codenhub/icons"` significa uma única coisa em todo lugar: as regras base em que as classes de ícone se apoiam. Nada a reescreve, e nada a remove. A única peça móvel é qual mecanismo gera as regras de máscara por ícone ao lado dela.

## Escolhendo um

| Se o seu projeto…                                                | Use                                          |
| ---------------------------------------------------------------- | -------------------------------------------- |
| Já usa Tailwind CSS v4                                           | [Tailwind](tailwind.md)                      |
| Compila com Vite (ou um framework baseado em Vite)               | [frisket](frisket.md), via `frisket/vite`    |
| Roda um pipeline PostCSS mas não Vite (Next.js, outros)          | [frisket](frisket.md), via `frisket/postcss` |
| Não roda nenhum deles, mas pode rodar um comando antes do deploy | [frisket](frisket.md), via `frisket build`   |
| Compila com Vite e quer elementos `<svg>`, não máscaras CSS      | [SVG inline](vite.md)                        |
| Não tem etapa de build, ou você quer a configuração mais simples | [CSS puro](plain-css.md)                     |

O Tailwind CSS e o `frisket` mantêm a saída CSS pequena sem poda manual: um projeto usando três ícones entrega cerca de 10 KB de CSS. As folhas de estilos de família em CSS puro fazem a troca oposta — zero configuração de build em troca de entregar todos os ícones da família, onde só o Lucide tem cerca de 1,3 MB e todas as 17 famílias juntas chegam a cerca de 39 MB.

Uma capacidade também depende de uma etapa de build: o modificador de espessura do traço `ic-lucide-heart/1.5` precisa do Tailwind CSS, do `frisket` ou de SVG inline, porque folhas de estilos em CSS puro renderizam famílias baseadas em traço na espessura original. Veja [Conceitos](../concepts.md) para o modelo compartilhado.

## A seguir

Leia o guia do método que você escolheu — começando por [CSS puro](plain-css.md) se quiser zero configuração — ou pule direto para [Frameworks](../frameworks/index.md) para a integração com Astro, Next.js e SvelteKit.
