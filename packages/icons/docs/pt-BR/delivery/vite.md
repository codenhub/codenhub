---
title: SVG inline
description: O plugin do Vite, que reescreve tags de ícone em SVG inline em tempo de build e serve um módulo por ícone.
order: 4
source: 6ee4661bf289b3d4838351bbc3714a2e893f62c7
---

# SVG inline

Quando você prefere entregar ícones como elementos `<svg>` em vez de máscaras CSS, o plugin do Vite reescreve cada tag `<i class="ic-...">` em um `<svg>` inline em tempo de build, e serve qualquer ícone avulso como um módulo próprio. Ele não escreve regras de máscara: para isso, use o [preset frisket](frisket.md).

```ts
// vite.config.ts
import lucide from "@codenhub/icons/data/lucide";
import viteIcons from "@codenhub/icons/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [viteIcons({ mode: "svg", defaultPrefix: "lucide", families: [lucide] })],
});
```

```css
@import "@codenhub/icons";
```

| Opção           | Finalidade                                                                            |
| --------------- | ------------------------------------------------------------------------------------- |
| `mode`          | `"svg"`, obrigatório. É o único modo; qualquer outro valor, ou nenhum, falha na hora. |
| `families`      | Famílias para resolver. Nada é empacotado por padrão.                                 |
| `defaultPrefix` | Família contra a qual um nome sem qualificação é resolvido. Não há padrão.            |
| `prefix`        | Prefixo de classe. Padrão é `ic`.                                                     |
| `strokeWidth`   | Padrão para famílias baseadas em traço cujas classes não carregam modificador.        |
| `colorOverride` | `false` omite os estilos de `--ic-color`. Veja [CSP](#content-security-policy).       |
| `attribution`   | `auto`, `file` ou `off`. Veja [Licenciamento](../licensing.md).                       |
| `registry`      | Um `IconRegistry` preparado, substituindo `families`.                                 |

Mantenha `@import "@codenhub/icons";` numa folha de estilos: as regras base dimensionam e colorem o `<svg>` inline como fazem com um `<i>`.

O plugin serve `virtual:icons.css` como um módulo vazio, então um layout que o importa para o [preset frisket](frisket.md#onde-o-css-chega) continua compilando. Use o plugin no lugar do preset frisket, não ao lado dele: os dois respondem por `virtual:icons.css`, e o módulo vazio do plugin vence.

## O que ele reescreve

O plugin reescreve tags `<i>` e nada mais: uma classe de ícone em outro elemento — ou `.ic` num `<span>` — não renderiza nada, porque não existe folha de estilos para fornecer a máscara. O plugin avisa em tempo de build quando encontra uma classe de ícone num elemento que ele não vai reescrever, nomeando a classe e o arquivo.

A arte SVG animada mantém sua animação SMIL, inclusive quando há preferência por movimento reduzido: o CSS não consegue parar o SMIL. O fallback estático do Line MD, e `ic-on-hover` segurando a arte em repouso, valem apenas para máscaras CSS; classes de movimento do glifo funcionam em ambos. O helper opcional `@codenhub/icons/play` reinicia um SVG inline com `setCurrentTime(0)`; ele pula reinícios sob movimento reduzido, mas não para uma animação SMIL já em andamento. Veja [Famílias animadas](../concepts.md#famílias-animadas) para temporização e limites nos navegadores.

Migrar um projeto existente a partir de máscaras CSS exige mais do que uma mudança de configuração, porque o elemento que chega ao navegador muda de `<i>` para `<svg>`. Confira dois detalhes que o seu antigo `<i>` resolvia em silêncio:

- **Tamanho.** O `<svg>` renderizado traz uma caixa de `1em` como atributo de apresentação, então um ícone renderiza no tamanho do texto mesmo sem nenhuma folha de estilos. O CSS ainda vence isso: mantenha `@import "@codenhub/icons"` numa folha de estilos e as regras base dimensionam o `<svg>` inline a partir de `--ic-size` exatamente como dimensionam um `<i>`, então definir `--ic-size` num ancestral e as classes `ic-xs`–`ic-xl` funcionam. Sem esse import, o ícone fica fixo em `1em`.
- **`hidden`.** `[hidden] { display: none }` é uma regra do navegador para elementos HTML, e um ícone inline está no namespace SVG, então o atributo deixa de escondê-lo. Um script que alterna um ícone precisa de uma regra explícita `[hidden] { display: none }`, e uma checagem escrita como `instanceof HTMLElement` para de casar — um elemento SVG não é um `HTMLElement`.

Uma limitação é nova para logotipos. Cerca de 400 ícones de `logos` desenham com gradientes, máscaras ou clip paths, referenciados por `id`. Os ids de cada logotipo levam o nome dele como prefixo, então dois logotipos diferentes nunca colidem, mas duas cópias do mesmo logotipo compartilham os mesmos ids, e o navegador desenha ambas as cópias a partir da primeira. Se essa primeira cópia estiver dentro de um elemento oculto com `display: none`, como num menu mobile recolhido, toda cópia posterior renderiza em branco (observado no Chromium). Mantenha uma cópia visível antes da oculta, esconda com `visibility: hidden` no lugar ou use máscaras CSS para um logotipo que aparece mais de uma vez, já que lá cada imagem de máscara é um documento próprio. O mesmo vale para `renderSvg` e [um módulo por ícone](#um-módulo-por-ícone).

A reescrita cobre `.html`, `.js`, `.jsx`, `.ts`, `.tsx`, `.vue`, `.svelte` e `.astro`. Um arquivo `.astro` é reescrito nas duas metades, com seu frontmatter escapado como JavaScript e seu template mantido como markup; arquivos `.vue` e `.svelte` se dividem da mesma forma, com o template lido como markup e `<script>` como JavaScript. Um ícone escrito como elemento JSX recebe os nomes de atributo do React, como `strokeWidth`, e um objeto `style` quando o projeto usa `@vitejs/plugin-react` ou `@vitejs/plugin-react-swc`; Solid, Preact e Vue JSX recebem os nomes do HTML, que passam direto para o DOM.

Escreva cada classe de ícone por extenso como string literal para que o plugin possa enxergá-la: uma classe montada em tempo de execução, como `` `ic-${name}` ``, é invisível em tempo de build, e, sem folha de estilos para recorrer, o elemento não renderiza nada. Sempre que o nome do ícone vier de estado ou dados em tempo de execução, use [um módulo por ícone](#um-módulo-por-ícone).

## Content Security Policy

`--ic-color` alcança um ícone de marca ou um logo multicolorido por meio de um atributo `style` no markup inline, que uma Content Security Policy bloqueia a menos que permita `style-src-attr 'unsafe-inline'`. Sob essa política o ícone continua mostrando as próprias cores, graças aos atributos de apresentação ao lado de cada `style`, mas o navegador relata cada atributo bloqueado como uma violação.

Defina `colorOverride: false` para deixar esses atributos `style` de fora:

```ts
viteIcons({ mode: "svg", families: [simpleIcons, logos], colorOverride: false });
```

Ícones de marca e logos multicoloridos passam então a renderizar sempre nas próprias cores, e `--ic-color` não os recolore mais; ícones sem cores próprias continuam seguindo-o. Uma regra de folha de estilos ainda pode repintar um ícone de marca, cuja cor fica em um `<g color="#hex">` em volta do corpo: `.nav g[color] { color: inherit; }` pinta os ícones de marca em `.nav` na cor do texto. Cerca de 40 ícones de `logos` e `line-md` carregam atributos `style` na própria arte, como `mix-blend-mode` ou `transform-origin`, e os mantêm; a mesma política descarta essas declarações. `renderSvg` aceita a mesma opção.

## Atribuição

O SVG inline não tem folha de estilos para carregar um comentário de licença, então com `attribution: "auto"`, o padrão, ou `"file"`, o build emite os avisos das famílias que usou como o asset `icons-attribution.txt`. Com `"off"` ele não emite nada, e avisa quando uma família que usou exige aviso de licença. [Licenciamento](../licensing.md) explica o que cada família exige.

## Um módulo por ícone

Quando um ícone é escolhido dinamicamente em tempo de execução, importe um módulo virtual para aquele ícone em vez de empacotar uma família inteira:

```ts
const { svg } = await import("virtual:@codenhub/icons/lucide/heart");
element.innerHTML = svg;
```

O módulo exporta o markup renderizado tanto como `svg` quanto como export padrão (`default`), além do objeto do ícone resolvido como `icon`. O `<svg>` traz a classe qualificada do ícone (como `ic-lucide-heart` sob o `prefix` configurado), igual a uma tag reescrita, então as regras base o dimensionam e colorem via `--ic-size`, `--ic-color` e as classes `ic-xs`–`ic-xl`. Ele não traz o atributo `aria-hidden`: adicione-o você mesmo para um ícone decorativo, ou dê `role="img"` e um rótulo a um ícone significativo. Cada import vira seu próprio módulo, permitindo que o bundler faça code splitting e tree-shaking até chegar a ícones individuais. Um caminho sem qualificação como `virtual:@codenhub/icons/close` resolve pelo seu prefixo padrão configurado como qualquer outro nome curto, e um ícone desconhecido faz o build falhar ruidosamente em vez de entregar um elemento em branco.

## Veja também

- [Métodos de entrega](index.md) — como os métodos se comparam.
- [frisket](frisket.md) — máscaras CSS só para os ícones que você usa.
- [Frameworks](../frameworks/index.md) — o próximo passo na ordem de leitura.
- [API JavaScript](../javascript-api.md) — preparando um `registry` manualmente.
