---
title: Compondo classes
description: Monte uma classe sua a partir das classes que os seus sources escrevem, com @compose, no comando e nos dois plugins.
order: 6
source: 9fc3a5bc40b65d6105c84d63df2d04a8a8db3257
---

# Compondo classes

As classes de um design system foram feitas para serem combinadas: um botão de salvar é `btn primary soft sm` onde quer que apareça. Escrever essas quatro palavras em cada template funciona até o botão de salvar mudar, e aí todos os templates mudam junto, inclusive aquele que ninguém lembra que existe. O `@compose` nomeia a combinação uma vez só, na sua própria folha de estilos:

```css
/* src/app.css */
@import "@codenhub/styles";

.btn-save {
  @compose btn primary soft sm;
}
```

```html
<button class="btn-save">Save</button>
```

O `frisket` troca a regra pelas regras de `btn`, `primary`, `soft` e `sm`, nessa ordem, com `.btn-save` onde quer que elas tivessem a própria classe. A página recebe os mesmos estilos que `class="btn primary soft sm"` daria, e cada regra fica na `@layer` em que o source dela a colocou, então `.btn-save` pesa o que as quatro classes pesam juntas.

As classes vêm dos seus sources: um source que as oferece dá ao `frisket` as regras delas, como descreve [Escrevendo um source](writing-a-source.md#composename-opcional). Um source `css(file)` oferece as classes da folha de estilos dele, como descreve [Uma folha de estilos comum](#uma-folha-de-estilos-comum), e a sua folha de estilos oferece as próprias, como descreve [As classes da sua própria folha de estilos](#as-classes-da-sua-própria-folha-de-estilos). Veja na documentação de cada pacote se o source dele compõe.

## Uma folha de estilos comum

Um projeto em Bootstrap, ou numa folha de estilos própria, a lista como source e compõe as classes dela do mesmo jeito, e o Bootstrap nem precisa ficar sabendo:

```js
// frisket.config.js
import { css } from "frisket";

export default { sources: [css("node_modules/bootstrap/dist/css/bootstrap.css")] };
```

```css
/* src/app.css */
.btn-save {
  @compose btn btn-primary btn-sm;
}
```

Uma folha de estilos não diz quais das regras dela pertencem a qual classe, então o `css(file)` dá cada regra cujo seletor nomeia a classe em qualquer lugar que não seja dentro de `:not()`, com `.btn-save` no lugar dela, dentro dos mesmos blocos `@media`, `@supports`, `@container`, `@layer` e `@scope`:

| Em `bootstrap.css`                                         | Na sua folha de estilos              |
| ---------------------------------------------------------- | ------------------------------------ |
| `.btn:hover`                                               | `.btn-save:hover`                    |
| `.btn-check:checked + .btn`                                | `.btn-check:checked + .btn-save`     |
| `.btn, .link` ou `:is(.btn, .link)`                        | `.btn-save` ou `:is(.btn-save)`      |
| `.btn:not(.btn:disabled)`                                  | `.btn-save:not(.btn-save:disabled)`  |
| `@scope (.btn) { .icon { … } }`                            | `@scope (.btn-save) { .icon { … } }` |
| `.card:not(.btn)`, ou um `.btn` só aninhado em outra regra | nada: a regra não é de `btn`         |

A folha de estilos é lida inteira, então uma classe que nenhuma página nomeia também compõe. Um `url()` relativo numa regra composta continua chegando ao arquivo dele: `url(./bg.png)` em `vendor/kit/kit.css` é reescrito para chegar a `vendor/kit/bg.png` a partir da sua folha de estilos. No Vite, que já resolveu os caminhos da sua própria folha de estilos quando o `@compose` é expandido, quem o resolve é o plugin: o servidor de desenvolvimento serve o arquivo de onde ele está, e um build o emite como asset, como o Vite faz com as suas próprias imagens. O que uma regra composta lê, uma custom property, keyframes ou uma fonte, continua sujeito ao [`dropUnreferenced`](configuration.md#dropunreferenced).

As classes que uma regra compõe a partir de uma mesma folha de estilos se compõem juntas, então um seletor que precisa de duas delas num mesmo elemento funciona como no seu markup. Com o Bulma listado, `.btn-save { @compose button is-primary; }` recebe:

| Em `bulma.css`             | Na sua folha de estilos                                                                                     |
| -------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `.button.is-primary`       | `.btn-save.btn-save`, que pesa o mesmo que `.button.is-primary`                                             |
| `.button:not(.is-primary)` | `.btn-save:not(.btn-save)`, que não casa com nada, assim como o original não casa com nenhum botão primário |

Nenhuma das duas linhas é erro de digitação. Cada regra assim vem uma vez só, junto com a classe dela que o `@compose` nomeia por último, então `.button.is-primary` vem com as regras de `is-primary`, depois das de `button`. As classes da sua própria folha de estilos se compõem juntas do mesmo jeito, depois das do source, mesmo as que um source também dá: com `.button.is-primary { color: white; }` na sua folha de estilos, `.btn-save.btn-save` recebe a regra do Bulma e depois a sua. Uma classe que outro source dá, uma sob uma variante e uma que tem o próprio `@compose` se compõem cada uma sozinha. Para colocar duas classes sob uma variante, componha-as numa classe própria, como `.primary-button { @compose button is-primary; }`, e componha `md:primary-button`.

Onde o resultado difere de escrever as classes no seu markup, escreva a regra à mão, ou mantenha a classe no markup:

- **Um seletor que precisa de duas classes compostas uma de cada vez.** `.big-save { @compose btn-save is-small; }`, em que `btn-save` compõe `button`, transforma `.button.is-small` em `.button.big-save`, e um elemento só com `big-save` não casa com ele. Nomeie as duas classes numa só regra.
- **Um seletor que nomeia a classe duas vezes.** `.btn + .btn` vira `.btn-save + .btn-save`: um botão de salvar depois de um `.btn` comum não casa com ele.
- **Duas classes que definem a mesma propriedade.** Vence a classe que o `@compose` nomeia por último, enquanto no markup vence a regra que vem depois na folha de estilos. Nomeie as classes na ordem em que a folha de estilos as define.
- **Um `:is()` que perde o seletor mais específico dele.** `:is(.btn, #nav a)` pesa um id; a cópia dele, `:is(.btn-save)`, pesa uma classe.
- **Uma classe que uma regra aninhada nomeia.** `.btn { & + .btn { } }` vira `.btn-save + .btn`: dois botões de salvar em sequência não casam com ele.
- **Uma regra numa `@layer { }` sem nome.** A cópia dela cai numa camada nova, só dela, depois de todas as camadas declaradas até ali.

## As classes da sua própria folha de estilos

Uma classe que a sua folha de estilos define compõe nessa folha de estilos, em todas as rotas, sem nada a listar:

```css
/* src/app.css */
.card {
  padding: 1rem;
}

.panel {
  @compose card;
}
```

`.panel` recebe `padding: 1rem`, pelas regras de [Uma folha de estilos comum](#uma-folha-de-estilos-comum).

- **As regras dos seus sources, depois as suas.** Uma classe que um source compõe e que a sua folha de estilos também estiliza recebe as duas, as regras do source primeiro, como um elemento com a classe recebe no seu markup. Com o Bootstrap listado, e isto na sua folha de estilos:

  ```css
  .btn {
    border-radius: 0;
  }

  .btn-save {
    @compose btn;
  }
  ```

  `.btn-save` recebe as regras `.btn` do Bootstrap, depois `border-radius: 0`, então fica tão quadrado quanto cada botão `class="btn"`. Quando dois sources compõem a classe, o primeiro em `sources` dá a parte do source. No comando, em que a sua folha de estilos também está listada, as regras dela vêm uma vez só, depois das dos outros sources, seja qual for o lugar em que a lista a coloque. Sob uma variante, `@compose md:btn` envolve as duas.

- **A própria folha de estilos, como você a escreveu.** Uma classe de um arquivo que ela puxa com `@import` não compõe; liste esse arquivo como source [`css(file)`](configuration.md#uma-folha-de-estilos-sua-cssfile), que compõe em todas as rotas. Um `@compose` num arquivo que outra folha de estilos importa alcança as classes da folha de estilos que o importa.
- **No Vite, uma folha de estilos em CSS, ou uma que você lista.** Uma folha de estilos Sass, Less ou Stylus não oferece classes próprias, já que o `frisket` a lê como você a escreveu, a menos que você [a liste como source](configuration.md#uma-folha-de-estilos-sass-less-ou-stylus): aí as classes dela vêm do CSS que o Vite compila, e se compõem como as de um arquivo `.css` listado. No PostCSS, o `frisket` lê a folha de estilos como o PostCSS a entrega, depois dos plugins que vêm antes dele, então uma que uma etapa anterior compilou funciona, listada ou não.

## O que uma regra pode conter

- **Uma classe só como seletor, no nível superior da folha de estilos.** `.toolbar .btn-save`, `.a, .b` e uma regra dentro de `@media` ou de outra regra falham. Coloque a condição no seu markup, ou escreva a regra para ela à mão.
- **Declarações suas ao lado do `@compose`**, que ficam na sua regra e vêm depois das compostas, então as sobrescrevem:

  ```css
  .btn-save {
    @compose btn primary;
    min-width: 8rem;
  }
  ```

- **Uma classe que você compôs na mesma folha de estilos**, em qualquer ordem: `.btn-danger { @compose btn-save destructive; }` recebe cada regra que `.btn-save` tem, como `class="btn-save"` receberia: o que o `@compose` dela dá e as declarações dela, onde a regra dela está, e as outras regras dela, como `.btn-save:hover` ou uma dentro de `@media`, na ordem da sua folha de estilos. Uma classe composta em outra folha de estilos não pode ser composta, já que cada folha de estilos é expandida por conta própria.
- **Uma classe sob uma variante**, como `@compose btn md:primary`: as regras que `md:primary` recebe no seu markup, pela mesma tabela [`variants`](writing-a-source.md#variants-opcional), com `.btn-save` no lugar da classe. Uma classe composta na mesma folha de estilos também aceita uma. Dois-pontos escapados fazem parte da classe, então `@compose md\:p-4` compõe o `md:p-4` do Tailwind sem variante nenhuma. Cada classe aceita uma variante: `md:hover:btn` falha. Para empilhar duas, componha a interna numa classe própria, como `.btn-hover { @compose hover:btn; }`, e componha essa sob a externa, como `@compose md:btn-hover`. Uma variante a que dois sources dão CSS diferente, ou uma regra que a variante não consegue envolver, falha no `@compose` que a nomeia, como [Sob uma variante](#sob-uma-variante) descreve para o seu markup.

## Sob uma variante

Uma classe composta aceita as variantes dos seus sources, no seu markup, como qualquer uma das classes deles:

```html
<!-- Um link comum no celular, o botão de salvar de `md` para cima. -->
<a class="link md:btn-save" href="/save">Save</a>
```

`md:btn-save` recebe cada regra que `btn-save` recebe, incluindo as suas declarações ao lado do `@compose` e as outras regras dela, como `.btn-save:hover`, dentro da media query da variante. As variantes são as que os seus sources listam na tabela [`variants`](writing-a-source.md#variants-opcional) deles; sem nenhum source que liste uma, `md:btn-save` não recebe regra nenhuma.

- **Só as formas que os seus arquivos nomeiam são escritas**, em todas as rotas, então uma classe que você compõe não custa nada sob as variantes que nenhuma página usa. No `vite dev`, a folha de estilos se atualiza quando uma página nomeia uma nova pela primeira vez.
- **Depois das regras da sua própria folha de estilos**, na `@layer` em que a regra dela estava, e na ordem das variantes na tabela: uma variante que a tabela lista depois vem depois de uma que ela lista antes, então vence entre seletores de mesma especificidade. Com uma tabela que lista `md` antes de `lg`, `lg:btn-save` sobrescreve `md:btn-save`, que sobrescreve `btn-save`. Uma variante que acrescenta algo ao seletor, como `hover`, que escreve `.hover\:btn-save:hover`, pesa mais que `btn-save` onde quer que case, seja qual for o lugar dela na tabela.
- **Dois sources que dão CSS diferente a uma variante** falham quando você escreve uma classe sob essa variante, nomeando a variante e os dois sources. Uma variante que só um source dá, ou que os dois dão igual, funciona.
- **Uma forma cujas regras não podem ser copiadas só falha quando você a escreve.** Uma classe composta cujas regras incluem uma que não pode ser escrita sob uma variante, como um `@keyframes`, funciona como está, e falha, nomeando a sua folha de estilos e a linha, quando o seu markup a nomeia sob uma variante.

## Onde funciona

A mesma folha de estilos funciona em todas as rotas, sem nenhuma opção a definir:

- **[Vite](vite.md):** cada folha de estilos que passa pelo build do Vite, em CSS ou compilada a partir de Sass, Less ou Stylus, incluindo um arquivo que uma delas puxa com `@import`; uma compilada só compõe as próprias classes depois que você a lista, como diz [As classes da sua própria folha de estilos](#as-classes-da-sua-própria-folha-de-estilos). Uma edição atualiza a página como qualquer edição de CSS, e o mesmo vale para uma edição numa folha de estilos de `css(file)` a partir da qual a sua folha de estilos compõe, a menos que ela esteja sob `node_modules`, que o watcher do Vite deixa de fora: reinicie o `vite dev` depois de mudar uma que esteja ali.
- **[PostCSS](postcss.md):** cada folha de estilos em que o plugin roda, incluindo os arquivos que o `postcss-import` coloca inline, seja qual for o que rode primeiro.
- **[O comando](command.md):** liste a sua folha de estilos como source `css(file)`, como faria para reduzi-la, e o comando a expande antes de reduzi-la.

No comando, uma classe composta que nenhum arquivo nomeia passa pela redução como o resto da folha de estilos. Nos plugins, ela é sempre escrita, como toda regra da sua própria folha de estilos. Uma classe composta sob uma variante só é escrita onde um arquivo a nomeia, em todas as rotas.

## Erros

Cada um nomeia a folha de estilos e a linha, depois do prefixo da própria rota, como `frisket/vite: src/app.css:4: …`:

- `no source composes "btn"` — nenhum source da configuração oferece essa classe, e a sua folha de estilos não a define. Confira a grafia, se o source do pacote está listado e compõe classes, e se a classe não está num arquivo que a sua folha de estilos importa.
- `@compose is only allowed in a rule whose selector is one class, not ".toolbar .btn-save"`, e `@compose is only allowed in a rule at the top level of the stylesheet whose selector is one class` para um dentro de `@media` ou de outra regra.
- `@compose names no class`.
- `no source gives the variant "sm" in "sm:primary"` — nenhum source listado tem `sm` na tabela `variants` dele. Confira a grafia, e se o source que a lista está na configuração.
- `@compose takes one variant per class, not "md:hover:btn"` — componha `hover:btn` numa classe própria e componha essa sob `md`, como mostra [O que uma regra pode conter](#o-que-uma-regra-pode-conter).
- `md:spin cannot be written from @keyframes spin, which holds no rules.`, e `md:primary cannot be written: kit-a and kit-b give the variant "md" different CSS.` — a variante não consegue envolver as regras da classe, ou dois sources discordam sobre ela, como descreve [Sob uma variante](#sob-uma-variante). Componha a classe sem a variante, ou escreva essa regra à mão.
- `.btn-save is composed twice in this stylesheet` — junte as duas regras.
- `@compose forms a cycle: btn-save, btn-danger, btn-save` — cada classe compõe a seguinte; remova um dos elos.

Um source `css(file)` cuja folha de estilos contém `@compose`, lido fora do comando e dos plugins, como num script seu, falha com `src/app.css uses @compose, which only the frisket command and plugins expand.`

## A seguir

[Escrevendo um source](writing-a-source.md) mostra como um pacote oferece as classes dele ao `@compose`, junto com o resto da interface de source.
