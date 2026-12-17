---
title: React Router
description: Adicione o frisket/vite no vite.config.ts de um app React Router em framework mode, para onde os apps Remix 2 migraram.
order: 4
source: 499e65f283ed44a6ab92e3132f32c7cdbc8b5458
---

# React Router

O React Router em framework mode faz o build com o Vite, então o `frisket` vai ao lado do `reactRouter()` no `vite.config.ts`, como [o plugin de Vite](../vite.md). Testado com o React Router 8.5.4, no Vite 8.4.2, com o template padrão do `create-react-router`, que liga a renderização no servidor e o Tailwind CSS.

**Vindo do Remix?** O Remix 2 foi incorporado ao React Router: o `create-remix` agora aponta você para o `create-react-router`, e um app Remix 2 é atualizado para o React Router e então segue esta página. O Remix 3 é outro framework, que não faz o build com o Vite, então esta página não o cobre.

## Configuração

Instale o `frisket`:

```sh
npm install -D frisket
```

Liste a sua folha de estilos no `frisket.config.mjs`, na raiz do projeto:

```js
// frisket.config.mjs
export default {
  sources: ["./app/widgets.css"],
};
```

Adicione o plugin primeiro no `vite.config.ts`, mantendo os plugins que o seu template já tem:

```ts
// vite.config.ts
import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import frisket from "frisket/vite";
import { defineConfig } from "vite";

import frisketConfig from "./frisket.config.mjs";

export default defineConfig({
  plugins: [frisket(frisketConfig), tailwindcss(), reactRouter()],
  // …as outras opções do template…
});
```

Importe a folha de estilos a partir de `app/root.tsx`, ao lado da do próprio template:

```tsx
// app/root.tsx
import "./app.css";
import "./widgets.css";
```

Uma folha de estilos vinculada por `links` com um import `?url`, como `import widgetsHref from "./widgets.css?url"`, é reduzida do mesmo jeito. O arquivo que um build escreve para ela leva o nome da cópia do plugin, como `0-0-._app_widgets.css-<hash>.css`, em vez de `widgets-<hash>.css`.

## Confira

Rode `npm run build`. A folha de estilos do cliente em `build/client/assets/` contém a regra `.widget` e nenhuma `.gadget`, e o mesmo vale para o build do servidor: os dois passam pelo plugin, sem nada a configurar em nenhum deles.

O `npm run dev` também reduz. Uma classe que você adiciona a uma rota ganha a regra dela um instante depois, sem reiniciar.

O Tailwind CSS continua fazendo o próprio trabalho ao lado do `frisket`: ele escreve no `app.css` os utilitários que o projeto usa, e o `frisket` reduz o `widgets.css`.

## A seguir

[Solução de problemas](../troubleshooting.md) parte de uma regra que falta ou de uma que deveria ter saído.
