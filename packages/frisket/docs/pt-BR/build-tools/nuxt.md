---
title: Nuxt
description: Adicione o frisket/vite a um projeto Nuxt pela chave vite do nuxt.config.ts, importe a folha de estilos a partir de um componente, e nomeie no content os arquivos fora de app/.
order: 3
source: cb26b7f722390925af9f2616cb5f75edb7deb5a9
---

# Nuxt

O Nuxt faz o build com o Vite, então o `frisket` entra nele como [o plugin de Vite](../vite.md), passado pela chave `vite` do `nuxt.config.ts`. Testado com o Nuxt 4.7.1, que rodou o Vite 8.4.4, no template `minimal` do `create-nuxt`.

## Configuração

Instale o `frisket`:

```sh
npm install -D frisket
```

Liste a sua folha de estilos no `frisket.config.mjs`, na raiz do projeto. O caminho é lido a partir da pasta onde você roda o Nuxt, a raiz do projeto, então ele inclui `app/`:

```js
// frisket.config.mjs
export default {
  sources: ["./app/assets/widgets.css"],
};
```

Adicione o plugin à configuração de Vite do Nuxt:

```ts
// nuxt.config.ts
import frisket from "frisket/vite";

import frisketConfig from "./frisket.config.mjs";

export default defineNuxtConfig({
  compatibilityDate: "2025-07-15",
  vite: {
    plugins: [frisket(frisketConfig)],
  },
});
```

Importe a folha de estilos a partir de um componente, como o `app.vue` ou um layout:

```vue
<!-- app/app.vue -->
<script setup lang="ts">
import "~/assets/widgets.css";
</script>

<template>
  <p class="widget">Hello</p>
</template>
```

## Confira

Rode `npm run build`. A folha de estilos em `.output/public/_nuxt/`, chamada `entry.<hash>.css`, contém a regra `.widget` e nenhuma `.gadget`.

## O que saber

**Importe a folha de estilos a partir de um componente, não da opção `css`.** Uma folha de estilos listada no `nuxt.config.ts` como `css: ["~/assets/widgets.css"]` é reduzida num build, mas, em desenvolvimento, o Nuxt vincula o próprio arquivo, sem passar pelo Vite, então o servidor de desenvolvimento a serve inteira ao lado da cópia reduzida.

**Arquivos fora de `app/` não são lidos.** O Nuxt dá ao Vite a pasta `app/` como raiz, e o plugin lê os arquivos dentro da raiz do Vite. Uma classe nomeada só em `shared/` ou `server/` perde a regra dela, então nomeie essas pastas no `content`, que também é lido a partir de `app/`:

```js
export default {
  sources: [css("./app/assets/widgets.css")],
  content: ["../shared/**/*.ts"],
};
```

**Em desenvolvimento, uma classe que você começa a usar ganha a regra dela sem reiniciar.** O Nuxt roda o cliente e o servidor por dois servidores do Vite, cada um com o próprio cache, e uma mudança reescreve a folha de estilos nos dois, então a página se atualiza no lugar e a próxima página que o servidor renderizar também tem a regra.

**Nomeie as classes de link no `keep` se você as estiliza.** O `<NuxtLink>` adiciona `router-link-active` e `router-link-exact-active` a um link para a página atual a partir do próprio código do Nuxt, que o plugin não lê, então uma regra para qualquer uma delas é descartada. Adicione `keep: [".router-link-{active,exact-active}"]`, ou dê ao link `active-class="active"`, que aí o seu arquivo escreve; [Classes que um framework adiciona](../finding-classes.md#classes-que-um-framework-adiciona) lista outras.

## A seguir

[Solução de problemas](../troubleshooting.md) parte de uma regra que falta ou de uma que deveria ter saído.
