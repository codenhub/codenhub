<!-- source: d0e2d742b1ffbf8d83c3599b2cf7b0eb57bb6700 -->

# @codenhub/icons

Sistema de ícones zero-runtime para a web. Escreva `ic-lucide-heart` no seu markup e o ícone chega como uma máscara CSS — sem imports, sem componentes, sem biblioteca de ícones no seu bundle. Uma classe só, sem JavaScript parado no bundle só para desenhar um coração.

O `@codenhub/icons` entrega 15 famílias principais de ícones geradas, somando mais de 36.000 ícones, cada uma com os avisos de licença que a sua arte exige, para que um projeto possa adotar ícones sem gastar uma tarde inteira conferindo licenças na mão. Duas famílias opt-in de marcas acrescentam logotipos: `simple-icons`, com mais de 3.000 em uma única cor da marca cada, como GitHub e npm, e `logos`, com mais de 2.000 coloridos, como Google e Slack. Marcas registradas continuam sujeitas às diretrizes de uso de seus respectivos proprietários.

## Instalação

```sh
pnpm add @codenhub/icons
```

## Uso

Os ícones chegam ao projeto via CSS. Com o Tailwind CSS v4 basta uma linha: toda família, exceto as famílias de marcas `simple-icons` e `logos`, pode ser resolvida, e o Tailwind emite apenas os ícones que o seu markup usou. Para usar uma família de marcas, declare o plugin manualmente com `families`, como em [Tailwind](docs/pt-BR/delivery/tailwind.md).

```css
@import "tailwindcss";
@import "@codenhub/icons/tw";
```

Sem Tailwind? Uma folha de estilos por família dispensa etapa de build, o preset [`frisket`](docs/pt-BR/delivery/frisket.md) escreve só os ícones que você usou a partir do Vite, do PostCSS ou de um comando, e o [plugin do Vite](docs/pt-BR/delivery/vite.md) insere os ícones como SVG inline. [Métodos de entrega](docs/pt-BR/delivery/index.md) compara todos eles, e todos entendem as mesmas classes.

Um ícone é um elemento com uma classe de ícone — um `<i>`, ou `.ic` em qualquer elemento seu.

```html
<!-- isolado -->
<i class="ic-lucide-heart" aria-hidden="true"></i>

<!-- ícone ao lado de um rótulo: um elemento real dentro do controle -->
<button class="btn"><i class="ic-lucide-check" aria-hidden="true"></i>Submit</button>

<!-- .ic, para um componente que renderiza sua própria tag (apenas máscaras CSS) -->
<span class="ic ic-lucide-search" aria-hidden="true"></span>

<!-- espessura do traço, para famílias desenhadas com traço -->
<i class="ic-lucide-heart/1.5" aria-hidden="true"></i>

<!-- um tamanho da escala -->
<i class="ic-lucide-search ic-lg" aria-hidden="true"></i>

<i class="ic-lucide-loader-circle ic-anim-spin" aria-hidden="true"></i>
```

Tamanho e cor seguem custom properties: defina `--ic-size` e `--ic-color` no ícone ou em qualquer ancestral. As classes `ic-xs`–`ic-xl` são atalhos que definem `--ic-size` com um valor em rem; o padrão é `1em`. Os ícones são pintados na cor do texto, exceto os ícones de marca, que chegam na cor da própria marca até que `--ic-color` diga o contrário: `:root { --ic-color: currentColor; }` deixa todos os ícones monocromáticos.

## Documentação

- [Visão geral da documentação](docs/pt-BR/index.md): o que é o pacote, instalação e a configuração mínima que funciona.
- [Conceitos](docs/pt-BR/concepts.md): famílias, como encontrar nomes de ícones, resolução de nomes, cor, espessura do traço, tamanho e acessibilidade.
- [Métodos de entrega](docs/pt-BR/delivery/index.md): CSS puro, Tailwind CSS v4, o preset `frisket` e SVG inline.
- [Frameworks](docs/pt-BR/frameworks/index.md): configuração para Astro, Next.js e SvelteKit.
- [API JavaScript](docs/pt-BR/javascript-api.md): o registro, renderizadores e adaptador para conjuntos de terceiros.
- [Licenciamento](docs/pt-BR/licensing.md): modos de atribuição e o que cada build deve incluir.
- [Solução de problemas](docs/pt-BR/troubleshooting.md): quando o ícone não renderiza nada, vira um quadrado sólido ou sai na largura errada.
- [Referência da API](docs/reference/index.md) (em inglês): cada export dos entrypoints raiz, `/frisket`, `/play` e `/vite`, gerado a partir do código-fonte.

## Requisitos

| Requisito      | Detalhes                                                                                                                                                        |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node.js        | 26 ou mais recente, para os plugins de build, o preset `frisket` e os helpers.                                                                                  |
| Imports de CSS | O ferramental do projeto precisa resolver imports de CSS de pacotes.                                                                                            |
| Navegadores    | Precisa suportar CSS `mask-image`, usado por todos os métodos exceto o SVG inline. Máscaras animadas foram testadas no Chromium; Firefox e Safari não testados. |
| Tailwind CSS   | Versão 4 ou mais recente, e apenas para os entrypoints `/tw` e `/tailwind`.                                                                                     |
| Opcional       | `frisket` ^0.8.0 para o preset `/frisket`, `vite` >= 5.0.0 para o plugin do Vite.                                                                               |

## Observações

- Não há família padrão, porque ninguém chega a um acordo se o ícone de fechar se chama `x` ou `times`: um `ic-heart` sem prefixo só é resolvido onde você indicou uma família para ele, como explica [Nomes](docs/pt-BR/concepts.md#nomes).
- A espessura do traço, como em `ic-lucide-heart/1.5`, precisa de uma etapa de build (Tailwind, `frisket` ou SVG inline); uma folha de estilos de família pura é renderizada na [espessura original](docs/pt-BR/concepts.md#espessura-do-traço).
- Uma [folha de estilos de família pura](docs/pt-BR/delivery/plain-css.md) traz a família inteira, e as 17 juntas somam cerca de 39 MB, então importe só as famílias que você usa, ou deixe o Tailwind ou o `frisket` emitirem só os seus ícones.
- Um ícone é um elemento real: não há `::before`, `::after` nem forma para controle de formulário, e o modo `svg` do plugin do Vite só reescreve tags `<i>`. Para um ícone em `background-image`, use `getIconMaskUrl` ou `getIconCssProps` ([Markup](docs/pt-BR/concepts.md#markup)).
- `anim` (e nomes que começam com `anim-`), `on-hover`, `trigger` e `xs`–`xl` são [reservados](docs/pt-BR/concepts.md#nomes-reservados) para as classes utilitárias, então nenhuma família ou ícone pode usá-los como nome.
- Com movimento reduzido, as máscaras do Line MD mostram a arte estática, enquanto o SVG inline continua animado; veja [Famílias animadas](docs/pt-BR/concepts.md#famílias-animadas).

## Licença

Este pacote é licenciado sob a licença [Apache-2.0](LICENSE).

A arte de ícones gerada e empacotada junto vem de terceiros, sob os termos das licenças ISC, MIT, Apache-2.0 e CC0. Veja [NOTICE](NOTICE) para a lista completa. Cada folha de estilos de família abre com o seu próprio aviso, e as etapas de build emitem os avisos das famílias que um build realmente usou, então quem consome o pacote não carrega nenhuma obrigação separada por elas; veja na documentação as opções de `attribution` que controlam isso. As famílias de marcas `simple-icons` e `logos` não exigem aviso de licença, mas suas marcas são marcas registradas de seus proprietários: usar uma delas está sujeito às diretrizes da marca do proprietário, o que nenhuma configuração de build satisfaz. Um conjunto de terceiros adotado com `adoptIconifySet` não está coberto — quem consome continua responsável pelos termos de licença e pelo material de atribuição dele.
