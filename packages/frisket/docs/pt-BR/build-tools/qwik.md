---
title: Qwik City
description: Adicione o frisket/vite a um app Qwik City no vite.config.ts, antes de qwikCity() e qwikVite().
order: 5
source: 80719fd9c6c6f24cfcbbf7f9edf72bf7941c88ef
---

# Qwik City

O Qwik City faz o build com o Vite, então o `frisket` vai ao lado dos plugins dele no `vite.config.ts`, como [o plugin de Vite](../vite.md). Testado com o Qwik e o Qwik City 1.20.5, no Vite 7.3.7, com o starter `empty` do `create-qwik`.

## Configuração

Instale o `frisket`:

```sh
npm install -D frisket
```

Liste a sua folha de estilos no `frisket.config.mjs`, na raiz do projeto:

```js
// frisket.config.mjs
export default {
  sources: ["./src/widgets.css"],
};
```

Adicione o plugin primeiro nos `plugins` do `vite.config.ts`, e deixe o resto do arquivo do starter como está:

```ts
// vite.config.ts
import frisket from "frisket/vite";

import frisketConfig from "./frisket.config.mjs";

// …os imports e as verificações do starter…

export default defineConfig(({ command, mode }): UserConfig => {
  return {
    plugins: [frisket(frisketConfig), qwikCity(), qwikVite(), tsconfigPaths({ root: "." })],
    // …as outras opções do starter…
  };
});
```

Importe a folha de estilos a partir de `src/root.tsx`, ou de um layout:

```tsx
// src/root.tsx
import "./global.css";
import "./widgets.css";
```

## Confira

Rode `npm run build`. A folha de estilos em `dist/assets/` contém a regra `.widget` e nenhuma `.gadget`, e o mesmo vale para o build de servidor que um adapter escreve, como o `npm run build.preview` faz em `server/`.

O `npm run dev` também reduz. Uma classe que você adiciona a uma rota ganha a regra dela um instante depois, sem reiniciar.

## A seguir

[Solução de problemas](../troubleshooting.md) parte de uma regra que falta ou de uma que deveria ter saído.
