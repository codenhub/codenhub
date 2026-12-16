---
title: Angular
description: Reduza a folha de estilos global de um app Angular com o frisket/postcss, nomeado em .postcssrc.json, e veja o que o ng serve percebe.
order: 11
source: 95a9fb1aaf5e0807311b5eee5a845e39fc0e79a2
---

# Angular

O application builder do Angular roda o PostCSS quando o projeto tem uma configuração de PostCSS, então o `frisket` entra nele como [o plugin de PostCSS](../../postcss.md) (em inglês). O Angular só lê essa configuração como JSON, que nomeia o plugin, e o plugin então carrega o seu `frisket.config.mjs` por conta própria. Testado com o Angular 22.3.1, num projeto criado com `ng new` com CSS e sem renderização no servidor.

## Configuração

Instale o `frisket` e o `postcss`, que o Angular lista só como peer opcional:

```sh
npm install -D frisket postcss
```

Liste a folha de estilos global no `frisket.config.mjs`, na raiz do workspace, ao lado do `angular.json`. Coloque as regras `.widget` e `.gadget` do exemplo em `src/styles.css`, o arquivo que o `angular.json` lista em `styles`.

```js
// frisket.config.mjs
import { css } from "frisket";

export default {
  sources: [css("./src/styles.css")],
};
```

Nomeie o plugin no `.postcssrc.json`, com opções vazias. O Angular procura `postcss.config.json` ou `.postcssrc.json` na raiz do projeto, depois na raiz do workspace, que são a mesma pasta num projeto criado com `ng new`.

```json
{
  "plugins": {
    "frisket/postcss": {}
  }
}
```

Use a classe no template de um componente:

```html
<!-- src/app/app.html -->
<p class="widget">Hello</p>
```

## Confira

Rode `npx ng build`. A folha de estilos em `dist/<project>/browser/` contém a regra `.widget` e nenhuma `.gadget`.

O `npx ng serve` também reduz, e uma classe que você adiciona a um template ganha a regra dela um instante depois.

## O que saber

**Um arquivo que você cria é lido no próximo rebuild.** O Angular observa os arquivos que o plugin tinha lido na última vez que a folha de estilos rodou, não as pastas deles, então o `ng serve` refaz o build quando você edita um deles, mas não quando você cria um arquivo. A sua próxima edição num template traz as classes do arquivo novo.

**Liste só as folhas de estilos que você quer reduzir.** A folha de estilos de um componente, nomeada em `styleUrl`, fica inteira. Liste-a com `css("./src/app/app.css")` para reduzi-la também.

**Uma folha de estilos Sass é listada pelo próprio caminho.** Num projeto criado com `ng new` com Sass, liste `"./src/styles.scss"`, e [o plugin de PostCSS](../../postcss.md#a-sass-less-or-stylus-stylesheet) (em inglês) reduz o CSS que o Angular compila a partir dela, desde que o Angular nomeie o arquivo Sass como o que o PostCSS processa. Testado com o Angular 22.3.1 e o `sass` 1.108.2 que ele instala, num projeto criado com `ng new` com SCSS, com `ng build` e `ng serve`.

**Rode o `ng` a partir da raiz do workspace.** O plugin lê o `frisket.config.mjs` e os seus arquivos a partir do diretório de trabalho. Os scripts `npm` do `ng new` rodam lá.

**Mantenha `dist` e `.angular/cache` no `.gitignore`.** O plugin lê todo arquivo do projeto que o `.gitignore` não exclui. O `.gitignore` do `ng new` já lista `/dist` e `/.angular/cache`; mantenha-os lá.

**Nomeie as classes de formulário no `keep` se você as estiliza.** Os formulários do Angular adicionam `ng-valid`, `ng-invalid`, `ng-touched` e o resto a cada controle a partir do próprio código do Angular, que o plugin não lê, então uma regra como `input.ng-invalid.ng-touched` é descartada. Adicione `keep: [".ng-{valid,invalid,pending,pristine,dirty,touched,untouched,submitted}"]`; [Classes que um framework adiciona](../finding-classes.md#classes-que-um-framework-adiciona) diz qual elemento recebe cada uma.

## A seguir

[Solução de problemas](../troubleshooting.md) parte de uma regra que falta ou de uma que deveria ter saído.
