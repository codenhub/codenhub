---
title: Ferramentas de build
description: Qual rota cada ferramenta de build segue até o frisket, a versão com que cada configuração foi testada, e uma página por ferramenta.
group: Ferramentas de build
order: 9
source: 47087e1b759000c55d12f3e612fb7c78ca7fae98
---

# Ferramentas de build

A sua ferramenta de build já roda o Vite, roda o PostCSS, ou não roda nenhum dos dois. É isso que decide como o `frisket` entra nela, e as páginas aqui mostram a configuração para cada ferramenta, até os nomes dos arquivos que ela lê. Cada uma foi testada num projeto novo criado com o starter da própria ferramenta: um build de produção manteve a regra de uma classe que uma página usa e descartou uma que nenhum arquivo nomeia, e um build sem o `frisket` entregou as duas, para que o teste valesse alguma coisa.

Toda página usa o exemplo que acompanha [a visão geral](../index.md#início-rápido), uma folha de estilos sua com `.widget` e `.gadget`, e uma página que mostra só `widget`. A folha de estilos é `widgets.css` na maioria dos exemplos, `app/globals.css` no Next.js e `src/styles.css` no Angular.

| Ferramenta                 | Rota              | Testado com          | Página                                             |
| -------------------------- | ----------------- | -------------------- | -------------------------------------------------- |
| Vite                       | `frisket/vite`    | Vite 8.4.4           | [Plugin de Vite](../vite.md#configuração)          |
| Astro                      | `frisket/vite`    | Astro 7.5.0          | [Astro](astro.md)                                  |
| SvelteKit                  | `frisket/vite`    | SvelteKit 3.5.2      | [SvelteKit](sveltekit.md)                          |
| Nuxt                       | `frisket/vite`    | Nuxt 4.7.1           | [Nuxt](nuxt.md)                                    |
| React Router, antigo Remix | `frisket/vite`    | React Router 8.5.4   | [React Router](react-router.md)                    |
| Qwik City                  | `frisket/vite`    | Qwik City 1.20.5     | [Qwik City](qwik.md)                               |
| Next.js                    | `frisket/postcss` | Next.js 16.5.2       | [Next.js](../../build-tools/nextjs.md) (em inglês) |
| webpack                    | `frisket/postcss` | webpack 5.113.0      | [webpack](webpack.md)                              |
| Rspack                     | `frisket/postcss` | Rspack 2.3.7         | [Rspack](rspack.md)                                |
| Rsbuild                    | `frisket/postcss` | Rsbuild 2.3.10       | [Rsbuild](rsbuild.md)                              |
| Parcel                     | `frisket/postcss` | Parcel 2.16.4        | [Parcel](parcel.md)                                |
| Angular                    | `frisket/postcss` | Angular 22.3.1       | [Angular](angular.md)                              |
| `postcss-cli`              | `frisket/postcss` | `postcss-cli` 12.0.0 | [postcss-cli](postcss-cli.md)                      |
| Django                     | `frisket build`   | Django 6.1.4         | [Django](django.md)                                |
| Eleventy                   | `frisket build`   | Eleventy 3.1.8       | [Eleventy](eleventy.md)                            |

O JavaScript ganha ferramentas de build mais rápido do que qualquer tabela consegue listar. Uma ferramenta que falta na tabela ainda segue uma das três rotas. Uma construída sobre o Vite usa [o plugin de Vite](../vite.md), como o Laravel faz por meio do `laravel-vite-plugin`; uma cujo build roda o PostCSS usa [o plugin de PostCSS](../../postcss.md) (em inglês); e um framework de servidor ou gerador de site estático sem bundler, como o Rails ou o Hugo, usa [o comando](../command.md), cuja seção [Vinculando a folha de estilos](../command.md#vinculando-a-folha-de-estilos) mostra a tag link para o Rails. No Laravel, faça `@import` da folha de estilos que você lista com `css(file)` a partir de `resources/css/app.css`: uma que o próprio `laravel({ input })` nomeia não é reduzida, e o build avisa que nenhum import chegou a ela.

Uma folha de estilos que o seu build compila a partir de Sass, Less ou Stylus aceita qualquer um dos plugins, listada pelo próprio caminho, como mostram [o plugin de Vite](../vite.md#uma-folha-de-estilos-sass-less-ou-stylus) e [o plugin de PostCSS](../../postcss.md#a-sass-less-or-stylus-stylesheet) (em inglês). O comando não compila nenhum deles, então, com ele, liste o arquivo `.css` que o seu build escreve.

## A seguir

Abra a página da sua ferramenta. Quando falta uma regra, ou quando uma deveria ter saído, [Solução de problemas](../troubleshooting.md) volta a partir do sintoma.
